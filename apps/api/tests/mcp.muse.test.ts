import { createHash } from "node:crypto";
import { registerClient } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/server.js";
import { testEnv } from "./helpers/test-env.js";
import { prisma } from "../src/db.js";

import { signUpAndGetCookie, getOwnerWorkspaceId } from "./helpers/auth.js";

// Stub the external metadata fetch only. The provider still validates and
// persists the document through its real CIMD and authorization endpoints.
vi.mock("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: async (url: string) => {
    if (url !== "https://client.example.test/oauth-metadata.json") return new Response(null, { status: 404 });
    return Response.json({
      client_id: url,
      client_name: "CIMD regression client",
      redirect_uris: ["http://127.0.0.1:9876/callback"],
      application_type: "native",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      scope: "openid profile offline_access mcp:read",
    });
  },
}));

const env = testEnv({ BETTER_AUTH_URL: "http://localhost:4000" });
let app: FastifyInstance;

beforeAll(async () => { app = await buildApp(env); });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

describe("Muse MCP OAuth", () => {
  it("publishes a registration endpoint alongside CIMD in both issuer metadata documents", async () => {
    for (const url of ["/.well-known/oauth-authorization-server/api/auth", "/api/auth/.well-known/openid-configuration"]) {
      const response = await app.inject(url);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        issuer: `${env.BETTER_AUTH_URL}/api/auth`,
        client_id_metadata_document_supported: true,
        registration_endpoint: `${env.BETTER_AUTH_URL}/api/auth/oauth2/register`,
      });
    }
  });

  it("continues discovering CIMD clients with their own callback and identity scopes", async () => {
    const clientId = "https://client.example.test/oauth-metadata.json";
    const target = new URLSearchParams({
      client_id: clientId, redirect_uri: "http://127.0.0.1:9876/callback", response_type: "code",
      resource: `${env.BETTER_AUTH_URL}/mcp`, scope: "openid profile offline_access mcp:read",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update("cimd-regression-verifier").digest("base64url"),
      state: "cimd-state",
    });
    const authorization = await app.inject(`/api/auth/oauth2/authorize?${target}`);
    expect(authorization.statusCode, authorization.body).toBe(302);
    const login = new URL(authorization.headers.location as string);
    expect(login.pathname).toBe("/sign-in");
    expect(login.searchParams.has("sig")).toBe(true);
    const client = await prisma.oauthClient.findUniqueOrThrow({ where: { clientId } });
    expect(client.scopes).toEqual(expect.arrayContaining(["openid", "profile", "mcp:read"]));
  });

  const callback = "https://agent.meta.ai/api/hatch/oauth/callback";
  const resource = `${env.BETTER_AUTH_URL}/mcp`;
  const registration = {
    redirect_uris: [callback],
    client_name: "Muse",
    client_uri: "https://agent.meta.ai/",
    logo_uri: "https://agent.meta.ai/images/hatch/hatch.png",
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
  } as const;

  it("limits registration to the exact callback and public OAuth metadata", async () => {
    const usersBefore = await prisma.user.count();
    const clientsBefore = await prisma.oauthClient.count();
    const post = (payload: object) => app.inject({ method: "POST", url: "/api/auth/oauth2/register", payload });
    for (const redirect of [
      "https://example.test/api/hatch/oauth/callback",
      "https://agent.meta.ai/api/hatch/oauth/callback?forward=1",
      "https://agent.meta.ai/api/hatch/oauth/callback/",
      "https://agent.meta.ai:443/api/hatch/oauth/callback",
    ]) {
      const response = await post({ ...registration, redirect_uris: [redirect] });
      expect(response.json()).toMatchObject({ error: "invalid_redirect_uri" });
      expect(response.statusCode).toBe(400);
    }
    expect((await post({ ...registration, redirect_uris: [callback, "https://example.test/"] })).statusCode).toBe(400);
    for (const override of [
      { scope: "mcp:read admin" },
      { grant_types: ["authorization_code", "client_credentials"] },
      { token_endpoint_auth_method: "client_secret_post" },
      { skip_consent: true },
      { require_pkce: false },
    ]) {
      const response = await post({ ...registration, ...override });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: "invalid_client_metadata" });
    }
    expect(await prisma.oauthClient.count()).toBe(clientsBefore);
    expect(await prisma.user.count()).toBe(usersBefore);
  });

  it("discovery, registration, sign-in, scoped consent, PKCE, and refresh work with Muse's published request shape", async () => {
    const unauthenticated = await app.inject({ method: "POST", url: "/mcp", payload: {} });
    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.headers["www-authenticate"]).toContain("/.well-known/oauth-protected-resource/mcp");
    const protectedResource = (await app.inject("/.well-known/oauth-protected-resource/mcp")).json();
    expect(protectedResource.resource).toBe(resource);
    const [issuer] = protectedResource.authorization_servers;
    const metadata = (await app.inject("/.well-known/oauth-authorization-server/api/auth")).json();
    expect(metadata.issuer).toBe(issuer);
    expect(metadata.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    const registered = await registerClient(issuer, {
      metadata,
      clientMetadata: { ...registration, redirect_uris: [callback], grant_types: [...registration.grant_types] },
      fetchFn: async (url, init) => {
        expect(String(url)).toBe(metadata.registration_endpoint);
        const response = await app.inject({
          method: "POST", url: new URL(url).pathname, headers: Object.fromEntries(new Headers(init?.headers)),
          payload: await new Response(init?.body).text(),
        });
        expect(response.statusCode, response.body).toBe(201);
        expect(response.headers["cache-control"]).toContain("no-store");
        return new Response(response.rawPayload, { status: response.statusCode });
      },
    });
    const clientId = registered.client_id;
    expect(registered).toMatchObject({
      client_name: "Muse callback (agent.meta.ai)",
      token_endpoint_auth_method: "none",
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
    });
    expect(registered.client_secret).toBeUndefined();
    expect(registered.logo_uri).toBeUndefined();
    const storedClient = await prisma.oauthClient.findUniqueOrThrow({ where: { clientId } });
    expect(storedClient.userId).toBeNull();
    expect(storedClient.clientCredentialsScopes).toEqual([]);

    const password = "Mcp-muse-test-password!";
    const user = await signUpAndGetCookie(app, { email: `muse-${Date.now()}@example.test`, password });
    await prisma.user.update({ where: { id: user.userId }, data: { emailVerified: true } });
    const workspaceId = await getOwnerWorkspaceId(user.userId);
    const hidden = await prisma.workspace.create({ data: { name: "Outside the Muse grant" } });
    await prisma.membership.create({ data: { workspaceId: hidden.id, userId: user.userId, role: "owner" } });
    const verifier = "muse-test-code-verifier-012345678901234567890123456789";
    const params = new URLSearchParams({
      client_id: clientId, response_type: "code", redirect_uri: callback, state: "muse-state", resource,
      scope: "mcp:read mcp:write offline_access",
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    const authorize = (query: URLSearchParams, cookie?: string) => app.inject({
      url: `/api/auth/oauth2/authorize?${query}`, headers: cookie ? { cookie } : {},
    });

    const withoutPkce = new URLSearchParams(params);
    withoutPkce.delete("code_challenge");
    withoutPkce.delete("code_challenge_method");
    const missingPkce = await authorize(withoutPkce, user.cookie);
    expect(missingPkce.headers.location).toContain("error=");
    const badRedirect = new URLSearchParams(params);
    badRedirect.set("redirect_uri", `${callback}/`);
    const badAuthorize = await authorize(badRedirect, user.cookie);
    expect(badAuthorize.headers.location ?? "").not.toContain(`${callback}/`);

    const login = await authorize(params);
    const loginUrl = new URL(login.headers.location as string);
    expect(loginUrl.origin).toBe(env.WEB_APP_URL);
    expect(loginUrl.pathname).toBe("/sign-in");
    const oauth_query = loginUrl.search.slice(1);
    const headers = { origin: env.WEB_APP_URL, "content-type": "application/json" };
    const email = `unregistered-muse-${Date.now()}@example.test`;
    const signup = await app.inject({
      method: "POST", url: "/api/auth/sign-up/email", headers, payload: { email, password, name: "Blocked", oauth_query },
    });
    expect(signup.statusCode).toBe(403);
    expect(signup.json().code).toBe("MCP_EXISTING_ACCOUNT_REQUIRED");
    const unknownUser = await app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers, payload: { email, password, oauth_query } });
    expect(unknownUser.statusCode).toBe(401);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();

    const loginResponse = await app.inject({
      method: "POST", url: "/api/auth/sign-in/email", headers, payload: { email: user.email, password, oauth_query },
    });
    expect(loginResponse.statusCode).toBe(200);
    const signedInCookie = [loginResponse.headers["set-cookie"]].flat().filter(Boolean).join("; ");
    expect(signedInCookie).toContain("session_token");
    const consent = await authorize(params, signedInCookie);
    const consentUrl = new URL(consent.headers.location as string);
    expect(consentUrl.origin).toBe(env.WEB_APP_URL);
    expect(consentUrl.pathname).toBe("/mcp/consent");
    const consentInfo = await app.inject({ url: `/mcp/consent-info${consentUrl.search}`, headers: { cookie: signedInCookie } });
    expect(consentInfo.json()).toMatchObject({ clientName: "Muse callback (agent.meta.ai)", redirectUri: callback });
    const approved = await app.inject({
      method: "POST", url: "/api/auth/oauth2/consent", headers: { ...headers, cookie: signedInCookie },
      payload: { accept: true, oauth_query: consentUrl.search.slice(1),
        workspaceAccess: { version: null, selection: { mode: "selected", workspaceIds: [workspaceId] } } },
    });
    expect(approved.statusCode, approved.body).toBe(200);
    const destination = new URL(approved.json().url);
    expect(destination.origin + destination.pathname).toBe(callback);
    expect(destination.searchParams.get("state")).toBe("muse-state");
    const code = destination.searchParams.get("code");
    expect(code).toBeTruthy();
    const token = (fields: Record<string, string>) => app.inject({
      method: "POST", url: "/api/auth/oauth2/token", headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ client_id: clientId, resource, ...fields }).toString(),
    });
    expect((await token({ grant_type: "client_credentials" })).statusCode).toBe(400);
    const tokens = await token({ grant_type: "authorization_code", redirect_uri: callback, code: code!, code_verifier: verifier });
    expect(tokens.statusCode).toBe(200);
    const { access_token, refresh_token } = tokens.json();
    expect(refresh_token).toBeTruthy();
    const rpc = (access: string, method: string, params: object) => app.inject({
      method: "POST", url: "/mcp",
      headers: { authorization: `Bearer ${access}`, accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25" },
      payload: { jsonrpc: "2.0", id: 1, method, params },
    });
    const initialized = await rpc(access_token, "initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "muse-custom-connector", version: "1" },
    });
    expect(initialized.body).toContain("2025-11-25");
    const read = await rpc(access_token, "tools/call", { name: "list_workspaces", arguments: {} });
    expect(read.body).toContain(workspaceId);
    expect(read.body).not.toContain(hidden.id);
    const write = (id: string, access = access_token) => rpc(access, "tools/call", {
      name: "create_account", arguments: { params: { id }, body: { name: "Muse test account" } },
    });
    expect((await write(workspaceId)).body).toContain("Muse test account");
    expect((await write(hidden.id)).body).toContain("workspace_access_denied");
    expect((await token({ grant_type: "refresh_token", refresh_token, scope: "mcp:read admin" })).statusCode).toBe(400);
    const refreshed = await token({ grant_type: "refresh_token", refresh_token });
    expect(refreshed.statusCode).toBe(200);
    expect((await write(hidden.id, refreshed.json().access_token)).body).toContain("workspace_access_denied");
    // The token endpoint may omit a replacement. Clients then keep the
    // existing refresh token, as allowed by RFC 6749 section 6.
    const narrowed = await token({
      grant_type: "refresh_token", refresh_token: refreshed.json().refresh_token ?? refresh_token, scope: "mcp:read",
    });
    expect(narrowed.statusCode, narrowed.statusCode !== 200 ? narrowed.json().error_description : undefined).toBe(200);
    expect((await write(workspaceId, narrowed.json().access_token)).body).toContain("insufficient_scope");
  });

  it("rate limits anonymous registration", async () => {
    const limited = await buildApp({ ...env, RATE_LIMIT_TEST: "1" });
    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        const response = await limited.inject({ method: "POST", url: "/api/auth/oauth2/register", payload: {} });
        expect(response.statusCode).toBe(attempt < 5 ? 400 : 429);
      }
    } finally {
      await limited.close();
    }
  });
});
