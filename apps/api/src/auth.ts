import { betterAuth, APIError } from "better-auth";
import { createAuthMiddleware, getOAuthState } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { magicLink, emailOTP, jwt } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { getOAuthProviderState, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { expo } from "@better-auth/expo";
import { prisma } from "./db.js";
import type { Env } from "./env.js";
import { sendEmail } from "./email/send.js";
import { sendWelcomeEmail } from "./email/welcome.js";
import { logError } from "./logger.js";
import { startTrialAndBootstrapWorkspace } from "./workspaces/bootstrap.js";
import { constrainMuseRegistration, MCP_OAUTH_GRANTS, MCP_OAUTH_SCOPES } from "./mcp/muse-registration.js";

export type FinaAuth = ReturnType<typeof createAuth>;

export function parseDevOrigins(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

async function deliverWelcomeEmail(
  env: Env,
  user: { id: string; email: string; name?: string | null },
): Promise<void> {
  try {
    await sendWelcomeEmail({
      apiKey: env.RESEND_API_KEY,
      from: env.EMAIL_FROM,
      email: user.email,
      ...(user.name !== undefined ? { name: user.name } : {}),
    });
  } catch (err) {
    // A temporary email-provider failure must never leave a verified user
    // unable to finish signup. The error remains visible to operations.
    logError({ err, userId: user.id }, "welcome email send failed");
  }
}

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function createAuth(env: Env) {
  const socialProviders: Record<
    string,
    { clientId: string | string[]; clientSecret: string; appBundleIdentifier?: string }
  > = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    const googleClientIds: [string, ...string[]] = [
      env.GOOGLE_CLIENT_ID,
      ...parseCsv(env.GOOGLE_NATIVE_CLIENT_IDS),
    ];
    socialProviders.google = {
      clientId: googleClientIds.length === 1 ? googleClientIds[0] : googleClientIds,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    };
  }
  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
    socialProviders.apple = {
      clientId: env.APPLE_CLIENT_ID, // Services ID (web flow audience)
      clientSecret: env.APPLE_CLIENT_SECRET, // .p8-derived JWT, ≤6mo (operator regenerates)
      appBundleIdentifier: "com.withfina.app", // native iOS idToken audience
    };
  }

  const devOrigins = parseDevOrigins(env.DEV_ORIGINS);

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    disabledPaths: ["/token"],
    // Production: the deployed web origin + mobile native scheme.
    // expo() plugin below also injects "fina://" automatically, but listing
    // it here is defensive — if the plugin chain ever changes, Better Auth
    // still rejects unsigned origins instead of silently accepting them.
    trustedOrigins:
      env.NODE_ENV === "production"
        ? [env.WEB_APP_URL, "fina://"]
        : ["http://localhost:3000", "http://localhost:3100", "fina://", ...devOrigins],
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    // Fina uses Better Auth's opaque session cookie for first-party API
    // authentication; there is no app-level access/refresh-token pair.
    // Keep mobile sessions for 90 days and slide the expiry daily while the
    // user is active. The previous implicit Better Auth default was 7 days,
    // which made an otherwise healthy SecureStore cookie look like a random
    // logout after a week away from the app.
    session: {
      expiresIn: 60 * 60 * 24 * 90,
      updateAge: 60 * 60 * 24,
    },
    emailVerification: {
      // After /email-otp/verify-email succeeds, mint a session and set the
      // cookie in the same response so the client doesn't have to re-sign-in
      // with the password they just typed. Default Better Auth would leave the
      // user verified-but-signed-out, and our /home would 401.
      autoSignInAfterVerification: true,
      // Password signups start unverified, so welcome them only after the OTP
      // succeeds instead of landing the welcome message beside the OTP email.
      afterEmailVerification: async (user) => {
        await deliverWelcomeEmail(env, user);
      },
    },
    emailAndPassword: {
      enabled: true,
      // Anti-enumeration off so duplicate sign-ups get an explicit
      // USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL error (Better Auth otherwise
      // returns a synthetic "success" when requireEmailVerification is on,
      // which made our UX show "Check your email" for already-registered
      // emails). Sign-in for unverified users is blocked manually below via
      // hooks.before.
      requireEmailVerification: false,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail(env.RESEND_API_KEY, env.EMAIL_FROM, {
          to: user.email,
          subject: "Reset your Fina password",
          text: `Hi,\n\nWe got a request to reset your Fina password. Tap the link below to pick a new one:\n\n${url}\n\nThis link expires in 1 hour. If you didn't ask for this, you can safely ignore this email.`,
        });
      },
    },
    socialProviders,
    // Link a social sign-in to a pre-existing user by email. Default semantics
    // (NOT trustedProviders, which would skip the provider email-verified check
    // and risk takeover): link only when BOTH the provider email_verified AND
    // the local account are verified.
    account: { accountLinking: { enabled: true } },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: `${env.WEB_APP_URL}/sign-in`,
        consentPage: `${env.WEB_APP_URL}/mcp/consent`,
        resource: new URL("/mcp", env.BETTER_AUTH_URL).toString(),
        resources: [{
          identifier: new URL("/mcp", env.BETTER_AUTH_URL).toString(),
          allowedScopes: ["mcp:read", "mcp:write"],
        }],
        scopes: MCP_OAUTH_SCOPES,
        grantTypes: [...MCP_OAUTH_GRANTS],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationRequirePKCE: true,
        refreshTokenReuseInterval: 0,
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
      // Expo plugin enables mobile native scheme (e.g. `fina://`) as a
      // trusted origin and stops Better Auth from rejecting requests with
      // "missing or null origin" — React Native fetch doesn't send Origin
      // headers the same way browsers do. Must be paired with the same
      // expoClient() plugin on the mobile client (already configured).
      expo(),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          await sendEmail(env.RESEND_API_KEY, env.EMAIL_FROM, {
            to: email,
            subject: "Your Fina sign-in link",
            text: `Click to sign in: ${url}\n\nThis link expires in 10 minutes.`,
          });
        },
      }),
      emailOTP({
        sendVerificationOnSignUp: true,
        expiresIn: 600, // 10 minutes — matches the verify screen copy
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== "email-verification") return;
          await sendEmail(env.RESEND_API_KEY, env.EMAIL_FROM, {
            to: email,
            subject: "Your Fina verification code",
            text: `Your Fina verification code:\n\n${otp}\n\nIt expires in 10 minutes. If you didn't ask for this, you can safely ignore this email.`,
          });
        },
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          before: async (_user, ctx) => {
            // Social redirects retain the provider-verified request in
            // serverContext. Native ID-token and OTP sign-in can create a user
            // before there is a redirect, so check their current request too.
            const oauthQuery = (ctx?.body as { oauth_query?: unknown } | undefined)?.oauth_query;
            if (typeof oauthQuery === "string") {
              if (!await verifyOAuthQueryParams(oauthQuery, ctx!.context.secret)) {
                throw new APIError("BAD_REQUEST", { code: "INVALID_OAUTH_QUERY" });
              }
              throw new APIError("FORBIDDEN", {
                code: "MCP_EXISTING_ACCOUNT_REQUIRED",
                message: "Create a Fina account before connecting an MCP client.",
              });
            }
            // The provider also records a verified query in request state,
            // which covers endpoint schemas that discard oauth_query before
            // the database hook sees ctx.body.
            const providerState = await getOAuthProviderState();
            const state = providerState?.query ? null : await getOAuthState();
            if (typeof providerState?.query === "string" ||
              typeof state?.serverContext?.query === "string") {
              throw new APIError("FORBIDDEN", {
                code: "MCP_EXISTING_ACCOUNT_REQUIRED",
                message: "Create a Fina account before connecting an MCP client.",
              });
            }
          },
          after: async (user) => {
            await startTrialAndBootstrapWorkspace({ userId: user.id });
            // Google, Apple, and magic-link users are already verified when
            // Better Auth creates them and never enter afterEmailVerification.
            if (user.emailVerified) await deliverWelcomeEmail(env, user);
          },
        },
      },
    },
    hooks: {
      // Replaces emailAndPassword.requireEmailVerification (which we turned
      // off so duplicate signups throw an explicit error instead of returning
      // a synthetic success). Manually reject sign-in for unverified users.
      // signUp itself doesn't autoSignIn for unverified accounts because the
      // email-otp plugin owns the verify-then-session handoff.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/oauth2/register") {
          constrainMuseRegistration(ctx.body, ctx.headers);
          return;
        }
        // The only configured OAuth resource is MCP. The provider accepts an
        // omitted resource and infers MCP, so any verified oauth_query is an
        // MCP connection request. Ordinary signup has no OAuth query.
        const oauthQuery = (ctx.body as { oauth_query?: unknown } | undefined)?.oauth_query;
        const accountCreationPath = ctx.path === "/sign-up/email" ||
          ctx.path === "/sign-in/magic-link" ||
          ctx.path === "/email-otp/send-verification-otp";
        if (typeof oauthQuery === "string" &&
          (accountCreationPath || ctx.path === "/sign-in/social")) {
          if (!await verifyOAuthQueryParams(oauthQuery, ctx.context.secret)) {
            throw new APIError("BAD_REQUEST", { code: "INVALID_OAUTH_QUERY" });
          }
          if (accountCreationPath ||
            (ctx.path === "/sign-in/social" &&
              (ctx.body as { requestSignUp?: unknown }).requestSignUp === true)) {
            throw new APIError("FORBIDDEN", {
              code: "MCP_EXISTING_ACCOUNT_REQUIRED",
              message: "Create a Fina account before connecting an MCP client.",
            });
          }
        }
        if (ctx.path !== "/sign-in/email") return;
        const email = (ctx.body as { email?: unknown })?.email;
        if (typeof email !== "string") return;
        const found = await ctx.context.internalAdapter.findUserByEmail(
          email.toLowerCase(),
        );
        if (found?.user && !found.user.emailVerified) {
          throw new APIError("FORBIDDEN", {
            code: "EMAIL_NOT_VERIFIED",
            message:
              "Email not verified. Check your inbox for the verification code.",
          });
        }
      }),
    },
  });
}
