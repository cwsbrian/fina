import { beforeEach, describe, expect, it, vi } from "vitest";

const { oauthStateMock, providerStateMock } = vi.hoisted(() => ({
  oauthStateMock: vi.fn(), providerStateMock: vi.fn(),
}));
vi.mock("better-auth/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("better-auth/api")>(),
  getOAuthState: oauthStateMock,
}));
vi.mock("@better-auth/oauth-provider", async (importOriginal) => ({
  ...await importOriginal<typeof import("@better-auth/oauth-provider")>(),
  getOAuthProviderState: providerStateMock,
}));

import { createAuth } from "../src/auth.js";
import { testEnv } from "./helpers/test-env.js";

const auth = createAuth(testEnv({
  GOOGLE_CLIENT_ID: "legacy-google",
  GOOGLE_CLIENT_SECRET: "test-secret",
}));
const beforeCreate = auth.options.databaseHooks?.user?.create?.before;

beforeEach(() => {
  oauthStateMock.mockReset();
  providerStateMock.mockReset();
  providerStateMock.mockResolvedValue(null);
});

describe("MCP social callback user creation", () => {
  it("rejects a new user when verified OAuth context survives the provider callback", async () => {
    oauthStateMock.mockResolvedValue({ serverContext: { query: "client_id=mcp-client" } });
    await expect(beforeCreate?.({} as never, null)).rejects.toMatchObject({
      body: { code: "MCP_EXISTING_ACCOUNT_REQUIRED" },
    });
  });

  it("rejects a new user when the provider verified OAuth state in the current request", async () => {
    providerStateMock.mockResolvedValue({ query: "client_id=mcp-client" });
    await expect(beforeCreate?.({} as never, null)).rejects.toMatchObject({
      body: { code: "MCP_EXISTING_ACCOUNT_REQUIRED" },
    });
  });

  it("allows ordinary and legacy native social registration without a new client flag", async () => {
    oauthStateMock.mockResolvedValue(null);
    await expect(beforeCreate?.({} as never, null)).resolves.toBeUndefined();
    expect(auth.options.socialProviders?.google).not.toHaveProperty("disableImplicitSignUp");
  });

  it("ignores client-supplied top-level OAuth data", async () => {
    oauthStateMock.mockResolvedValue({ query: "client_id=forged", serverContext: undefined });
    await expect(beforeCreate?.({} as never, null)).resolves.toBeUndefined();
  });
});
