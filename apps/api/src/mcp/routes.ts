import type { FastifyInstance } from "fastify";
import { WORKSPACE_HEADER } from "@fina/shared";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { prisma } from "../db.js";
import { withMcpPrincipal, type McpPrincipal } from "../auth/mcp-principal.js";
import { OPERATIONS, type Operation } from "./operations.js";
import { toolDescription, toolInputSchema } from "./catalog.js";
import { loadWorkspaceAccess } from "./workspace-access.js";
import { authenticateMcpKey, mcpKeyFromAuthorization } from "./api-keys.js";
import { userKey } from "../auth/session-decorator.js";

type Input = {
  params?: Record<string, string>;
  workspaceId?: string;
  query?: Record<string, string | number | boolean>;
  body?: unknown;
};

function pathFor(template: string, args: Input): string {
  return template.replace(/:([A-Za-z][A-Za-z0-9]*)/g, (_match, key: string) => {
    const value = args.params?.[key];
    if (!value || value.length > 200 || value === "." || value === "..") {
      throw new Error(`Missing or invalid path parameter: ${key}`);
    }
    return encodeURIComponent(value);
  });
}

function result(value: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], isError };
}

async function permitsTool(operation: Operation, args: Input, principal: McpPrincipal, all: boolean) {
  const [name, , path] = operation;
  if (path.startsWith("/workspaces/:id/")) {
    const workspaceId = args.params?.id ?? "";
    if (!principal.workspaceIds.includes(workspaceId)) return false;
    if (name !== "consume_action_intent") return true;
    const intent = await prisma.actionIntent.findFirst({
      where: { id: args.params?.intentId ?? "", workspaceId, userId: principal.userId },
      select: { id: true },
    });
    if (!intent) return false;
    // Confirming an intent can also post an assistant message to a thread.
    const threadId = (args.body as { threadId?: string } | undefined)?.threadId;
    return threadId === undefined || Boolean(await prisma.chatThread.findFirst({
      where: { id: threadId, workspaceId, userId: principal.userId, mcpScopeAmbiguous: false },
      select: { id: true },
    }));
  }
  switch (name) {
    case "get_profile":
    case "update_profile":
      return true;
    case "list_workspaces":
    case "list_chat_threads":
    case "list_incoming_invitations":
      return true; // Workspace-derived list data is filtered before selection and aggregation.
    case "create_workspace":
      return all;
    case "create_chat_thread": {
      const workspaceId = args.workspaceId ?? "";
      if (!principal.workspaceIds.includes(workspaceId)) return false;
      const existing = await prisma.chatThread.findUnique({
        where: { userId_workspaceId: { userId: principal.userId, workspaceId } },
        select: { mcpScopeAmbiguous: true },
      });
      return !existing?.mcpScopeAmbiguous;
    }
    case "get_chat_thread":
    case "update_chat_thread":
    case "mark_chat_thread_read":
    case "delete_chat_thread":
    case "send_chat_message":
      return Boolean(await prisma.chatThread.findFirst({
        where: {
          id: args.params?.tid ?? "",
          userId: principal.userId,
          workspaceId: { in: principal.workspaceIds },
          mcpScopeAmbiguous: false,
        },
        select: { id: true },
      }));
    case "accept_incoming_invitation":
      return Boolean(await prisma.invite.findFirst({
        where: { id: args.params?.id ?? "", invitedEmail: principal.email.trim().toLowerCase(), workspaceId: { in: principal.workspaceIds } },
        select: { id: true },
      }));
    default:
      return false;
  }
}

function makeServer(
  app: FastifyInstance,
  user: Pick<McpPrincipal, "userId" | "email">,
  loadAccess: () => ReturnType<typeof loadWorkspaceAccess>,
  remoteAddress: string,
  scopes: Set<string>,
) {
  const server = new McpServer({ name: "fina", version: "1.0.0" });
  for (const operation of OPERATIONS) {
    const [name, method, template] = operation;
    server.registerTool(name, {
      title: name.replace(/_/g, " "),
      description: toolDescription(name, method, template),
      inputSchema: toolInputSchema(name, template),
      annotations: { readOnlyHint: method === "GET", destructiveHint: method === "DELETE" },
    }, async (rawArgs) => {
      const args = rawArgs as Input;
      if (!scopes.has(method === "GET" ? "mcp:read" : "mcp:write")) return result({ error: "insufficient_scope" }, true);
      try {
        const path = pathFor(template, args);
        const access = await loadAccess();
        if (!access || access.mode === "paused") return result({ error: "workspace_access_denied" }, true);
        const memberships = await prisma.membership.findMany({
          where: {
            userId: user.userId,
            ...(access.mode === "selected" ? { workspaceId: { in: access.workspaceIds } } : {}),
          },
          select: { workspaceId: true },
        });
        const principal = { ...user, workspaceIds: memberships.map(({ workspaceId }) => workspaceId) };
        if (!(await permitsTool(operation, args, principal, access.mode === "all"))) {
          return result({ error: "workspace_access_denied" }, true);
        }
        const url = new URL(path, "http://localhost");
        for (const [key, value] of Object.entries(args.query ?? {})) url.searchParams.set(key, String(value));
        const response = await withMcpPrincipal(principal, (internalHeader) => app.inject({
          method,
          url: url.pathname + url.search,
          remoteAddress,
          headers: {
            ...internalHeader,
            ...(name === "create_chat_thread"
              ? { [WORKSPACE_HEADER]: args.workspaceId! }
              : args.params?.id && template.startsWith("/workspaces/:id/")
                ? { [WORKSPACE_HEADER]: args.params.id }
                : {}),
            ...(method !== "GET" ? { "content-type": "application/json" } : {}),
          },
          ...(method !== "GET" ? { payload: JSON.stringify(args.body ?? {}) } : {}),
        }));
        const payload = response.body ? JSON.parse(response.body) as unknown : null;
        return result({ status: response.statusCode, data: payload }, response.statusCode >= 400);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Missing or invalid path parameter:")) {
          return result({ error: error.message }, true);
        }
        app.log.error({ err: error, tool: name }, "MCP tool failed");
        return result({ error: "tool_failed" }, true);
      }
    });
  }
  return server;
}

