import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isMcpAuthorizationLogin, signUpQueryIsMcpAuthorization } from "./mcp-login";

let query = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => query,
  redirect: (url: string) => { throw new Error(`redirect:${url}`); },
}));
vi.mock("../auth/client", () => ({ signIn: {}, signUp: {} }));
vi.mock("../components/AuthTopBar", () => ({ AuthTopBar: () => null }));
vi.mock("../components/WebIcon", () => ({ WebIcon: () => null }));
vi.mock("../components/SocialButton", () => ({
  SocialButton: ({ label }: { label: string }) => React.createElement("button", null, label),
}));

import { AuthForm } from "../components/AuthForm";
import SignUpPage from "../app/sign-up/page";

describe("MCP existing-account login", () => {
  it("offers existing-account sign-in but no account creation on the signed login URL", () => {
    query = new URLSearchParams("sig=signed&ba_param=client_id&client_id=client");
    const html = renderToStaticMarkup(<AuthForm mode="signIn" />);
    expect(html).toContain("Sign in");
    expect(html).toContain("existing Fina account");
    expect(html).not.toContain("Create an account");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Continue with Apple");
  });

  it("returns direct signed sign-up visits to login with authorization state", () => {
    expect(signUpQueryIsMcpAuthorization({ sig: "signed", ba_param: ["client_id"], client_id: "client" })).toBe(true);
    expect(() => SignUpPage({ searchParams: { sig: "signed", ba_param: "client_id" } }))
      .toThrow("redirect:/sign-in?sig=signed&ba_param=client_id");
  });

  it("keeps ordinary and invitation sign-up available", () => {
    query = new URLSearchParams();
    expect(isMcpAuthorizationLogin(query)).toBe(false);
    expect(renderToStaticMarkup(<AuthForm mode="signIn" />)).toContain("Create an account");
    expect(renderToStaticMarkup(<AuthForm mode="signUp" />)).toContain("Create account");
    expect(SignUpPage({ searchParams: { inviteToken: "invite" } })).toBeTruthy();
  });

  it("treats an MCP consent return URL as part of the authorization flow", () => {
    expect(signUpQueryIsMcpAuthorization({ from: "/mcp/consent?sig=signed" })).toBe(true);
    expect(signUpQueryIsMcpAuthorization({ from: "/home", inviteToken: "invite" })).toBe(false);
  });
});
