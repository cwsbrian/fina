# Connect an AI client to Fina

Fina exposes a remote MCP endpoint at `https://<api-host>/mcp`. Use the same public API host as `BETTER_AUTH_URL`. The client should connect with OAuth authorization code and PKCE; Fina prompts the user to sign in and approve read and write access. The MCP resource identifier is the endpoint URL. Authorization server and protected resource metadata are published under `/.well-known/`.

MCP authorization is for existing Fina accounts only. Its signed login page offers password, Google, and Apple sign-in for existing users without a registration option; a signed `/sign-up` URL returns to sign-in. The API rejects registration requests carrying a verified MCP OAuth query, and its user-create hook blocks new users when either the current request or a social provider callback carries trusted MCP authorization context. Ordinary email, social, and invitation registration remain available without changing existing clients. Create and verify an account before starting a separate MCP connection. No MCP tool creates a Fina user account.

## Connect Meta Muse with OAuth

1. In Meta Muse, ask: “Create a custom connector named Fina. Use remote MCP over Streamable HTTP at `https://api.withfina.com/mcp` with OAuth.” If Muse asks for setup details, supply the same URL and choose OAuth.
2. Open Muse’s **Connect** or **Sign in** prompt. On Fina’s sign-in page, use your existing Fina email and password, Google, or Apple account. Create and verify your Fina account separately first if needed.
3. On the Fina consent page, open **Connection details** and check that the callback is `https://agent.meta.ai/api/hatch/oauth/callback`. Choose **Select workspaces** for fixed access or **All workspaces** to include workspaces you join later. Review the requested permissions and approve. The browser returns to Muse.
4. Ask Muse to list your Fina workspaces. Use **Settings → Account → AI connections** in Fina to edit or pause access. If Muse cached the previous discovery result, remove the unfinished connector and add it again after the API update is live.

Fina publishes both CIMD and Dynamic Client Registration. Public registration is limited to Muse’s exact callback with a public client, authorization code, S256 PKCE, and refresh tokens. Fina displays the callback host and assigns the consent screen name based on that callback. [OAuth registration standard](https://www.rfc-editor.org/rfc/rfc7591), [observed Muse request](https://mcptower.com/blog/how-muse-calls-mcp-servers#the-sign-in-a-client-named-muse).

The MCP URL must appear as the OAuth `resource` during authorization or the initial token exchange. Omitting it in both requests can produce a token that MCP rejects because it lacks the MCP audience. Verify the actual Muse connector on this path after deployment.

## Connect with an MCP API key

1. Sign into Fina. On web, open **Settings → Account → AI connections**. On mobile, open **More → AI Connections**.
2. Choose **New API key**. Name it, choose **Read only** or **Read and write**, and select its workspaces. The default expiration is 30 days. **No expiration** supports agents that need continuing access.
3. Copy the key when Fina shows it. Configure the client to send `Authorization: Bearer <key>` when it calls `https://api.withfina.com/mcp`. In Muse, use the secure credential prompt if it offers Bearer authentication. Keep the key in the client’s credential store.
4. Edit, pause, resume, or revoke the key in AI Connections. Changes take effect on the next request. If Fina can’t confirm creation, retry the same request. A key that was already created will appear in the list, and you can revoke it and create a replacement if its secret was lost. Name and permission changes keep your earlier workspace selection, including workspaces you may rejoin later. Use **Replace workspace selection** to change that list.

## Deployment

1. Apply pending database migrations before deploying the API, including `20261219140000_mcp_api_keys` and `20261219150000_mcp_api_key_creation_attempts`.
2. Set `BETTER_AUTH_URL` to the public API origin and `WEB_APP_URL` to the public web origin. Production MCP resources require HTTPS. The API uses the existing `BETTER_AUTH_SECRET` to protect OAuth state; do not change that secret during the rollout.
3. Deploy API and web together. The web app supplies `/sign-in` and `/mcp/consent` for authorization.
4. In an MCP client that supports Client ID Metadata Documents and OAuth, add `https://<api-host>/mcp` as a remote server. Request `mcp:read` and `mcp:write` (and `offline_access` for refresh tokens). The client must use the MCP URL as its OAuth `resource` parameter. The OAuth provider is based on Better Auth's [MCP integration](https://better-auth.com/docs/plugins/mcp) and the transport uses the [official TypeScript MCP SDK](https://ts.sdk.modelcontextprotocol.io/v2/).

The API build uses CommonJS and the OAuth plugin is published as an ES module. Run the built API on Node 20.19 or later, which supports loading it from CommonJS.

The SDK serves the current 2026 protocol and the stateless 2025 Streamable HTTP protocol.

## Tools

Each tool name describes one fixed Fina API operation. Its advertised input schema shows required path parameters, query filters, and JSON body fields. Supply `params` for path parameters (for example `{ "id": "workspace-id", "txId": "transaction-id" }`), `query` for URL query values, and `body` for writes. Workspace routes derive the workspace header from `params.id`. Supply a top-level `workspaceId` when calling `create_chat_thread`. List workspaces first to obtain an authorized ID. The normal route validates the body and enforces membership, role, tier, and rate limits. Clients with the `mcp:write` OAuth grant or a read/write key can perform writes after the initial approval.

The catalog is defined in `apps/api/src/mcp/operations.ts`, with tool descriptions and input schemas in `apps/api/src/mcp/catalog.ts`. It currently covers profile, workspaces and members, accounts, transactions, categories, budgets, analysis, recurring expenses, schedules, goals, invitations, chat, and action intents. Both profile tools use `/me/profile`, a profile-only response that excludes billing data and does not refresh IAP state. The profile write retains the ordinary `/me` validation and update rules.

In `list_accounts`, `balanceSource: "plaid_cached"` identifies a cached Plaid balance. `lastBalanceSyncAt` is when Fina fetched and saved the cache. `plaidItemLastSyncAt` records transaction sync, and `plaidItemStatus` indicates the connection state. Use `id` to reference the account and `isPlaidLinked` to check its origin. The deprecated `plaidAccountId` key preserves the old null check and contains a Fina-local account ID for linked accounts.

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
