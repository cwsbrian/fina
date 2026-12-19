import type { WorkspaceSummary } from "./workspace.js";
import type { McpWorkspaceChange } from "../schemas/mcp.js";

export type McpConnectedClientDTO = {
  clientId: string;
  clientName: string | null;
  access: McpWorkspaceChange;
};

export type McpConnectionsDTO = {
  clients: McpConnectedClientDTO[];
  workspaces: WorkspaceSummary[];
};

/** Verified details shown before an OAuth client can access Fina through MCP. */
export type McpConsentInfoDTO = {
  clientName: string | null;
  clientId: string;
  redirectUri: string | null;
  scope: string | null;
  workspaces: WorkspaceSummary[];
  access: McpWorkspaceChange | null;
};
