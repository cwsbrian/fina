import type { FastifyInstance, FastifyRequest } from "fastify";
import { CLIENT_PLATFORM_HEADER, MCP_WORKSPACE_SCOPES, McpConnectionAccessBody, McpWorkspaceChangeBody, type McpConnectionsDTO, type McpConsentInfoDTO } from "@fina/shared";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { HttpError } from "../auth/context.js";
import { prisma } from "../db.js";
import { activeMcpConsent, memberWorkspaces, saveWorkspaceAccess, serializeAccess, unavailableWorkspaceCount, validateWorkspaceSelection } from "./workspace-access.js";

function requestHeaders(req: FastifyRequest) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  return headers;
}

export async function requireSessionUser(app: FastifyInstance, req: FastifyRequest) {
  const session = await app.fina.auth.api.getSession({ headers: requestHeaders(req) });
  if (!session?.user) throw new HttpError(401, "unauthenticated");
  return session.user.id;
}

async function verifiedQuery(app: FastifyInstance, search: string) {
  const params = new URLSearchParams(search);
  const signedKeys = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams([...params].filter(([key]) => signedKeys.has(key)));
  const { secret } = await app.fina.auth.$context;
  if (!(await verifyOAuthQueryParams(query.toString(), secret))) {
    throw new HttpError(400, "invalid_oauth_query");
  }
  const clientId = query.get("client_id");
  if (!clientId) throw new HttpError(400, "invalid_oauth_query");
  return { query, clientId };
}

function requireWebOrigin(app: FastifyInstance, req: FastifyRequest) {
  if (req.headers.origin !== app.fina.env.WEB_APP_URL) {
    throw new HttpError(403, "invalid_origin");
  }
}

export function requireSettingsOrigin(app: FastifyInstance, req: FastifyRequest) {
  const platform = req.headers[CLIENT_PLATFORM_HEADER];
  if (req.headers.origin !== undefined || (platform !== "ios" && platform !== "android")) {
    requireWebOrigin(app, req);
  }
}

// The OAuth provider still validates and completes the decision. The workspace
// policy is saved only after it issues a callback, before the browser receives it.
export async function prepareConsent(app: FastifyInstance, req: FastifyRequest) {
  const body = req.body as { accept?: unknown; oauth_query?: unknown; scope?: unknown; workspaceAccess?: unknown } | null;
  if (body?.accept !== true) return;
  requireWebOrigin(app, req);
  const userId = await requireSessionUser(app, req);
  if (typeof body.oauth_query !== "string") throw new HttpError(400, "invalid_oauth_query");
  const { query, clientId } = await verifiedQuery(app, body.oauth_query);
  const scopes = (typeof body.scope === "string" ? body.scope : query.get("scope"))?.split(/\s+/) ?? [];
  if (!MCP_WORKSPACE_SCOPES.some((scope) => scopes.includes(scope))) return;
  const change = McpWorkspaceChangeBody.safeParse(body.workspaceAccess);
  if (!change.success || change.data.selection.mode === "paused") {
    throw new HttpError(400, "workspace_selection_required");
  }
  await validateWorkspaceSelection(userId, change.data.selection);
  const current = await prisma.mcpWorkspaceAccess.findUnique({
    where: { userId_clientId: { userId, clientId } },
    select: { version: true },
  });
  if ((current?.version ?? null) !== change.data.version) {
    throw new HttpError(409, "workspace_access_changed");
  }

  return async (response: Response) => {
    if (!response.ok) return;
    const callback = (await response.clone().json()) as { url?: string; redirect?: boolean };
    if (!callback.redirect || !callback.url) return;
    const redirectUri = query.get("redirect_uri");
    if (!redirectUri) return;
    const expected = new URL(redirectUri);
    const destination = new URL(callback.url, app.fina.env.BETTER_AUTH_URL);
    if (destination.protocol !== expected.protocol || destination.host !== expected.host ||
      destination.pathname !== expected.pathname) return;
    if (!destination.searchParams.has("code") || destination.searchParams.has("error")) return;
    await saveWorkspaceAccess(userId, clientId, change.data);
  };
}

export async function mcpConsentRoutes(app: FastifyInstance) {
  app.get("/mcp/consent-info", async (req, reply) => {
    try {
      const userId = await requireSessionUser(app, req);
      const { query, clientId } = await verifiedQuery(app, new URL(req.url, app.fina.env.BETTER_AUTH_URL).search);
      const [client, policy, workspaces] = await Promise.all([
        app.fina.auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: requestHeaders(req) })
          .catch(() => { throw new HttpError(404, "client_not_found"); }),
        prisma.mcpWorkspaceAccess.findUnique({
          where: { userId_clientId: { userId, clientId } },
        }),
        memberWorkspaces(userId),
      ]);
      const availableIds = new Set(workspaces.map(({ id }) => id));
      return reply.header("cache-control", "no-store").send({
        clientName: client.client_name ?? null,
        clientId,
        redirectUri: query.get("redirect_uri"),
        scope: query.get("scope"),
        workspaces,
        access: policy ? serializeAccess(policy, availableIds) : null,
        ...unavailableWorkspaceCount(policy, availableIds),
      } satisfies McpConsentInfoDTO);
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    }
  });

  app.get("/mcp/connections", async (req, reply) => {
    try {
      const userId = await requireSessionUser(app, req);
      const [clients, workspaces] = await Promise.all([
        prisma.oauthClient.findMany({
          where: activeMcpConsent(userId),
          select: { clientId: true, name: true, mcpWorkspaceAccess: { where: { userId } } },
          orderBy: [{ name: "asc" }, { clientId: "asc" }],
        }),
        memberWorkspaces(userId),
      ]);
      const availableIds = new Set(workspaces.map(({ id }) => id));
      return reply.header("cache-control", "no-store").send({
        clients: clients.map(({ clientId, name, mcpWorkspaceAccess: [policy] }) => ({
          clientId,
          clientName: name,
          access: policy ? serializeAccess(policy, availableIds) : { version: null, selection: { mode: "paused" } },
          ...unavailableWorkspaceCount(policy, availableIds),
        })),
        workspaces,
      } satisfies McpConnectionsDTO);
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    }
  });

  app.put("/mcp/connections", async (req, reply) => {
    try {
      // Native apiFetch sends this header without an Origin. Browser PUTs
      // still require the web origin, even when a platform header is present.
      requireSettingsOrigin(app, req);
      const userId = await requireSessionUser(app, req);
      const change = McpConnectionAccessBody.safeParse(req.body);
      if (!change.success) throw new HttpError(400, "invalid_workspace_selection");
      return await saveWorkspaceAccess(userId, change.data.clientId, change.data.access);
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    }
  });
}
