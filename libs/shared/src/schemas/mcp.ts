import { z } from "zod";

export const MCP_WORKSPACE_SCOPES = ["mcp:read", "mcp:write"];

export const McpWorkspaceSelectionBody = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("all") }).strict(),
  z.object({ mode: z.literal("selected"), workspaceIds: z.array(z.string().min(1).max(200)).min(1) }).strict(),
]);

export const McpWorkspaceChangeBody = z.object({
  version: z.number().int().nonnegative().nullable(),
  selection: McpWorkspaceSelectionBody.or(z.object({ mode: z.literal("paused") }).strict()),
}).strict();

export const McpConnectionAccessBody = z.object({
  clientId: z.string().min(1),
  access: McpWorkspaceChangeBody,
}).strict();

export type McpWorkspaceSelection = z.infer<typeof McpWorkspaceSelectionBody>;
export type McpWorkspaceChange = z.infer<typeof McpWorkspaceChangeBody>;
