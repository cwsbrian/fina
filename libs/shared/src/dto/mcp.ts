import type { WorkspaceSummary } from "./workspace.js";
import type { McpApiKeyPermission, McpWorkspaceChange, McpWorkspaceSelection } from "../schemas/mcp.js";

export type McpConnectedClientDTO = {
  clientId: string;
  clientName: string | null;
  access: McpWorkspaceChange;
  unavailableWorkspaceCount?: number;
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
  unavailableWorkspaceCount?: number;
};

export type McpApiKeyDTO = {
  id: string;
  name: string;
  permission: McpApiKeyPermission;
  selection: McpWorkspaceSelection;
  paused: boolean;
  version: number;
  createdAt: string;
  expiresAt: string | null;
  creationRequestId: string | null;
  unavailableWorkspaceCount: number;
};

export type McpApiKeyCreatedDTO = { key: McpApiKeyDTO; secret: string };
export type McpApiKeyCreateResult = McpApiKeyCreatedDTO | { key: McpApiKeyDTO | null };
