import Fastify, { type FastifyInstance, type RouteHandler } from "fastify";
import helmet from "@fastify/helmet";
import sensible from "@fastify/sensible";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import formbody from "@fastify/formbody";
import { RATE_LIMITS } from "@fina/shared";
import { parseAdminTokenPublicKeys, type Env } from "./env.js";
import { registerSessionDecorator, ipKey } from "./auth/session-decorator.js";
import { withRateLimit } from "./auth/rate-limit.js";
import { createAdminTokenVerifier, type AdminTokenVerifier } from "./auth/admin-token.js";
import { HttpError } from "./auth/context.js";
import { healthRoutes } from "./routes/health.js";
import { meRoutes } from "./routes/me.js";
import { distributionRoutes } from "./routes/distribution.js";
import { adminRoutes } from "./routes/admin.js";
import { devicesRoutes } from "./routes/devices.js";
import { workspacesRoutes } from "./routes/workspaces.js";
import { inviteRoutes } from "./routes/invites.js";
import { plaidWebhookRoutes } from "./routes/plaid-webhook.js";
import { plaidRoutes } from "./routes/plaid.js";
import { plaidItemsRoutes } from "./routes/plaid-items.js";
import { accountsRoutes } from "./routes/accounts.js";
import { transactionsRoutes } from "./routes/transactions.js";
import { recurringRoutes } from "./routes/recurring.js";
import { schedulesRoutes } from "./routes/schedules.js";
import { categoriesRoutes } from "./routes/categories.js";
import { goalsRoutes } from "./routes/goals.js";
import { budgetPlansRoutes } from "./routes/budget-plans.js";
import { analysisRoutes } from "./routes/analysis.js";
import { intentsRoutes } from "./routes/intents.js";
import { chatRoutes } from "./routes/chat.js";
import { billingRoutes } from "./routes/billing.js";
import { billingIapRoutes } from "./routes/billing-iap.js";
import { billingWebhookRoutes } from "./routes/billing-webhook.js";
import { billingIapWebhookRoutes } from "./routes/billing-iap-webhook.js";
import { supportRoutes } from "./routes/support.js";
import { mcpRoutes } from "./mcp/routes.js";
import { mcpConsentRoutes, prepareConsent } from "./mcp/consent.js";
import { mcpApiKeyRoutes, mcpKeyFromAuthorization } from "./mcp/api-keys.js";
import { createAuth, parseDevOrigins, type FinaAuth } from "./auth.js";

export type AppCtx = {
  env: Env;
  auth: FinaAuth;
  verifyAdminToken: AdminTokenVerifier;
  /** Test-injection seam — populated only when `buildApp` is called
   *  with `opts.iap`. Kept `unknown`-typed to avoid a cross-cycle import
   *  from the IAP modules; route handlers narrow it at use site. */
  iap?: unknown;
  /** Test injection seam for Apple-signed install classification. */
  distribution?: unknown;
};

/**
 * Bridge Fastify request → Web Fetch handler that Better Auth expects.
 * Extracted as a factory so multiple route registrations (sign-in/*,
 * sign-up/*, catch-all) can share the same handler. The set-cookie
 * forwarding workaround below is load-bearing: forEach combines multiple
 * set-cookie values into a comma-joined string which browsers misparse;
 * getSetCookie() returns the per-spec string[] which Fastify emits as
 * one Set-Cookie header per entry.
 */
function makeBetterAuthHandler(app: FastifyInstance, auth: FinaAuth, env: Env): RouteHandler {
  return async (req, reply) => {
    const url = new URL(req.url, env.BETTER_AUTH_URL);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(", "));
    }
    const body =
      req.method === "GET" || req.method === "HEAD"
        ? undefined
        : req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")
          ? new URLSearchParams(req.body as Record<string, string>).toString()
          : typeof req.body === "string"
          ? req.body
          : JSON.stringify(req.body ?? {});
    const init: RequestInit =
      body === undefined ? { method: req.method, headers } : { method: req.method, headers, body };
    let response: Response;
    try {
      const completeConsent = req.method === "POST" && url.pathname.replace(/\/+$/, "") === "/api/auth/oauth2/consent"
        ? await prepareConsent(app, req)
        : undefined;
      response = await auth.handler(new Request(url, init));
      await completeConsent?.(response);
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    }

    reply.code(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") return;
      reply.header(key, value);
    });
    const setCookies = response.headers.getSetCookie();
    if (setCookies.length > 0) reply.header("set-cookie", setCookies);
    const buf = Buffer.from(await response.arrayBuffer());
    return reply.send(buf);
  };
}

declare module "fastify" {
  interface FastifyInstance {
    fina: AppCtx;
  }
}

export type BuildAppOpts = {
  adminTokenVerifier?: AdminTokenVerifier;
  /** Test seam — when present, the IAP route + webhook handlers
   *  consume these mocks via `app.fina.iap` instead of constructing
   *  real Apple/Google clients from env. Untyped here to avoid a
   *  cross-cycle import; the IAP routes do the precise narrowing. */
  iap?: { appleClient: unknown; googleClient: unknown; oidcClient: unknown };
  distribution?: { appleAppTransactionVerifier: unknown };
};

