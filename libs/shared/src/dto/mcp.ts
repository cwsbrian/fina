/** Verified details shown before an OAuth client can access Fina through MCP. */
export type McpConsentInfoDTO = {
  clientName: string | null;
  clientId: string;
  redirectUri: string | null;
  scope: string | null;
};
