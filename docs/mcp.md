# Connect an AI client to Fina

Fina exposes a remote MCP endpoint at `https://<api-host>/mcp`. Use the same public API host as `BETTER_AUTH_URL`. The client should connect with OAuth authorization code and PKCE; Fina prompts the user to sign in and approve read and write access. The MCP resource identifier is the endpoint URL. Authorization server and protected resource metadata are published under `/.well-known/`.

MCP authorization is for existing Fina accounts only. Its signed login page offers password, Google, and Apple sign-in for existing users without a registration option; a signed `/sign-up` URL returns to sign-in. The API rejects registration requests carrying a verified MCP OAuth query, and its user-create hook blocks new users when either the current request or a social provider callback carries trusted MCP authorization context. Ordinary email, social, and invitation registration remain available without changing existing clients. Create and verify an account before starting a separate MCP connection. No MCP tool creates a Fina user account.

## Deployment

1. Deploy the database migration `20261217153500_mcp_oauth` before deploying the API. It adds Better Auth's JWT key and OAuth client, resource, consent, and token tables.
2. Set `BETTER_AUTH_URL` to the public API origin and `WEB_APP_URL` to the public web origin. Production MCP resources require HTTPS. The API uses the existing `BETTER_AUTH_SECRET` to protect OAuth state; do not change that secret during the rollout.
3. Deploy API and web together. The web app supplies `/sign-in` and `/mcp/consent` for authorization.
4. In an MCP client that supports Client ID Metadata Documents and OAuth, add `https://<api-host>/mcp` as a remote server. Request `mcp:read` and `mcp:write` (and `offline_access` for refresh tokens). The client must use the MCP URL as its OAuth `resource` parameter. The OAuth provider is based on Better Auth's [MCP integration](https://better-auth.com/docs/plugins/mcp) and the transport uses the [official TypeScript MCP SDK](https://ts.sdk.modelcontextprotocol.io/v2/).

The API build uses CommonJS and the OAuth plugin is published as an ES module. Run the built API on Node 20.19 or later, which supports loading it from CommonJS.

Fina uses CIMD for client identity. It does not allow anonymous dynamic client registration. Older MCP clients that only support DCR need a separately registered OAuth client; do not enable unauthenticated DCR to work around this. The SDK serves the current 2026 protocol and the stateless 2025 Streamable HTTP protocol.

## Tools

Each tool name describes one fixed Fina API operation. Its advertised input schema shows required path parameters, query filters, and JSON body fields. Supply `params` for path parameters (for example `{ "id": "workspace-id", "txId": "transaction-id" }`), `query` for URL query values, and `body` for writes. Workspace routes derive the workspace header from `params.id`; `create_chat_thread` instead requires a top-level `workspaceId` argument because its API route has no workspace ID in the URL. List workspaces first to obtain an authorized ID. The normal route validates the body and enforces membership, role, tier, and rate limits. The `mcp:write` OAuth grant authorizes a client to perform writes without a separate server-side prompt for each action; approve only a client you trust with those changes.

The catalog is defined in `apps/api/src/mcp/operations.ts`, with tool descriptions and input schemas in `apps/api/src/mcp/catalog.ts`. It currently covers profile, workspaces and members, accounts, transactions, categories, budgets, analysis, recurring expenses, schedules, goals, invitations, chat, and action intents. Both profile tools use `/me/profile`, a profile-only response that excludes billing data and does not refresh IAP state. The profile write retains the ordinary `/me` validation and update rules.

## Deliberate exclusions

The following routes are intentionally outside the MCP tool catalog:

- Plaid link-token, hosted-token, exchange, connection listing, sync, and disconnect: bank connection management remains in Fina's interactive app flow. Raw link tokens, public tokens, and exchange credentials must not enter model-visible output.
- Billing checkout, portal, sync, and IAP routes: payment actions and provider state remain outside MCP.
- Better Auth sign-in, account deletion, and invite-by-token sign-up/accept: browser authentication, irreversible account management, or bearer invitation secrets.
- `/me/distribution`: native App Store signed payload and device validation.
- Device registration and push test: device push tokens and device-only behavior.
- Support tickets: multipart file attachments require a separate MCP upload design.
- `/internal/admin/*`: existing admin token and role checks are separate from user OAuth. User OAuth alone must not grant this capability.
- Webhooks, health checks, and service-only endpoints: no end-user OAuth principal.

Do not expand the operation list by accepting an arbitrary path or method from a model. Any new tool must name a specific route and review its response for secrets.