export async function buildApp(env: Env, opts: BuildAppOpts = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: "info",
            redact: {
              paths: [
                "env.APPLE_ASC_PRIVATE_KEY",
                "env.GOOGLE_SERVICE_ACCOUNT_JSON",
                "*.APPLE_ASC_PRIVATE_KEY",
                "*.GOOGLE_SERVICE_ACCOUNT_JSON",
                "*.private_key",
                "*.purchaseToken",
                "*.linkedPurchaseToken",
                "*.signedTransactionInfo",
                "*.signedRenewalInfo",
                "*.signedPayload",
                "*.appAccountToken",
                "*.receipt",
                "*.jwsRepresentation",
                "*.signedAppTransaction",
                "*.body.signedAppTransaction",
                "*.body.appAccountToken",
                "*.body.obf",
                "req.headers.authorization",
              ],
              censor: "[REDACTED]",
            },
          },
    trustProxy: env.TRUST_PROXY,
  });
  const auth = createAuth(env);
  const verifyAdminToken =
    opts.adminTokenVerifier ??
    (env.ADMIN_TOKEN_PUBLIC_KEYS && env.ADMIN_TOKEN_ISSUER && env.ADMIN_EMAIL
      ? createAdminTokenVerifier({
          issuer: env.ADMIN_TOKEN_ISSUER,
          audience: "fina-admin-api",
          adminEmail: env.ADMIN_EMAIL,
          publicKeys: parseAdminTokenPublicKeys(env.ADMIN_TOKEN_PUBLIC_KEYS),
        })
      : async () => {
          throw new HttpError(401, "unauthenticated");
        });
  app.decorate("fina", { env, auth, verifyAdminToken });
  if (opts.iap) {
    app.fina.iap = opts.iap;
  }
  if (opts.distribution) {
    app.fina.distribution = opts.distribution;
  }

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: { "default-src": ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
    frameguard: { action: "deny" },
  });
  await app.register(sensible);
  await app.register(formbody);

  app.addHook("onRequest", async (req, reply) => {
    if (mcpKeyFromAuthorization(req.headers.authorization) !== undefined &&
        req.url.split("?", 1)[0] !== "/mcp") {
      return reply.code(401).send({ error: "unauthenticated" });
    }
  });

  // ORDER MATTERS: session-decorator MUST register before rate-limit so
  // req.userId is populated when the plugin's keyGenerator runs.
  registerSessionDecorator(app);

  const isTest = env.NODE_ENV === "test";
  const rateLimitEnabled = !isTest || env.RATE_LIMIT_TEST === "1";
  if (rateLimitEnabled) {
    await app.register(rateLimit, {
      global: true,
      max: RATE_LIMITS.globalDefault.max,
      timeWindow: RATE_LIMITS.globalDefault.windowMs,
      keyGenerator: ipKey,
      errorResponseBuilder: (_req, ctx) => ({
        statusCode: 429,
        error: "rate_limit_exceeded",
        message: `Rate limit exceeded. Retry in ${Math.ceil(ctx.ttl / 1000)}s.`,
      }),
    });
  }

  await app.register(cors, {
    // Production: only the deployed web app (env.WEB_APP_URL) may call /api.
    // Same-site sub-domains (withfina.com ↔ api.withfina.com) share eTLD+1, so
    // Better Auth's SameSite=Lax session cookie works as long as both
    // CORS *and* trustedOrigins (auth.ts) explicitly list WEB_APP_URL.
    origin:
      env.NODE_ENV === "production"
        ? [env.WEB_APP_URL]
        : ["http://localhost:3000", "http://localhost:3100", ...parseDevOrigins(env.DEV_ORIGINS)],
    credentials: true,
    // Be explicit about methods + headers so preflight (OPTIONS) for PATCH/DELETE
    // with our custom `X-Workspace-Id` header succeeds without surprises.
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["content-type", "x-workspace-id", "cookie"],
  });

  const betterAuthHandler = makeBetterAuthHandler(app, auth, env);

  // Fastify's router (find-my-way) picks the most-specific matching pattern
  // automatically — registration order does NOT matter for correctness. We
  // still write specific-first for readability so a future reader sees the
  // exception cases before the catch-all. sign-in/up get the strict 5/min/IP
  // bucket (credential-stuffing protection); the catch-all keeps the lenient
  // 30/min/IP bucket to accommodate get-session polling.
  app.all("/api/auth/sign-in/*", { config: withRateLimit("authStrict") }, betterAuthHandler);
  app.all("/api/auth/sign-up/*", { config: withRateLimit("authStrict") }, betterAuthHandler);
  app.post("/api/auth/oauth2/register", { config: withRateLimit("authStrict"), bodyLimit: 8192 }, betterAuthHandler);
  app.all("/api/auth/*", { config: withRateLimit("auth") }, betterAuthHandler);
  app.all("/.well-known/*", { config: withRateLimit("auth") }, betterAuthHandler);

  await app.register(healthRoutes);
  await app.register(meRoutes);
  await app.register(distributionRoutes);
  await app.register(adminRoutes);
  await app.register(devicesRoutes);
  await app.register(workspacesRoutes);
  await app.register(inviteRoutes);
  await app.register(plaidWebhookRoutes);
  await app.register(plaidRoutes);
  await app.register(plaidItemsRoutes);
  await app.register(accountsRoutes);
  await app.register(transactionsRoutes);
  await app.register(categoriesRoutes);
  await app.register(goalsRoutes);
  await app.register(budgetPlansRoutes);
  await app.register(analysisRoutes);
  await app.register(recurringRoutes);
  await app.register(schedulesRoutes);
  await app.register(intentsRoutes);
  await app.register(chatRoutes);
  await app.register(billingRoutes);
  await app.register(supportRoutes);
  await app.register(mcpRoutes);
  await app.register(mcpConsentRoutes);
  await app.register(mcpApiKeyRoutes);
  await app.register(billingIapRoutes);
  await app.register(billingWebhookRoutes);
  await app.register(billingIapWebhookRoutes);

  return app;
}
