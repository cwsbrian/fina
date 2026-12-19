import { MCP_WORKSPACE_SCOPES, type McpWorkspaceChange, type WorkspaceSummary } from "@fina/shared";
import type { Prisma, McpWorkspaceAccess } from "@prisma/client";
import { HttpError } from "../auth/context.js";
import { prisma } from "../db.js";

export function activeMcpConsent(userId: string) {
  return {
    OR: [{ disabled: false }, { disabled: null }],
    oauthconsents: { some: { userId, scopes: { hasSome: MCP_WORKSPACE_SCOPES } } },
  } satisfies Prisma.OauthClientWhereInput;
}

export function serializeAccess(policy: McpWorkspaceAccess, availableIds: Set<string>): McpWorkspaceChange {
  return {
    version: policy.version,
    selection: policy.mode === "selected"
      ? { mode: "selected", workspaceIds: policy.workspaceIds.filter((id) => availableIds.has(id)) }
      : { mode: policy.mode },
  };
}

export function unavailableWorkspaceCount(policy: McpWorkspaceAccess | null | undefined, availableIds: Set<string>) {
  const count = policy?.mode === "selected" ? policy.workspaceIds.filter((id) => !availableIds.has(id)).length : 0;
  return count ? { unavailableWorkspaceCount: count } : {};
}

export async function memberWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  const memberships = await prisma.membership.findMany({
    where: { userId },
    select: { role: true, workspace: { select: { id: true, name: true, currency: true } } },
    orderBy: [{ workspace: { createdAt: "asc" } }, { workspaceId: "asc" }],
  });
  return memberships.map(({ role, workspace }) => ({ ...workspace, role }));
}

export async function validateWorkspaceSelection(userId: string, selection: McpWorkspaceChange["selection"], db: Pick<Prisma.TransactionClient, "membership"> = prisma) {
  if (selection.mode !== "selected") return [];
  const workspaceIds = [...new Set(selection.workspaceIds)];
  const count = await db.membership.count({ where: { userId, workspaceId: { in: workspaceIds } } });
  if (count !== workspaceIds.length) throw new HttpError(400, "invalid_workspace_selection");
  return workspaceIds;
}

export async function saveWorkspaceAccess(userId: string, clientId: string, change: McpWorkspaceChange) {
  const workspaceIds = await validateWorkspaceSelection(userId, change.selection);
  const data = { mode: change.selection.mode, workspaceIds };
  const client = await prisma.oauthClient.findFirst({
    where: { clientId, ...activeMcpConsent(userId) },
    select: { clientId: true },
  });
  if (!client) throw new HttpError(404, "connection_not_found");

  if (change.version === null) {
    const created = await prisma.mcpWorkspaceAccess.createMany({
      data: [{ userId, clientId, ...data }],
      skipDuplicates: true,
    });
    if (created.count === 1) return { version: 0, selection: change.selection };
  } else {
    const updated = await prisma.mcpWorkspaceAccess.updateMany({
      where: { userId, clientId, version: change.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (updated.count === 1) return { version: change.version + 1, selection: change.selection };
  }
  throw new HttpError(409, "workspace_access_changed");
}

export async function loadWorkspaceAccess(userId: string, clientId: string) {
  return prisma.mcpWorkspaceAccess.findFirst({
    where: { userId, clientId, client: activeMcpConsent(userId) },
    select: { mode: true, workspaceIds: true },
  });
}
