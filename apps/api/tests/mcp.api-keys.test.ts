import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { CLIENT_PLATFORM_HEADER, type McpApiKeyCreatedDTO } from "@fina/shared";
import { buildApp } from "../src/server.js";
import { prisma } from "../src/db.js";
import { testEnv } from "./helpers/test-env.js";
import { signUpAndGetCookie, getOwnerWorkspaceId } from "./helpers/auth.js";

const env = testEnv({ BETTER_AUTH_URL: "http://localhost:4000" });
const path = "/mcp/api-keys";
let app: FastifyInstance;

beforeAll(async () => { app = await buildApp(env); });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

function tool(secret: string, name: string, args: unknown = {}) {
  return app.inject({
    method: "POST", url: "/mcp",
    headers: { authorization: `Bearer ${secret}`, accept: "application/json, text/event-stream" },
    payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
}

describe("MCP API keys", () => {
  it("shares workspace and tool policy while honoring key permissions, membership, pause and revocation", async () => {
    const user = await signUpAndGetCookie(app, { email: `mcp-key-${Date.now()}@example.test` });
    const otherUser = await signUpAndGetCookie(app, { email: `mcp-key-other-${Date.now()}@example.test` });
    const workspaceId = await getOwnerWorkspaceId(user.userId);
    const foreignId = await getOwnerWorkspaceId(otherUser.userId);
    const addWorkspace = async (name: string) => {
      const workspace = await prisma.workspace.create({ data: { name } });
      await prisma.membership.create({ data: { userId: user.userId, workspaceId: workspace.id, role: "viewer" } });
      return workspace.id;
    };
    const viewerId = await addWorkspace("Selected viewer");
    const excludedId = await addWorkspace("Excluded workspace");
    const selection = { mode: "selected", workspaceIds: [workspaceId, viewerId] };
    const createBody = { name: "Agent key", permission: "read", selection };
    const browser = { origin: env.WEB_APP_URL, cookie: user.cookie };
    const native = { [CLIENT_PLATFORM_HEADER]: "android", cookie: user.cookie };
    const create = (payload: object, headers: Record<string, string> = browser) => app.inject({ method: "POST", url: path, headers, payload: { requestId: randomUUID(), ...payload } });

    expect((await create(createBody, { origin: env.WEB_APP_URL })).statusCode).toBe(401);
    expect((await create(createBody, { ...native, origin: "https://elsewhere.test" })).statusCode).toBe(403);
    expect((await create({ ...createBody, selection: { mode: "selected", workspaceIds: [foreignId] } })).statusCode).toBe(400);
    const created = await create(createBody, native);
    expect(created.statusCode, created.statusCode === 201 ? undefined : created.body).toBe(201);
    expect(created.headers["cache-control"]).toBe("no-store");
    const { key, secret } = created.json<McpApiKeyCreatedDTO>();
    expect(secret).toMatch(/^fina_mcp_[A-Za-z0-9_-]{43}$/);
    expect(key).toMatchObject({ selection, permission: "read", paused: false, version: 0 });
    const days = (new Date(key.expiresAt!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThanOrEqual(30);
    const stored = await prisma.mcpApiKey.findUniqueOrThrow({ where: { id: key.id } });
    expect(stored.digest).toBe(createHash("sha256").update(secret).digest("hex"));
    expect(JSON.stringify(stored)).not.toContain(secret);
    const listing = await app.inject({ url: path, headers: browser });
    expect(listing.json()).toEqual([key]);
    expect(listing.body).not.toContain(secret);
    expect(listing.body).not.toContain(stored.digest);
    expect((await app.inject({ url: path, headers: { cookie: otherUser.cookie } })).json()).toEqual([]);

    const keyHeader = { authorization: `Bearer ${secret}`, origin: env.WEB_APP_URL };
    for (const [method, url] of [
      ["GET", "/me"], ["GET", "/me/profile"], ["GET", path], ["GET", "/mcp/connections"],
      ["GET", "/internal/admin"], ["GET", "/api/auth/get-session"],
    ] as const) {
      expect((await app.inject({ method, url, headers: keyHeader })).statusCode).toBe(401);
    }
    const update = (payload: object, headers = browser) => app.inject({
      method: "PATCH", url: `${path}/${key.id}`, headers, payload,
    });
    expect((await update({ paused: true, version: 0 }, { ...keyHeader, cookie: user.cookie })).statusCode).toBe(401);
    expect((await update({ paused: true, version: 0 }, { ...browser, cookie: otherUser.cookie })).statusCode).toBe(404);

    const workspaceList = await tool(secret, "list_workspaces");
    expect(workspaceList.body).toContain(workspaceId);
    expect(workspaceList.body).toContain(viewerId);
    expect(workspaceList.body).not.toContain(excludedId);
    const profile = await tool(secret, "get_profile");
    expect(profile.body).toContain(user.userId);
    expect(profile.body).not.toMatch(/billingRecovery|iapIntegrity|subscription/);
    const createAccount = (id: string) => tool(secret, "create_account", { params: { id }, body: { name: "Key test account" } });
    expect((await createAccount(workspaceId)).body).toContain("insufficient_scope");
    expect((await update({ ...createBody, permission: "read_write", version: 0 })).statusCode).toBe(200);
    expect((await createAccount(workspaceId)).body).toContain("Key test account");
    expect((await createAccount(viewerId)).body).toContain("insufficient_role");
    expect((await createAccount(excludedId)).body).toContain("workspace_access_denied");

    const thread = await prisma.chatThread.create({
      data: { userId: user.userId, workspaceId: excludedId, title: "Excluded history", lastMessageAt: new Date() },
    });
    const intent = await prisma.actionIntent.create({
      data: { userId: user.userId, workspaceId, kind: "tool_call", payload: { tool: "createCategory", args: { name: "Scoped" } },
        expiresAt: new Date(Date.now() + 60_000) },
    });
    const invitation = await prisma.invite.create({
      data: { workspaceId: foreignId, invitedEmail: user.email, invitedRole: "viewer", invitedById: otherUser.userId,
        tokenHash: `key-invite-${key.id}`, expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await tool(secret, "list_chat_threads")).body).not.toContain(thread.id);
    expect((await tool(secret, "get_chat_thread", { params: { tid: thread.id } })).body).toContain("workspace_access_denied");
    expect((await tool(secret, "consume_action_intent", {
      params: { id: workspaceId, intentId: intent.id }, body: { threadId: thread.id },
    })).body).toContain("workspace_access_denied");
    expect((await tool(secret, "list_incoming_invitations")).body).not.toContain(invitation.id);
    expect((await tool(secret, "accept_incoming_invitation", { params: { id: invitation.id } })).body).toContain("workspace_access_denied");

    await prisma.membership.delete({ where: { userId_workspaceId: { userId: user.userId, workspaceId: viewerId } } });
    expect((await tool(secret, "list_accounts", { params: { id: viewerId } })).body).toContain("workspace_access_denied");
    const futureId = await addWorkspace("Joined after key creation");
    expect((await tool(secret, "list_workspaces")).body).not.toContain(futureId);
    const alwaysOn = await create({ name: "Always on", permission: "read", expiration: "never", selection: { mode: "all" } });
    expect(alwaysOn.statusCode).toBe(201);
    const all = alwaysOn.json<McpApiKeyCreatedDTO>();
    expect(all.key.expiresAt).toBeNull();
    const joinedAfterAll = await addWorkspace("Joined while always-on key exists");
    expect((await tool(all.secret, "list_workspaces")).body).toContain(joinedAfterAll);

    const [paused, stale] = await Promise.all([
      update({ paused: true, version: 1 }),
      update({ paused: true, version: 1 }),
    ]);
    expect([paused.statusCode, stale.statusCode].sort()).toEqual([200, 409]);
    const rejected = await tool(secret, "list_workspaces");
    expect(rejected.statusCode).toBe(401);
    expect(rejected.headers["www-authenticate"]).toBe('Bearer error="invalid_token"');
    expect((await update({ paused: false, version: 2 })).statusCode).toBe(200);
    expect((await tool(secret, "list_workspaces")).statusCode).toBe(200);
    const revoke = (headers = browser) => app.inject({ method: "DELETE", url: `${path}/${key.id}`, headers });
    expect((await revoke({ ...browser, cookie: otherUser.cookie })).statusCode).toBe(204);
    expect((await tool(secret, "list_workspaces")).statusCode).toBe(200);
    expect((await revoke()).statusCode).toBe(204);
    expect((await tool(secret, "list_workspaces")).statusCode).toBe(401);

    await prisma.mcpApiKey.update({ where: { id: all.key.id }, data: { expiresAt: new Date(0) } });
    expect((await tool(all.secret, "list_workspaces")).statusCode).toBe(401);
    expect((await tool("fina_mcp_invalid", "list_workspaces")).headers["www-authenticate"]).toBe('Bearer error="invalid_token"');
  });

  it("reconciles a lost create response and keeps the attempt settled after revocation", async () => {
    const owner = await signUpAndGetCookie(app, { email: `key-retry-${Date.now()}@example.test` });
    const another = await signUpAndGetCookie(app, { email: `key-retry-other-${Date.now()}@example.test` });
    const requestId = randomUUID();
    const headers = { origin: env.WEB_APP_URL, cookie: owner.cookie };
    const payload = { requestId, name: "Retry test", permission: "read", selection: { mode: "all" } };
    const post = (cookie = owner.cookie) => app.inject({ method: "POST", url: path, payload, headers: { ...headers, cookie } });
    const unrelated = await app.inject({ method: "POST", url: path, headers, payload: { ...payload, requestId: randomUUID() } });
    expect(unrelated.statusCode).toBe(201);
    const [first, second] = (await Promise.all([post(), post()])).sort((a, b) => b.statusCode - a.statusCode);
    expect(first!.statusCode).toBe(201);
    expect(second!.statusCode).toBe(200);
    const created = first!.json<McpApiKeyCreatedDTO>();
    expect(second!.json()).toEqual({ key: created.key });
    expect((await post()).json()).toEqual({ key: created.key });
    const list = await app.inject({ url: path, headers });
    expect(list.json()).toHaveLength(2);
    expect(list.json().find(({ creationRequestId }: { creationRequestId: string }) => creationRequestId === requestId)).toEqual(created.key);
    expect(list.body).not.toContain(created.secret);
    expect(await prisma.mcpApiKey.count({ where: { userId: owner.userId } })).toBe(2);
    expect((await post(another.cookie)).statusCode).toBe(201);

    expect((await app.inject({ method: "DELETE", url: `${path}/${created.key.id}`, headers })).statusCode).toBe(204);
    expect((await post()).json()).toEqual({ key: null });
    expect(await prisma.mcpApiKey.count({ where: { userId: owner.userId } })).toBe(1);
  });

  it("preserves temporarily unavailable selections during metadata edits and replaces them on explicit scope edits", async () => {
    const owner = await signUpAndGetCookie(app, { email: `key-retain-${Date.now()}@example.test` });
    const home = await getOwnerWorkspaceId(owner.userId);
    const workspace = await prisma.workspace.create({ data: { name: "Temporary membership" } });
    const membership = { userId: owner.userId, workspaceId: workspace.id };
    const join = () => prisma.membership.create({ data: { ...membership, role: "viewer" } });
    const leave = () => prisma.membership.delete({ where: { userId_workspaceId: membership } });
    await join();
    const headers = { origin: env.WEB_APP_URL, cookie: owner.cookie };
    const selection = { mode: "selected", workspaceIds: [home, workspace.id] };
    const response = await app.inject({
      method: "POST", url: path, headers,
      payload: { requestId: randomUUID(), name: "Keep selection", permission: "read", selection },
    });
    expect(response.statusCode).toBe(201);
    const { key, secret } = response.json<McpApiKeyCreatedDTO>();
    const patch = (payload: object) => app.inject({ method: "PATCH", url: `${path}/${key.id}`, headers, payload });
    await leave();
    expect((await tool(secret, "list_accounts", { params: { id: workspace.id } })).body).toContain("workspace_access_denied");
    const renamed = await patch({ version: 0, name: "Renamed" });
    expect(renamed.json()).toMatchObject({ name: "Renamed", selection: { mode: "selected", workspaceIds: [home] }, unavailableWorkspaceCount: 1 });
    const changed = await patch({ version: 1, permission: "read_write" });
    expect(changed.statusCode).toBe(200);
    expect((await prisma.mcpApiKey.findUniqueOrThrow({ where: { id: key.id } })).workspaceIds).toEqual(selection.workspaceIds);
    await join();
    expect((await tool(secret, "list_workspaces")).body).toContain(workspace.id);
    await leave();
    expect((await patch({ version: 2, selection })).statusCode).toBe(400);
    expect((await patch({ version: 2, selection: { mode: "selected", workspaceIds: [home] } })).statusCode).toBe(200);
    await join();
    expect((await tool(secret, "list_workspaces")).body).not.toContain(workspace.id);
  });

  it("limits API keys by owning user across different keys and IPs", async () => {
    const limitedApp = await buildApp({ ...env, RATE_LIMIT_TEST: "1" });
    try {
      const principal = await signUpAndGetCookie(limitedApp, { email: `key-limit-${Date.now()}@example.test` });
      const independent = await signUpAndGetCookie(limitedApp, { email: `key-other-limit-${Date.now()}@example.test` });
      const createKey = async (cookie: string) => {
        const response = await limitedApp.inject({
          method: "POST", url: path, headers: { origin: env.WEB_APP_URL, cookie },
          payload: { requestId: randomUUID(), name: "Rate limit key", permission: "read", selection: { mode: "all" } },
        });
        expect(response.statusCode).toBe(201);
        return response.json<McpApiKeyCreatedDTO>().secret;
      };
      const key = await createKey(principal.cookie);
      const otherKey = await createKey(principal.cookie);
      const independentKey = await createKey(independent.cookie);
      const call = (secret: string, remoteAddress: string) => limitedApp.inject({
        method: "POST", url: "/mcp", remoteAddress,
        headers: { authorization: `Bearer ${secret}`, accept: "application/json, text/event-stream" },
        payload: { jsonrpc: "2.0", method: "notifications/initialized" },
      });
      for (let i = 0; i < 120; i++) {
        expect((await call(key, "127.0.0.1")).statusCode).toBe(202);
      }
      const limited = await call(otherKey, "127.0.0.2");
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
      expect((await call(independentKey, "127.0.0.2")).statusCode).toBe(202);
    } finally {
      await limitedApp.close();
    }
  });
});
