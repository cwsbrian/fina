import { APIError } from "better-auth";
import { z } from "zod";
import { MCP_WORKSPACE_SCOPES } from "@fina/shared";

export const MUSE_REDIRECT_URI = "https://agent.meta.ai/api/hatch/oauth/callback";
export const MCP_OAUTH_SCOPES = ["openid", "profile", "offline_access", ...MCP_WORKSPACE_SCOPES];
export const MCP_OAUTH_GRANTS = ["authorization_code", "refresh_token"] as const;

const registration = z.object({
  redirect_uris: z.tuple([z.literal(MUSE_REDIRECT_URI)]),
  scope: z.string().max(200).optional(),
  token_endpoint_auth_method: z.literal("none").optional(),
  grant_types: z.array(z.enum(MCP_OAUTH_GRANTS)).min(1).max(2).optional(),
  response_types: z.tuple([z.literal("code")]).optional(),
  application_type: z.enum(["web", "native"]).optional(),
  require_pkce: z.literal(true).optional(),
  // The callback alone does not verify the caller's brand or identity.
  client_name: z.string().max(200).optional(),
  client_uri: z.string().max(2048).optional(),
  logo_uri: z.string().max(2048).optional(),
  software_id: z.string().max(200).optional(),
  software_version: z.string().max(200).optional(),
}).strict();

export function constrainMuseRegistration(body: unknown, headers?: Headers) {
  const redirectUris = (body as { redirect_uris?: unknown } | null)?.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length !== 1 || redirectUris[0] !== MUSE_REDIRECT_URI) {
    throw new APIError("BAD_REQUEST", { error: "invalid_redirect_uri" });
  }
  const parsed = registration.safeParse(body);
  if (!parsed.success || headers?.has("cookie") || headers?.has("authorization")) {
    // A browser session would make the registering user the client owner,
    // allowing later changes to metadata that this endpoint constrains.
    throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata" });
  }
  const scopes = parsed.data.scope?.trim().split(/\s+/).filter(Boolean);
  if (scopes?.some((scope) => !MCP_OAUTH_SCOPES.includes(scope))) {
    throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata" });
  }

  // Better Auth merges a hook's returned context with the request. Replace
  // the input metadata in place so unchecked display fields cannot survive.
  const metadata = body as Record<string, unknown>;
  for (const key of Object.keys(metadata)) delete metadata[key];
  Object.assign(metadata, {
    redirect_uris: [MUSE_REDIRECT_URI],
    client_name: "Muse callback (agent.meta.ai)",
    token_endpoint_auth_method: "none",
    application_type: "web",
    grant_types: [...MCP_OAUTH_GRANTS],
    response_types: ["code"],
    scope: scopes?.length ? scopes.join(" ") : MCP_OAUTH_SCOPES.join(" "),
  });
}
