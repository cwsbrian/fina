import { expect, test } from "@playwright/test";
import { signUp, uniqueEmail } from "./helpers/auth";

const api = process.env.API_URL ?? "http://localhost:4000";
const keyPath = `${api}/mcp/api-keys`;

test.beforeEach(async ({ page }) => {
  await signUp(page, uniqueEmail("mcp-key"));
  await page.goto("/settings/ai-connections");
});

test("recovers the exact key when the create response is lost after commit", async ({ page }) => {
  await page.route(keyPath, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort();
  });

  await page.getByRole("button", { name: "New API key" }).click();
  await page.getByLabel("Key name").fill("Recovered key");
  await page.getByRole("radio", { name: "All workspaces" }).check();
  await page.getByRole("button", { name: "Create key", exact: true }).click();

  const recovery = page.getByRole("status").filter({ hasText: "The key was created and is listed below" });
  await expect(recovery).toBeFocused();
  await expect(page.getByLabel("Your new API key")).toHaveCount(0);
  const response = await page.request.get(keyPath);
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual([expect.objectContaining({ name: "Recovered key" })]);
  const card = page.getByRole("heading", { name: "Recovered key" }).locator("..");
  await card.getByRole("button", { name: "Revoke", exact: true }).click();
  await card.getByRole("button", { name: "Revoke key", exact: true }).click();
  await expect(card).toHaveCount(0);
});

test("retries a request that never arrived and keeps keyboard focus through forms and reveal", async ({ page }) => {
  const attempts: string[] = [];
  await page.route(keyPath, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.push(route.request().postDataJSON().requestId);
    if (attempts.length === 1) await route.abort();
    else await route.continue();
  });

  const opener = page.getByRole("button", { name: "New API key" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const name = page.getByLabel("Key name");
  await expect(name).toBeFocused();
  await page.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(opener).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
  await name.fill("Keyboard key");
  await page.getByRole("radio", { name: "All workspaces" }).check();
  await page.getByRole("button", { name: "Create key", exact: true }).press("Enter");
  await expect(page.getByRole("alert", { name: "" }).filter({ hasText: "couldn’t confirm" })).toBeVisible();
  await expect(name).toBeDisabled();
  await page.getByRole("button", { name: "Retry same request" }).press("Enter");
  const reveal = page.getByLabel("Your new API key");
  await expect(reveal).toBeFocused();
  expect(attempts).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), attempts[0]]);
  await page.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(opener).toBeFocused();
  await expect(reveal).toHaveCount(0);

  const card = page.getByRole("heading", { name: "Keyboard key" }).locator("..");
  const edit = card.getByRole("button", { name: "Edit key" });
  await edit.press("Enter");
  await expect(name).toBeFocused();
  await expect(page.getByRole("checkbox", { name: "Replace workspace selection" })).not.toBeChecked();
  await card.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(edit).toBeFocused();
  const response = await page.request.get(keyPath);
  expect(await response.json()).toHaveLength(1);
});
