// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpConsentInfoDTO } from "@fina/shared";
import McpConsentPage from "./page";

const { fetchInfo, submitConsent } = vi.hoisted(() => ({
  fetchInfo: vi.fn(),
  submitConsent: vi.fn(),
}));
vi.mock("../../../lib/api", () => ({ apiFetch: fetchInfo }));
vi.mock("../../../auth/client", () => ({
  authClient: { oauth2: { consent: submitConsent } },
}));
vi.mock("../../../components/WebIcon", () => ({ WebIcon: () => null }));

const query = "?sig=fixture&ba_param=client_id&client_id=fixture-client";
const info: McpConsentInfoDTO = {
  clientName: "Local test client",
  clientId: "fixture-client",
  redirectUri: "http://127.0.0.1:9876/callback",
  scope: "mcp:read",
  workspaces: [
    { id: "personal", name: "Personal", role: "owner", currency: "CAD" },
    { id: "shared", name: "Shared", role: "viewer", currency: "CAD" },
  ],
  access: null,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, "", `/mcp/consent${query}`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  fetchInfo.mockReset();
  submitConsent.mockReset();
});

async function renderPage() {
  await act(async () => root.render(<McpConsentPage />));
}

function actions() {
  const [deny, allow] = Array.from(container.querySelectorAll("button"));
  if (!deny || !allow) throw new Error("Consent actions were not rendered");
  return { deny, allow };
}

describe("MCP consent", () => {
  it("keeps both decisions unavailable while verifying and after an invalid signed request", async () => {
    let rejectVerification!: (error: unknown) => void;
    fetchInfo.mockReturnValue(new Promise((_, reject) => {
      rejectVerification = reject;
    }));
    await renderPage();

    const { deny, allow } = actions();
    expect(fetchInfo).toHaveBeenCalledWith(`/mcp/consent-info${query}`);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Checking");
    expect(deny.disabled).toBe(true);
    expect(allow.disabled).toBe(true);

    await act(async () => rejectVerification({ status: 400, code: "invalid_oauth_query" }));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not verify");
    expect(deny.disabled).toBe(true);
    expect(allow.disabled).toBe(true);
    deny.click();
    allow.click();
    expect(submitConsent).not.toHaveBeenCalled();
  });

  it("discloses the requesting client and shows only requested permissions", async () => {
    fetchInfo.mockResolvedValue(info);
    await renderPage();

    expect(container.textContent).toContain("“Local test client”");
    expect(container.textContent).toContain("Read Fina data");
    expect(container.textContent).not.toContain("Change Fina data");
    expect(container.textContent).not.toContain("Keep access when you’re away");

    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("dd")?.textContent).toBe(info.clientId);
    expect(details.textContent).toContain(info.redirectUri);
  });

  it("describes write and persistent access when requested", async () => {
    fetchInfo.mockResolvedValue({ ...info, scope: "offline_access mcp:write mcp:write" });
    await renderPage();

    expect(container.textContent).toContain("Change Fina data");
    expect(container.textContent).toContain("without another approval prompt from Fina");
    expect(container.textContent).toContain("Your workspace roles and account permissions still apply.");
    expect(container.textContent).toContain("Keep access when you’re away");
    expect(container.textContent).not.toContain("Read Fina data");
  });

  it.each([
    { choice: "allow", accept: true, busyLabel: "Allowing…" },
    { choice: "deny", accept: false, busyLabel: "Denying…" },
  ] as const)("submits $choice once and restores both actions on failure", async ({ choice, accept, busyLabel }) => {
    let completeDecision!: (response: unknown) => void;
    fetchInfo.mockResolvedValue(info);
    submitConsent.mockReturnValue(new Promise((resolve) => {
      completeDecision = resolve;
    }));
    await renderPage();

    const buttons = actions();
    expect(buttons.deny.disabled).toBe(false);
    expect(buttons.allow.disabled).toBe(true);
    const [personal, shared] = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    if (!personal || !shared) throw new Error("Workspace options were not rendered");
    await act(async () => {
      personal.click();
      shared.click();
    });
    expect(buttons.allow.disabled).toBe(false);
    await act(async () => buttons[choice].click());

    expect(submitConsent).toHaveBeenCalledTimes(1);
    if (accept) {
      expect(submitConsent).toHaveBeenCalledWith({ accept }, {
        body: { workspaceAccess: { version: null, selection: { mode: "selected", workspaceIds: ["personal", "shared"] } } },
      });
    } else {
      expect(submitConsent).toHaveBeenCalledWith({ accept });
    }
    expect(buttons[choice].textContent).toBe(busyLabel);
    expect(buttons.deny.disabled).toBe(true);
    expect(buttons.allow.disabled).toBe(true);
    buttons.deny.click();
    buttons.allow.click();
    expect(submitConsent).toHaveBeenCalledTimes(1);

    await act(async () => completeDecision({ error: { message: "Fixture error" } }));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not send your decision");
    expect(buttons.deny.disabled).toBe(false);
    expect(buttons.allow.disabled).toBe(false);
  });

  it("sends a separate All selection only when deliberately chosen", async () => {
    fetchInfo.mockResolvedValue(info);
    submitConsent.mockResolvedValue({ error: null });
    await renderPage();
    const { allow } = actions();
    const allWorkspaces = container.querySelector<HTMLInputElement>('input[type="radio"]')!;
    expect(allWorkspaces.checked).toBe(false);
    expect(allow.disabled).toBe(true);
    await act(async () => allWorkspaces.click());
    await act(async () => allow.click());
    expect(submitConsent).toHaveBeenCalledWith({ accept: true }, {
      body: { workspaceAccess: { version: null, selection: { mode: "all" } } },
    });
    expect(allow.disabled).toBe(true);
  });
});
