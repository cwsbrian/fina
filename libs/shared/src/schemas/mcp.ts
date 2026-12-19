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

export const MCP_API_KEY_PERMISSIONS = ["read", "read_write"] as const;
export const MCP_API_KEY_EXPIRATIONS = ["30_days", "90_days", "never"] as const;
export const MCP_API_KEY_DEFAULT_EXPIRATION = "30_days";
export const MCP_API_KEY_EXPIRATION_LABELS = {
  "30_days": "30 days",
  "90_days": "90 days",
  never: "No expiration",
} as const;

const apiKeySettings = {
  name: z.string().trim().min(1).max(80),
  permission: z.enum(MCP_API_KEY_PERMISSIONS),
  selection: McpWorkspaceSelectionBody,
};

export const McpApiKeyCreateBody = z.object({
  ...apiKeySettings,
  requestId: z.string().uuid(),
  expiration: z.enum(MCP_API_KEY_EXPIRATIONS).default(MCP_API_KEY_DEFAULT_EXPIRATION),
}).strict();

const keyVersion = z.number().int().nonnegative();
export const McpApiKeyUpdateBody = z.union([
  z.object(apiKeySettings).partial().extend({ version: keyVersion }).strict().refine(
    ({ name, permission, selection }) => name !== undefined || permission !== undefined || selection !== undefined,
  ),
  z.object({ paused: z.boolean(), version: keyVersion }).strict(),
]);

export type McpApiKeyPermission = typeof MCP_API_KEY_PERMISSIONS[number];
export type McpApiKeyExpiration = typeof MCP_API_KEY_EXPIRATIONS[number];
