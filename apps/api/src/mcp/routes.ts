import type { FastifyInstance } from "fastify";
import { WORKSPACE_HEADER, type McpConsentInfoDTO } from "@fina/shared";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { prisma } from "../db.js";
import { requireSession } from "../auth/context.js";
import { withMcpPrincipal, type McpPrincipal } from "../auth/mcp-principal.js";
import { OPERATIONS } from "./operations.js";
import { toolDescription, toolInputSchema } from "./catalog.js";

type Input = {
  params?: Record<string, string>;
  workspaceId?: string;
  query?: Record<string, string | number | boolean>;
  body?: unknown;
};

function pathFor(template: string, args: Input): string {
  return template.replace(/:([A-Za-z][A-Za-z0-9]*)/g, (_match, key: string) => {
    const value = args.params?.[key];
    if (!value || value.length > 200) throw new Error(`Missing or invalid path parameter: ${key}`);
    return encodeURIComponent(value);
  });
}

function result(value: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], isError };
}

function makeServer(app: FastifyInstance, principal: McpPrincipal, remoteAddress: string, scopes: Set<string>) {
  const server = new McpServer({ name: "fina", version: "1.0.0" });
  for (const [name, method, template] of OPERATIONS) {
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
  // Stateless MCP has no server-initiated event stream. The transport spec
  // requires 405 for an unsupported GET on the same endpoint.
  app.get("/mcp", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && origin !== app.fina.env.WEB_APP_URL) return reply.code(403).send({ error: "invalid_origin" });
    return reply.header("allow", "POST").code(405).send({ error: "method_not_allowed" });
  });
  app.get("/mcp/consent-info", async (req, reply) => {
    try {
      await requireSession(req, app);
    } catch {
      return reply.code(401).send({ error: "unauthenticated" });
    }
    const params = new URL(req.url, app.fina.env.BETTER_AUTH_URL).searchParams;
    const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
    const query = new URLSearchParams([...params].filter(([key]) => signed.has(key))).toString();
    const { secret } = await app.fina.auth.$context;
    if (!(await verifyOAuthQueryParams(query, secret))) return reply.code(400).send({ error: "invalid_oauth_query" });
    const verified = new URLSearchParams(query);
    const clientId = verified.get("client_id");
    if (!clientId) return reply.code(400).send({ error: "invalid_oauth_query" });
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(key, value);
    try {
      const client = await app.fina.auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers });
      return reply.send({
        clientName: client.client_name ?? null,
        clientId,
        redirectUri: verified.get("redirect_uri"),
        scope: verified.get("scope"),
      } satisfies McpConsentInfoDTO);
    } catch {
      return reply.code(404).send({ error: "client_not_found" });
    }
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
    const protectedHandler = requireMcpAuth(app.fina.auth, async (request, claims) => {
      if (typeof claims.sub !== "string") return new Response("Invalid user", { status: 401 });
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
      const handler = createMcpHandler(() => makeServer(app, { userId: user.id, email: user.email }, req.ip, scopes), {
        legacy: "stateless",
      });
      try {
        return await handler.fetch(request);
      } finally {
        await handler.close();
      }
    }, { resource, challengeScopes: ["mcp:read", "mcp:write"] });
    const response = await protectedHandler(webRequest);
    reply.code(response.status);
    response.headers.forEach((value, key) => reply.header(key, value));
    return reply.send(Buffer.from(await response.arrayBuffer()));
  });
}
