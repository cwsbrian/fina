import { randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";

export type McpPrincipal = { userId: string; email: string; workspaceIds: string[] };

const HEADER = "x-fina-internal-mcp-principal";
const pending = new Map<string, McpPrincipal>();

// A one-use, process-local capability bridges the verified MCP request to
// Fastify's in-process route dispatch. No user id is trusted from HTTP input.
export async function withMcpPrincipal<T>(
  principal: McpPrincipal,
  run: (header: Record<string, string>) => Promise<T>,
): Promise<T> {
  const token = randomBytes(32).toString("base64url");
  pending.set(token, principal);
  try {
    return await run({ [HEADER]: token });
  } finally {
    pending.delete(token);
  }
}

export function currentMcpPrincipal(req: FastifyRequest): McpPrincipal | undefined {
  const token = req.headers[HEADER];
  return typeof token === "string" ? pending.get(token) : undefined;
}