export async function mcpRoutes(app: FastifyInstance): Promise<void> {
  const resource = new URL("/mcp", app.fina.env.BETTER_AUTH_URL).toString();
  // All personal keys belonging to a user share this bucket, independently
  // of the outer IP limit. Internal dispatch retains the tool route's limits.
  const checkKeyLimit = app.createRateLimit?.({ max: 120, timeWindow: 60_000, keyGenerator: userKey });
  // Stateless MCP has no server-initiated event stream. The transport spec
  // requires 405 for an unsupported GET on the same endpoint.
  app.get("/mcp", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && origin !== app.fina.env.WEB_APP_URL) return reply.code(403).send({ error: "invalid_origin" });
    return reply.header("allow", "POST").code(405).send({ error: "method_not_allowed" });
  });
  app.post("/mcp", async (req, reply) => {
    // Native MCP clients omit Origin. Browser callers must come from the web app.
    const origin = req.headers.origin;
    if (origin && origin !== app.fina.env.WEB_APP_URL) return reply.code(403).send({ error: "invalid_origin" });
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(key, value);
    }
    const webRequest = new Request(resource, {
      method: "POST",
      headers,
      body: JSON.stringify(req.body ?? {}),
    });
    async function serve(
      request: Request,
      user: { id: string; email: string },
      scopes: Set<string>,
      loadAccess: () => ReturnType<typeof loadWorkspaceAccess>,
    ) {
      const handler = createMcpHandler(() => makeServer(app, { userId: user.id, email: user.email }, loadAccess, req.ip, scopes), {
        legacy: "stateless",
      });
      try {
        return await handler.fetch(request);
      } finally {
        await handler.close();
      }
    }

    const protectedHandler = requireMcpAuth(app.fina.auth, async (request, claims) => {
      if (typeof claims.sub !== "string") return new Response("Invalid user", { status: 401 });
      const clientId = claims.azp;
      if (typeof clientId !== "string" || !clientId || claims.client_id !== clientId) {
        return new Response("Invalid OAuth client", { status: 401 });
      }
      const user = await prisma.user.findUnique({ where: { id: claims.sub }, select: { id: true, email: true } });
      if (!user) return new Response("Invalid user", { status: 401 });
      if (typeof claims.sid === "string") {
        const session = await prisma.session.findFirst({
          where: { id: claims.sid, userId: user.id, expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        if (!session) return new Response("Expired user session", { status: 401 });
      }
      const scopes = new Set(typeof claims.scope === "string" ? claims.scope.split(" ") : []);
      return serve(request, user, scopes, () => loadWorkspaceAccess(user.id, clientId));
    }, { resource, challengeScopes: ["mcp:read", "mcp:write"] });

    let response: Response;
    const secret = mcpKeyFromAuthorization(req.headers.authorization);
    if (secret !== undefined) {
      const key = await authenticateMcpKey(secret);
      if (!key) {
        return reply.header("www-authenticate", 'Bearer error="invalid_token"').code(401).send({
          jsonrpc: "2.0", id: null, error: { code: -32000, message: "Invalid or inactive MCP API key" },
        });
      }
      req.userId = key.user.id;
      const limit = await checkKeyLimit?.(req);
      if (limit && !limit.isAllowed && limit.isExceeded) {
        return reply.header("retry-after", limit.ttlInSeconds).code(429).send({ error: "rate_limit_exceeded" });
      }
      const scopes = new Set(key.permission === "read_write" ? ["mcp:read", "mcp:write"] : ["mcp:read"]);
      response = await serve(webRequest, key.user, scopes, async () => ({
        mode: key.allWorkspaces ? "all" : "selected", workspaceIds: key.workspaceIds,
      }));
    } else {
      response = await protectedHandler(webRequest);
    }
    reply.code(response.status);
    response.headers.forEach((value, key) => reply.header(key, value));
    return reply.send(Buffer.from(await response.arrayBuffer()));
  });
}
