import type { ApiFetch } from "./api-client.js";
import type { McpApiKeyCreateResult, McpApiKeyDTO } from "../dto/mcp.js";
import { isApiError } from "../errors.js";

export const MCP_API_KEYS_PATH = "/mcp/api-keys";

async function withDeadline<T>(request: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

export async function submitMcpApiKey(
  apiFetch: ApiFetch,
  body: { requestId: string },
  retrying: boolean,
): Promise<McpApiKeyCreateResult | undefined> {
  try {
    return await withDeadline((signal) => apiFetch<McpApiKeyCreateResult>(MCP_API_KEYS_PATH, {
      method: "POST",
      body: JSON.stringify(body),
      signal,
    }));
  } catch (error) {
    // A refusal on a retry cannot settle an earlier request whose response was lost.
    if (isApiError(error)) {
      // The server only validates membership after ruling out a committed attempt.
      if (error.code === "invalid_workspace_selection" ||
        (!retrying && error.status >= 400 && error.status < 500 && error.status !== 408)) throw error;
    }
    try {
      const keys = await withDeadline((signal) => apiFetch<McpApiKeyDTO[]>(MCP_API_KEYS_PATH, { signal }));
      const key = keys.find((entry) => entry.creationRequestId === body.requestId);
      return key ? { key } : undefined;
    } catch {
      return undefined;
    }
  }
}

export function mcpApiKeySaveError(error: unknown) {
  if (!isApiError(error)) return "Could not save this key. Try again.";
  switch (error.code) {
    case "workspace_access_changed":
    case "connection_not_found":
      return "This key changed elsewhere. Reopen AI Connections to refresh it.";
    case "invalid_workspace_selection":
      return "Your available workspaces changed. Reopen AI Connections and choose again.";
    case "unauthenticated":
      return "Sign in again to manage API keys.";
    case "invalid_origin":
      return "Open Fina directly to manage API keys.";
    case "rate_limit_exceeded":
      return "Too many requests. Wait a moment before saving.";
    case "invalid_body":
      return "Check the name, permission, and workspace selection.";
    default:
      return error.status >= 400 && error.status < 500
        ? "Fina declined the change. Reopen AI Connections to check your access."
        : "Could not save this key. Try again.";
  }
}
