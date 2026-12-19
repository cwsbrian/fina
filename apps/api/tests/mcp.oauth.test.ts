import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { CLIENT_PLATFORM_HEADER } from "@fina/shared";
import { buildApp } from "../src/server.js";
import { prisma } from "../src/db.js";
import { testEnv } from "./helpers/test-env.js";
import { signUpAndGetCookie, getOwnerWorkspaceId } from "./helpers/auth.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { OPERATIONS } from "../src/mcp/operations.js";

const env = testEnv({
  BETTER_AUTH_URL: "http://localhost:4000",
  GOOGLE_CLIENT_ID: "mcp-test-google-client",
  GOOGLE_CLIENT_SECRET: "mcp-test-google-secret",
});
let app: FastifyInstance;

beforeAll(async () => { app = await buildApp(env); await app.ready(); });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

describe("MCP OAuth client", () => {
  it("maps every tool to a registered API route", () => {
    for (const [name, method, url] of OPERATIONS) {
      expect(app.hasRoute({ method, url }), name).toBe(true);
    }
  });

  it("rejects unsupported MCP stream GET with 405", async () => {
    const response = await app.inject({ method: "GET", url: "/mcp", headers: { accept: "text/event-stream" } });
    expect(response.statusCode).toBe(405);
    expect(response.headers.allow).toBe("POST");
  });

  it("discovers OAuth, obtains a user token, lists tools and enforces workspace scope", async () => {
    const user = await signUpAndGetCookie(app, { email: `mcp-${Date.now()}@example.com` });
    const workspaceId = await getOwnerWorkspaceId(user.userId);
    const viewerWorkspace = await prisma.workspace.create({ data: { name: "Viewer workspace" } });
    const foreign = await prisma.workspace.create({ data: { name: "Foreign workspace" } });
    await prisma.membership.create({ data: { workspaceId: viewerWorkspace.id, userId: user.userId, role: "viewer" } });
    const clientResponse = await app.inject({
      method: "POST", url: "/api/auth/oauth2/create-client",
      headers: { cookie: user.cookie, origin: env.WEB_APP_URL, "content-type": "application/json" },
      payload: JSON.stringify({ client_name: "MCP test", redirect_uris: ["http://127.0.0.1:9876/callback"], token_endpoint_auth_method: "none", application_type: "native", scope: "mcp:read mcp:write offline_access" }),
    });
    expect(clientResponse.statusCode).toBe(201);
    const clientId = clientResponse.json().client_id as string;
    const verifier = "mcp-test-verifier-long-and-random-enough-1234567890";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authorizeUrl = new URL("/api/auth/oauth2/authorize", env.BETTER_AUTH_URL);
    for (const [key, value] of Object.entries({ response_type: "code", client_id: clientId, redirect_uri: "http://127.0.0.1:9876/callback", scope: "mcp:read mcp:write offline_access", code_challenge: challenge, code_challenge_method: "S256", resource: "http://localhost:4000/mcp", state: "test-state" })) authorizeUrl.searchParams.set(key, value);
    const login = await app.inject({ method: "GET", url: authorizeUrl.pathname + authorizeUrl.search });
    expect(login.statusCode).toBe(302);
    const loginUrl = new URL(login.headers.location as string);
    expect(loginUrl.origin).toBe(env.WEB_APP_URL);
    expect(loginUrl.pathname).toBe("/sign-in");
    expect(loginUrl.searchParams.has("sig")).toBe(true);
    expect(loginUrl.searchParams.has("ba_param")).toBe(true);
    const signedQuery = loginUrl.search.slice(1);
    const beforeCreate = app.fina.auth.options.databaseHooks?.user?.create?.before;
    const { secret } = await app.fina.auth.$context;
    await expect(beforeCreate?.({} as never, {
      body: { oauth_query: signedQuery }, context: { secret },
    } as never)).rejects.toMatchObject({
      body: { code: "MCP_EXISTING_ACCOUNT_REQUIRED" },
    });
    await expect(beforeCreate?.({} as never, {
      body: { oauth_query: "forged" }, context: { secret },
    } as never)).rejects.toMatchObject({
      body: { code: "INVALID_OAUTH_QUERY" },
    });
    const blockedSignup = await app.inject({
      method: "POST", url: "/api/auth/sign-up/email",
      headers: { origin: env.WEB_APP_URL, "content-type": "application/json" },
      payload: JSON.stringify({ name: "MCP newcomer", email: `mcp-new-${Date.now()}@example.com`, password: "Password123!", oauth_query: signedQuery }),
    });
    expect(blockedSignup.statusCode).toBe(403);
    expect(blockedSignup.body).toContain("MCP_EXISTING_ACCOUNT_REQUIRED");
    const noResourceUrl = new URL(authorizeUrl);
    noResourceUrl.searchParams.delete("resource");
    const defaultResourceLogin = await app.inject({ method: "GET", url: noResourceUrl.pathname + noResourceUrl.search });
    expect(defaultResourceLogin.statusCode).toBe(302);
    const defaultResourceQuery = new URL(defaultResourceLogin.headers.location as string).search.slice(1);
    const defaultResourceSignup = await app.inject({
      method: "POST", url: "/api/auth/sign-up/email",
      headers: { origin: env.WEB_APP_URL, "content-type": "application/json" },
      payload: JSON.stringify({ name: "Default resource newcomer", email: `mcp-default-${Date.now()}@example.com`, password: "Password123!", oauth_query: defaultResourceQuery }),
    });
    expect(defaultResourceSignup.statusCode).toBe(403);
    for (const [path, body] of [
      ["/api/auth/sign-in/magic-link", { email: "new@example.com" }],
      ["/api/auth/email-otp/send-verification-otp", { email: "new@example.com", type: "sign-in" }],
    ] as const) {
      const response = await app.inject({
        method: "POST", url: path,
        headers: { origin: env.WEB_APP_URL, "content-type": "application/json" },
        payload: JSON.stringify({ ...body, oauth_query: signedQuery }),
      });
      expect(response.statusCode, path).toBe(403);
    }
    const blockedSocialRegistration = await app.inject({
      method: "POST", url: "/api/auth/sign-in/social",
      headers: { origin: env.WEB_APP_URL, "content-type": "application/json" },
      payload: JSON.stringify({ provider: "google", requestSignUp: true, oauth_query: signedQuery }),
    });
    expect(blockedSocialRegistration.statusCode).toBe(403);
    expect(blockedSocialRegistration.body).toContain("MCP_EXISTING_ACCOUNT_REQUIRED");
    const existingSocialStart = await app.inject({
      method: "POST", url: "/api/auth/sign-in/social",
      headers: { origin: env.WEB_APP_URL, "content-type": "application/json" },
      payload: JSON.stringify({ provider: "google", oauth_query: signedQuery }),
    });
    expect(existingSocialStart.statusCode).toBe(200);
    expect(existingSocialStart.json().url).toContain("accounts.google.com");
    const ordinarySocialStart = await app.inject({
      method: "POST", url: "/api/auth/sign-in/social",
      headers: { origin: env.WEB_APP_URL, "content-type": "application/json" },
      payload: JSON.stringify({ provider: "google", requestSignUp: true }),
    });
    expect(ordinarySocialStart.statusCode).toBe(200);
    const authorization = await app.inject({ method: "GET", url: authorizeUrl.pathname + authorizeUrl.search, headers: { cookie: user.cookie } });
    expect(authorization.statusCode).toBe(302);
    const consentUrl = new URL(authorization.headers.location as string);
    expect(consentUrl.pathname).toBe("/mcp/consent");
    expect(consentUrl.origin).toBe(env.WEB_APP_URL);
    const consentInfo = await app.inject({ method: "GET", url: `/mcp/consent-info${consentUrl.search}`, headers: { cookie: user.cookie } });
    expect(consentInfo.statusCode).toBe(200);
    expect(consentInfo.json().clientId).toBe(clientId);
    expect(consentInfo.json().workspaces.map(({ id }: { id: string }) => id)).toEqual(
      expect.arrayContaining([workspaceId, viewerWorkspace.id]),
    );
    expect(consentInfo.json().workspaces).toHaveLength(2);
    expect(consentInfo.json().access).toBeNull();
    const selected = { mode: "selected", workspaceIds: [workspaceId, viewerWorkspace.id] };
    const ios = { [CLIENT_PLATFORM_HEADER]: "ios" };
    const android = { [CLIENT_PLATFORM_HEADER]: "android" };
    const submit = (body: Record<string, unknown>, originHeaders: Record<string, string> = { origin: env.WEB_APP_URL }) => app.inject({
      method: "POST", url: "/api/auth/oauth2/consent",
      headers: { cookie: user.cookie, ...originHeaders, "content-type": "application/json" },
      payload: { oauth_query: consentUrl.search.slice(1), ...body },
    });
    const nativeConsent = await submit({ accept: true, workspaceAccess: { version: null, selection: selected } }, ios);
    expect(nativeConsent.statusCode).toBe(403);
    expect(nativeConsent.json()).toEqual({ error: "invalid_origin" });
    expect((await submit({ accept: false })).json().url).toContain("error=access_denied");
    expect(await prisma.mcpWorkspaceAccess.count({ where: { userId: user.userId, clientId } })).toBe(0);
    expect((await submit({ accept: true })).statusCode).toBe(400);
    expect((await submit({
      accept: true,
      workspaceAccess: { version: null, selection: { mode: "selected", workspaceIds: [workspaceId, foreign.id] } },
    })).statusCode).toBe(400);
    const consent = await submit({ accept: true, workspaceAccess: { version: null, selection: selected } });
    expect(consent.statusCode).toBe(200);
    const callback = new URL(consent.json().url);
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();
    const form = new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code: code!, redirect_uri: "http://127.0.0.1:9876/callback", code_verifier: verifier, resource: "http://localhost:4000/mcp" });
    const tokenResponse = await app.inject({ method: "POST", url: "/api/auth/oauth2/token", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: form.toString() });
    expect(tokenResponse.statusCode).toBe(200);
    const token = tokenResponse.json().access_token as string;
    async function mcp(method: string, params?: unknown, accessToken = token) {
      return app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }) });
    }
    const toolCall = (name: string, args: unknown = {}) => mcp("tools/call", { name, arguments: args });
    const changeAccess = (selection: object, version: number | null, cookie = user.cookie, originHeaders: Record<string, string> = { origin: env.WEB_APP_URL }) => app.inject({
      method: "PUT",
      url: "/mcp/connections",
      headers: { cookie, ...originHeaders },
      payload: { clientId, access: { selection, version } },
    });
    const connections = await app.inject({ url: "/mcp/connections", headers: { cookie: user.cookie, ...ios } });
    expect(connections.statusCode).toBe(200);
    expect(connections.json().clients).toEqual([
      { clientId, clientName: "MCP test", access: { version: 0, selection: selected } },
    ]);
    expect((await app.inject({ url: "/mcp/connections", headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
    expect((await changeAccess({ mode: "all" }, 0, "")).statusCode).toBe(401);
    expect((await changeAccess({ mode: "all" }, 0, "", ios)).statusCode).toBe(401);
    for (const originHeaders of [{}, { ...ios, origin: "null" }, { ...ios, origin: "https://example.com" }]) {
      const blocked = await changeAccess({ mode: "all" }, 0, user.cookie, originHeaders);
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toEqual({ error: "invalid_origin" });
    }
    expect((await changeAccess({ mode: "selected", workspaceIds: [foreign.id] }, 0)).statusCode).toBe(400);
    const otherUser = await signUpAndGetCookie(app, { email: `mcp-other-${Date.now()}@example.com` });
    expect((await changeAccess({ mode: "all" }, null, otherUser.cookie)).statusCode).toBe(404);
    const listing = await mcp("tools/list");
    expect(listing.statusCode).toBe(200);
    const rpcLine = listing.body.split("\n").find((line) => line.startsWith("data: "));
    const rpc = JSON.parse(rpcLine ? rpcLine.slice(6) : listing.body) as { result: { tools: Array<{ name: string; description: string; inputSchema: { properties: Record<string, { properties?: Record<string, unknown>; required?: string[] }>; required?: string[] } }> } };
    const tools = rpc.result.tools;
    expect(tools.some((tool) => /sign.?up|register|create_user/i.test(tool.name))).toBe(false);
    expect(tools.map((tool) => tool.name).sort()).toEqual(OPERATIONS.map(([name]) => name).sort());
    for (const [name, , path] of OPERATIONS) {
      const advertised = tools.find((entry) => entry.name === name)!;
      expect(advertised.description.length, name).toBeGreaterThan(path.length + 30);
      const pathKeys = [...path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map((match) => match[1]);
      if (pathKeys.length) {
        expect(advertised.inputSchema.properties.params.required, name).toEqual(pathKeys);
      }
    }
    const tool = (name: string) => tools.find((entry) => entry.name === name)!;
    expect(tool("list_accounts").inputSchema.required).toContain("params");
    expect(tool("list_accounts").inputSchema.properties.params.required).toContain("id");
    expect(tool("list_accounts").inputSchema.properties.query.properties).toHaveProperty("includeArchived");
    expect(tool("create_account").inputSchema.required).toEqual(expect.arrayContaining(["params", "body"]));
    expect(tool("create_account").inputSchema.properties.body.required).toContain("name");
    expect(tool("invite_member").inputSchema.properties.body.required).toEqual(expect.arrayContaining(["email", "role"]));
    expect(tool("create_manual_transaction").inputSchema.properties.body.required).toEqual(expect.arrayContaining(["merchantRaw", "amount"]));
    expect(tool("create_chat_thread").inputSchema.required).toEqual(expect.arrayContaining(["workspaceId", "body"]));
    expect(tool("get_profile").description).toContain("Billing and IAP data are excluded");
    expect(tool("create_account").description).toContain("mcp:write OAuth grant");
    expect(tool("create_account").inputSchema.properties).not.toHaveProperty("confirm");
    const profile = await mcp("tools/call", { name: "get_profile", arguments: {} });
    expect(profile.statusCode).toBe(200);
    expect(profile.body).toContain(user.userId);
    expect(profile.body).not.toMatch(/billingRecovery|iapIntegrity|subscription/);
    const allowed = await mcp("tools/call", { name: "list_accounts", arguments: { params: { id: workspaceId } } });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.body).toContain("accounts");
    const denied = await mcp("tools/call", { name: "list_accounts", arguments: { params: { id: "not-a-member" } } });
    expect(denied.body).toContain("workspace_access_denied");
    const forged = await app.inject({ method: "GET", url: `/workspaces/${workspaceId}/accounts`, headers: { "x-workspace-id": workspaceId, "x-fina-internal-mcp-principal": "forged" } });
    expect(forged.statusCode).toBe(401);
    const missingName = await mcp("tools/call", { name: "create_account", arguments: { params: { id: workspaceId }, body: {} } });
    expect(missingName.body).toContain("body.name: Required");
    const created = await mcp("tools/call", { name: "create_account", arguments: { params: { id: workspaceId }, body: { name: "Cash" } } });
    expect(created.body).toContain("Cash");
    const roleDenied = await mcp("tools/call", { name: "create_account", arguments: { params: { id: viewerWorkspace.id }, body: { name: "Forbidden" } } });
    expect(roleDenied.body).toContain("insufficient_role");

    const client = new Client({ name: "fina-test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost:4000/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => {
        const target = new URL(url);
        const response = await app.inject({
          method: init?.method ?? "POST",
          url: target.pathname + target.search,
          headers: Object.fromEntries(new Headers(init?.headers)),
          ...(init?.body ? { payload: await new Response(init.body).text() } : {}),
        });
        const headers = new Headers();
        for (const [key, value] of Object.entries(response.headers)) {
          if (typeof value === "string") headers.set(key, value);
        }
        return new Response(response.rawPayload, { status: response.statusCode, headers });
      },
    });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.some((tool) => tool.name === "list_accounts")).toBe(true);
      const result = await client.callTool({ name: "list_accounts", arguments: { params: { id: workspaceId } } });
      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result.content)).toContain("accounts");
      const profileWrite = await client.callTool({ name: "update_profile", arguments: { body: { name: "MCP Profile Test" } } });
      expect(profileWrite.isError, JSON.stringify(profileWrite.content)).not.toBe(true);
      const profilePayload = JSON.parse((profileWrite.content[0] as { text: string }).text);
      expect(profilePayload.status).toBe(200);
      expect(profilePayload.data.user.name).toBe("MCP Profile Test");
      expect(Object.keys(profilePayload.data)).toEqual(["user"]);
      expect(profilePayload.data.user).not.toHaveProperty("subscription");
      expect(profilePayload.data.user).not.toHaveProperty("billingRecovery");
      expect(profilePayload.data.user).not.toHaveProperty("iapIntegrity");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: user.userId } })).name).toBe("MCP Profile Test");
      const thread = await client.callTool({ name: "create_chat_thread", arguments: { workspaceId, body: { title: "MCP chat" } } });
      expect(thread.isError, JSON.stringify(thread.content)).not.toBe(true);
      expect(JSON.stringify(thread.content)).toContain("MCP chat");
      const wrongWorkspace = await client.callTool({ name: "create_chat_thread", arguments: { workspaceId: "not-a-member", body: { title: "Denied" } } });
      expect(wrongWorkspace.isError).toBe(true);
      expect(JSON.stringify(wrongWorkspace.content)).toContain("workspace_access_denied");
    } finally {
      await client.close();
    }

    const added = await prisma.workspace.create({ data: { name: "Added later" } });
    await prisma.membership.create({ data: { workspaceId: added.id, userId: user.userId, role: "owner" } });
    const workspaceList = await toolCall("list_workspaces");
    expect(workspaceList.body).toContain(workspaceId);
    expect(workspaceList.body).toContain(viewerWorkspace.id);
    expect(workspaceList.body).not.toContain(added.id);
    expect((await toolCall("list_accounts", { params: { id: added.id } })).body).toContain("workspace_access_denied");
    expect((await toolCall("create_account", { params: { id: added.id }, body: { name: "Out of scope" } })).body).toContain("workspace_access_denied");
    expect((await toolCall("create_workspace", { body: { name: "Out of scope" } })).body).toContain("workspace_access_denied");
    const ordinaryWorkspaces = await app.inject({ url: "/workspaces", headers: { cookie: user.cookie } });
    expect(ordinaryWorkspaces.body).toContain(added.id);
    expect((await app.inject({
      url: `/workspaces/${added.id}/accounts`, headers: { cookie: user.cookie, "x-workspace-id": added.id },
    })).statusCode).toBe(200);

    const hidden = await prisma.chatThread.create({
      data: { userId: user.userId, workspaceId: added.id, title: "Hidden workspace thread", lastMessageAt: new Date() },
    });
    await prisma.chatMessage.create({
      data: { threadId: hidden.id, role: "user", blocks: [{ type: "text", markdown: "Hidden message" }] },
    });
    const global = await prisma.chatThread.create({
      data: { userId: user.userId, title: "Unassigned thread", lastMessageAt: new Date() },
    });
    const ambiguous = await prisma.chatThread.create({
      data: { userId: user.userId, workspaceId: viewerWorkspace.id, title: "Legacy brief history", mcpScopeAmbiguous: true, lastMessageAt: new Date() },
    });
    const stillPending = await prisma.actionIntent.create({
      data: {
        userId: user.userId, workspaceId, kind: "tool_call",
        payload: { tool: "createCategory", args: { name: "MCP scoped category" } },
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const otherIntent = await prisma.actionIntent.create({
      data: {
        userId: user.userId, workspaceId: added.id, kind: "tool_call",
        payload: { tool: "createCategory", args: { name: "Excluded category" } },
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect((await toolCall("consume_action_intent", {
      params: { id: workspaceId, intentId: stillPending.id }, body: { threadId: hidden.id },
    })).body).toContain("workspace_access_denied");
    expect((await toolCall("consume_action_intent", {
      params: { id: workspaceId, intentId: otherIntent.id }, body: {},
    })).body).toContain("workspace_access_denied");
    const pendingRows = await prisma.actionIntent.findMany({ where: { id: { in: [otherIntent.id, stillPending.id] } } });
    expect(pendingRows.every(({ consumedAt }) => consumedAt === null)).toBe(true);
    expect((await toolCall("consume_action_intent", {
      params: { id: workspaceId, intentId: stillPending.id }, body: {},
    })).body).toContain("MCP scoped category");

    const limitedThreads = await toolCall("list_chat_threads", { query: { limit: 1 } });
    expect(limitedThreads.body).toContain("MCP chat");
    expect((await toolCall("list_chat_threads")).body).not.toMatch(/Hidden|Unassigned|Legacy brief/);
    for (const threadId of [hidden.id, global.id, ambiguous.id]) {
      for (const [name, body] of [
        ["get_chat_thread", undefined],
        ["mark_chat_thread_read", undefined],
        ["delete_chat_thread", undefined],
        ["update_chat_thread", { title: "Changed" }],
        ["send_chat_message", { text: "Blocked" }],
      ] as const) {
        const response = await toolCall(name, { params: { tid: threadId }, ...(body ? { body } : {}) });
        expect(response.body, name).toContain("workspace_access_denied");
      }
    }
    expect((await toolCall("create_chat_thread", {
      workspaceId: viewerWorkspace.id, body: {},
    })).body).toContain("workspace_access_denied");
    const ordinaryThread = await app.inject({ url: `/chat/threads/${hidden.id}`, headers: { cookie: user.cookie } });
    expect(ordinaryThread.body).toContain("Hidden message");
    const invite = await prisma.invite.create({
      data: {
        workspaceId: foreign.id, invitedEmail: user.email, invitedRole: "viewer", invitedById: user.userId,
        expiresAt: new Date(Date.now() + 60_000), tokenHash: `local-invite-${foreign.id}`,
      },
    });
    expect((await toolCall("list_incoming_invitations")).body).not.toContain(foreign.id);
    expect((await toolCall("accept_incoming_invitation", { params: { id: invite.id } })).body).toContain("workspace_access_denied");
    const ordinaryInvites = await app.inject({ url: "/me/incoming-invites", headers: { cookie: user.cookie } });
    expect(ordinaryInvites.body).toContain(foreign.id);

    const nativeSave = await changeAccess({ mode: "all" }, 0, user.cookie, ios);
    expect(nativeSave.statusCode).toBe(200);
    expect(nativeSave.json()).toEqual({ version: 1, selection: { mode: "all" } });
    expect((await changeAccess({ mode: "paused" }, 0, user.cookie, android)).statusCode).toBe(409);
    const joinedAfterAll = await prisma.workspace.create({ data: { name: "Joined after All" } });
    await prisma.membership.create({ data: { workspaceId: joinedAfterAll.id, userId: user.userId, role: "viewer" } });
    expect((await toolCall("list_workspaces")).body).toContain(joinedAfterAll.id);
    expect((await toolCall("list_accounts", { params: { id: added.id } })).body).toContain("accounts");
    expect((await toolCall("get_chat_thread", { params: { tid: hidden.id } })).body).toContain("Hidden message");
    expect((await toolCall("get_chat_thread", { params: { tid: global.id } })).body).toContain("workspace_access_denied");
    await prisma.membership.delete({ where: { userId_workspaceId: { userId: user.userId, workspaceId: added.id } } });
    expect((await toolCall("list_accounts", { params: { id: added.id } })).body).toContain("workspace_access_denied");

    const concurrent = await Promise.all([
      changeAccess({ mode: "paused" }, 1),
      changeAccess({ mode: "selected", workspaceIds: [workspaceId] }, 1, user.cookie, android),
    ]);
    expect(concurrent.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    const latest = await prisma.mcpWorkspaceAccess.findUniqueOrThrow({ where: { userId_clientId: { userId: user.userId, clientId } } });
    expect(latest.version).toBe(2);
    if (latest.mode !== "paused") expect((await changeAccess({ mode: "paused" }, 2)).statusCode).toBe(200);
    expect((await toolCall("get_profile")).body).toContain("workspace_access_denied");
    const refreshToken = tokenResponse.json().refresh_token as string;
    expect(refreshToken).toBeTruthy();
    const refreshed = await app.inject({
      method: "POST", url: "/api/auth/oauth2/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({
        grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken,
        resource: "http://localhost:4000/mcp",
      }).toString(),
    });
    expect(refreshed.statusCode).toBe(200);
    expect((await mcp("tools/call", { name: "list_workspaces", arguments: {} }, refreshed.json().access_token)).body)
      .toContain("workspace_access_denied");
    await prisma.mcpWorkspaceAccess.delete({ where: { userId_clientId: { userId: user.userId, clientId } } });
    expect((await toolCall("list_workspaces")).body).toContain("workspace_access_denied");

    await prisma.session.deleteMany({ where: { userId: user.userId } });
    const revoked = await mcp("tools/list");
    expect(revoked.statusCode).toBe(401);
  });
});
