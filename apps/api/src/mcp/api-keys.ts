import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import {
  McpApiKeyCreateBody, McpApiKeyUpdateBody,
  type McpApiKeyCreateResult, type McpApiKeyDTO, type McpWorkspaceSelection,
} from "@fina/shared";
import { HttpError } from "../auth/context.js";
import { prisma } from "../db.js";
import { requireSessionUser, requireSettingsOrigin } from "./consent.js";
import { memberWorkspaces, validateWorkspaceSelection } from "./workspace-access.js";

const PREFIX = "fina_mcp_";
const keyPattern = /^fina_mcp_[A-Za-z0-9_-]{43}$/;
const DAYS = { "30_days": 30, "90_days": 90 } as const;

const settingsSelect = {
  id: true, name: true, permission: true, allWorkspaces: true, workspaceIds: true,
  paused: true, version: true, createdAt: true, expiresAt: true,
  creation: { select: { requestId: true } },
} satisfies Prisma.McpApiKeySelect;

function digestKey(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function mcpKeyFromAuthorization(authorization?: string) {
  const credential = authorization?.match(/^Bearer[ \t]+(.*)$/i)?.[1];
  return credential?.startsWith(PREFIX) ? credential : undefined;
}

export async function authenticateMcpKey(secret: string) {
  if (!keyPattern.test(secret)) return null;
  const key = await prisma.mcpApiKey.findUnique({
    where: { digest: digestKey(secret) },
    select: {
      paused: true, expiresAt: true, allWorkspaces: true, workspaceIds: true, permission: true,
      user: { select: { id: true, email: true } },
    },
  });
  if (!key || key.paused || (key.expiresAt && key.expiresAt <= new Date())) return null;
  return key;
}

function serializeKey(key: Prisma.McpApiKeyGetPayload<{ select: typeof settingsSelect }>, availableIds: Set<string>): McpApiKeyDTO {
  const { allWorkspaces, workspaceIds, createdAt, expiresAt, creation, ...settings } = key;
  const visibleIds = workspaceIds.filter((id) => availableIds.has(id));
  return {
    ...settings,
    selection: allWorkspaces ? { mode: "all" } : { mode: "selected", workspaceIds: visibleIds },
    creationRequestId: creation?.requestId ?? null,
    unavailableWorkspaceCount: allWorkspaces ? 0 : workspaceIds.length - visibleIds.length,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt?.toISOString() ?? null,
  };
}

async function workspaceSettings(userId: string, selection: McpWorkspaceSelection, tx?: Prisma.TransactionClient) {
  return {
    allWorkspaces: selection.mode === "all",
    workspaceIds: await validateWorkspaceSelection(userId, selection, tx),
  };
}

async function availableWorkspaces(userId: string) {
  return new Set((await memberWorkspaces(userId)).map(({ id }) => id));
}

export async function mcpApiKeyRoutes(app: FastifyInstance) {
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code });
    return reply.send(error);
  });

  app.addHook("preHandler", async (req, reply) => {
    reply.header("cache-control", "no-store");
    if (req.method !== "GET" && req.method !== "HEAD") requireSettingsOrigin(app, req);
    req.userId = await requireSessionUser(app, req);
  });

  app.get("/mcp/api-keys", async (req): Promise<McpApiKeyDTO[]> => {
    const userId = req.userId!;
    const [keys, availableIds] = await Promise.all([
      prisma.mcpApiKey.findMany({ where: { userId }, select: settingsSelect, orderBy: { createdAt: "desc" } }),
      availableWorkspaces(userId),
    ]);
    return keys.map((key) => serializeKey(key, availableIds));
  });

  app.post("/mcp/api-keys", { bodyLimit: 32768 }, async (req, reply) => {
    const input = McpApiKeyCreateBody.safeParse(req.body);
    if (!input.success) throw new HttpError(400, "invalid_body");
    const userId = req.userId!;
    const { name, permission, expiration, selection, requestId } = input.data;
    const availableIds = await availableWorkspaces(userId);
    const identity = { userId, requestId: requestId.toLowerCase() };
    const where = { userId_requestId: identity };
    const result: McpApiKeyCreateResult = await prisma.$transaction(async (tx) => {
      // Claim the attempt and insert the key in the same transaction. The
      // unique attempt survives revocation so late retries cannot recreate it.
      const claim = await tx.mcpApiKeyCreation.createMany({ data: [identity], skipDuplicates: true });
      if (claim.count === 0) {
        const { key } = await tx.mcpApiKeyCreation.findUniqueOrThrow({ where, select: { key: { select: settingsSelect } } });
        return { key: key ? serializeKey(key, availableIds) : null };
      }

      const access = await workspaceSettings(userId, selection, tx);
      const secret = PREFIX + randomBytes(32).toString("base64url");
      const expiresAt = expiration === "never" ? null : new Date(Date.now() + DAYS[expiration] * 86_400_000);
      const { key } = await tx.mcpApiKeyCreation.update({
        where,
        data: { key: { create: { userId, name, permission, ...access, expiresAt, digest: digestKey(secret) } } },
        select: { key: { select: settingsSelect } },
      });
      return { key: serializeKey(key!, new Set(access.workspaceIds)), secret };
    });
    return reply.code("secret" in result ? 201 : 200).send(result);
  });

  app.patch<{ Params: { id: string } }>("/mcp/api-keys/:id", { bodyLimit: 32768 }, async (req) => {
    const input = McpApiKeyUpdateBody.safeParse(req.body);
    if (!input.success) throw new HttpError(400, "invalid_body");
    const userId = req.userId!;
    const { id } = req.params;
    const { version } = input.data;
    const settings = "paused" in input.data ? { paused: input.data.paused } : {
      ...(input.data.name === undefined ? {} : { name: input.data.name }),
      ...(input.data.permission === undefined ? {} : { permission: input.data.permission }),
      ...(input.data.selection === undefined ? {} : await workspaceSettings(userId, input.data.selection)),
    };
    const availableIds = await availableWorkspaces(userId);
    return prisma.$transaction(async (tx) => {
      const where = { id, userId };
      const updated = await tx.mcpApiKey.updateMany({
        where: { id, userId, version },
        data: { ...settings, version: { increment: 1 } },
      });
      const key = await tx.mcpApiKey.findUnique({ where, select: settingsSelect });
      if (!key) throw new HttpError(404, "connection_not_found");
      if (updated.count === 0) throw new HttpError(409, "workspace_access_changed");
      return serializeKey(key, availableIds);
    });
  });

  app.delete<{ Params: { id: string } }>("/mcp/api-keys/:id", async (req, reply) => {
    await prisma.mcpApiKey.deleteMany({ where: { id: req.params.id, userId: req.userId! } });
    return reply.code(204).send();
  });
}
