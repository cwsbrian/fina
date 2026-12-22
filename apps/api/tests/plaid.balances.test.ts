import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isLinkedBankAccount, type BankAccountDTO, type McpApiKeyCreatedDTO } from "@fina/shared";
import { plaidApiError, plaidMock, resetPlaidMock } from "./helpers/plaid-mock.js";
import { prisma } from "../src/db.js";
import { buildApp } from "../src/server.js";
import { getOwnerWorkspaceId, signUpAndGetCookie } from "./helpers/auth.js";
import { truncateAll, disconnect } from "./helpers/db.js";
import { testEnv } from "./helpers/test-env.js";
import { syncTransactions } from "../src/plaid/sync.js";
import { runDailyRefresh } from "../src/cron/jobs/daily-refresh.js";
import { runRetryUnprocessed } from "../src/cron/jobs/retry-unprocessed.js";
import { dispatchWebhookSync } from "../src/plaid/webhook-dispatch.js";
import { dispatchItemEvent } from "../src/plaid/webhook-item.js";

const { plaidMockFactory } = await vi.hoisted(async () => import("./helpers/plaid-mock.js"));
vi.mock("plaid", plaidMockFactory);

const env = testEnv({ BETTER_AUTH_URL: "http://localhost:4000" });
const providerAccountId = "plaid-provider-account";
const providerItemId = "plaid-provider-item";
const accessToken = "plaid-synthetic-token";
const path = (id: string) => `/workspaces/${id}`;
let app: FastifyInstance;

beforeAll(async () => { app = await buildApp(env); });
beforeEach(async () => {
  await truncateAll();
  resetPlaidMock();
});
afterEach(() => expect(plaidMock.paidCalls).toEqual([]));
afterAll(async () => {
  await app.close();
  await disconnect();
});

function accountSnapshot(
  current: number | null,
  { accountId = providerAccountId, available = current, limit = null as number | null, currency = "CAD" as string | null } = {},
) {
  return {
    account_id: accountId,
    name: "Synthetic Checking",
    type: "depository",
    balances: { current, available, limit, iso_currency_code: currency },
  };
}

function balanceResponse(...accounts: ReturnType<typeof accountSnapshot>[]) {
  return { data: { accounts } };
}

function holdBalanceResponse() {
  let resolve!: (value: ReturnType<typeof balanceResponse>) => void;
  const promise = new Promise<ReturnType<typeof balanceResponse>>((done) => { resolve = done; });
  return { promise, resolve };
}

function page(next_cursor: string, has_more = false, amount?: number) {
  return { data: {
    next_cursor, has_more,
    added: amount === undefined ? [] : [{
      transaction_id: "synthetic-transaction", account_id: providerAccountId,
      amount, date: "2026-06-01", pending: false, name: "Synthetic purchase",
    }],
    modified: [], removed: [],
    accounts: [accountSnapshot(999)],
  } };
}

async function link() {
  const owner = await signUpAndGetCookie(app, { email: "balance@example.test" });
  const workspaceId = await getOwnerWorkspaceId(owner.userId);
  const headers = { cookie: owner.cookie, "x-workspace-id": workspaceId };
  plaidMock.itemPublicTokenExchange.push({ data: { access_token: accessToken, item_id: providerItemId } });
  plaidMock.accountsGet.push(balanceResponse(accountSnapshot(100.12, { available: 95.12, limit: 600 })));
  plaidMock.transactionsSync.push(page("linked"));
  const exchange = await app.inject({
    method: "POST", url: `${path(workspaceId)}/plaid/exchange`, headers,
    payload: { publicToken: "synthetic-public-token", institutionId: "synthetic-institution", institutionName: "Synthetic bank" },
  });
  expect(exchange.statusCode).toBe(200);
  const { plaidItemId, syncOk } = exchange.json<{ plaidItemId: string; syncOk: boolean }>();
  expect(syncOk).toBe(true);
  const account = await prisma.bankAccount.findUniqueOrThrow({ where: { plaidAccountId: providerAccountId } });
  expect(account.balanceCurrent?.toFixed(2)).toBe("100.12");
  expect(account.lastBalanceSyncAt).toBeInstanceOf(Date);
  expect(plaidMock.accountsGetCalls).toEqual([{ access_token: accessToken }]);
  const read = () => prisma.bankAccount.findUniqueOrThrow({ where: { id: account.id } });
  const readItem = () => prisma.plaidItem.findUniqueOrThrow({ where: { id: plaidItemId } });
  const sync = () => syncTransactions(env, workspaceId, plaidItemId);
  return { owner, workspaceId, plaidItemId, account, headers, read, readItem, sync };
}

describe("Plaid cached balances", () => {
  it("refreshes balances with zero new transactions and after all pages, using one account snapshot each time", async () => {
    const { sync, read, readItem } = await link();
    plaidMock.transactionsSync.push(page("empty"));
    plaidMock.accountsGet.push(balanceResponse(accountSnapshot(70.12, { available: 65.12 })));

    expect(await sync()).toMatchObject({ added: 0 });
    expect((await read()).balanceCurrent?.toFixed(2)).toBe("70.12");
    expect((await read()).balanceAvailable?.toFixed(2)).toBe("65.12");

    plaidMock.transactionsSync.push(page("first", true, 8), page("second"));
    plaidMock.accountsGet.push(balanceResponse(accountSnapshot(62.12)));
    expect(await sync()).toMatchObject({ added: 1 });
    expect((await read()).balanceCurrent?.toFixed(2)).toBe("62.12");
    expect((await readItem()).lastCursor).toBe("second");
    expect(plaidMock.accountsGetCalls).toHaveLength(3);
  });

  it("uses nulls and the reported ISO currency and updates only existing active accounts for its Item", async () => {
    const { sync, read, workspaceId, plaidItemId } = await link();
    const other = await prisma.workspace.create({ data: { name: "Other" } });
    const foreign = await prisma.bankAccount.create({
      data: { name: "Foreign", type: "depository", workspaceId: other.id, plaidItemId, plaidAccountId: "foreign", balanceCurrent: 5 },
    });
    const archived = await prisma.bankAccount.create({
      data: { name: "Archived", type: "credit", workspaceId, plaidItemId, plaidAccountId: "archived", archivedAt: new Date(), balanceCurrent: 10 },
    });
    const missingCurrency = await prisma.bankAccount.create({
      data: { name: "Missing ISO", type: "depository", workspaceId, plaidItemId, plaidAccountId: "no-iso", balanceCurrent: 20 },
    });
    plaidMock.transactionsSync.push(page("empty"));
    plaidMock.accountsGet.push(balanceResponse(
      accountSnapshot(null, { available: 42, currency: "USD" }),
      accountSnapshot(999, { accountId: "foreign" }),
      accountSnapshot(999, { accountId: "archived" }),
      accountSnapshot(999, { accountId: "never-linked" }),
      accountSnapshot(999, { accountId: "no-iso", currency: null }),
    ));

    await sync();

    expect(await read()).toMatchObject({ currency: "USD", balanceCurrent: null, balanceLimit: null });
    expect((await read()).balanceAvailable?.toFixed(2)).toBe("42.00");
    for (const existing of [foreign, archived, missingCurrency]) {
      const unchanged = await prisma.bankAccount.findUniqueOrThrow({ where: { id: existing.id } });
      expect(unchanged.balanceCurrent).toEqual(existing.balanceCurrent);
      expect(unchanged.lastBalanceSyncAt).toBeNull();
    }
    expect(await prisma.bankAccount.findUnique({ where: { plaidAccountId: "never-linked" } })).toBeNull();
  });

  it("keeps transaction records and cursor on cache errors and retains the previous balance and timestamp", async () => {
    const { sync, read, readItem, account, workspaceId } = await link();
    plaidMock.transactionsSync.push(page("imported", false, 30));
    plaidMock.accountsGet.push(new Error("mock timeout"));

    expect(await sync()).toMatchObject({ added: 1, balanceRefresh: "failed" });

    expect((await readItem()).lastCursor).toBe("imported");
    expect(await prisma.transaction.count({ where: { workspaceId } })).toBe(1);
    expect(await read()).toMatchObject({ balanceCurrent: account.balanceCurrent, lastBalanceSyncAt: account.lastBalanceSyncAt });

    plaidMock.transactionsSync.push(page("login"));
    plaidMock.accountsGet.push(plaidApiError({ error_code: "ITEM_LOGIN_REQUIRED" }));
    expect(await sync()).toMatchObject({ balanceRefresh: "relink_required" });
    expect(await readItem()).toMatchObject({ lastCursor: "login", status: "relink_required" });
    expect(await read()).toMatchObject({ lastBalanceSyncAt: account.lastBalanceSyncAt });
  });

  it("rolls back all balance writes if any account amount cannot be saved", async () => {
    const { sync, read, readItem, account, workspaceId, plaidItemId } = await link();
    await prisma.bankAccount.create({
      data: { name: "Second account", type: "depository", workspaceId, plaidItemId, plaidAccountId: "second" },
    });
    plaidMock.transactionsSync.push(page("complete"));
    plaidMock.accountsGet.push(balanceResponse(
      accountSnapshot(80),
      accountSnapshot(1e15, { accountId: "second" }),
    ));

    expect(await sync()).toMatchObject({ balanceRefresh: "failed" });
    expect((await readItem()).lastCursor).toBe("complete");
    expect(await read()).toMatchObject({ balanceCurrent: account.balanceCurrent, lastBalanceSyncAt: account.lastBalanceSyncAt });
  });

  it("discards an older response that arrives after a newer snapshot was saved", async () => {
    const { sync, read, readItem } = await link();
    const stale = holdBalanceResponse();
    plaidMock.transactionsSync.push(page("old"), page("new"));
    plaidMock.accountsGet.push(stale.promise, balanceResponse(accountSnapshot(62)));
    const oldSync = sync();
    await vi.waitFor(() => expect(plaidMock.accountsGetCalls).toHaveLength(2));
    await sync();
    const saved = await read();

    stale.resolve(balanceResponse(accountSnapshot(99)));
    await oldSync;

    expect(saved.balanceCurrent?.toFixed(2)).toBe("62.00");
    expect(await read()).toMatchObject({ balanceCurrent: saved.balanceCurrent, lastBalanceSyncAt: saved.lastBalanceSyncAt });
    expect((await readItem()).lastCursor).toBe("new");
  });

  it.each(["membership loss", "revocation"])("discards in-flight balances after %s", async (event) => {
    const { sync, read, account, owner, workspaceId, plaidItemId } = await link();
    const pending = holdBalanceResponse();
    plaidMock.transactionsSync.push(page("in-flight"));
    plaidMock.accountsGet.push(pending.promise);
    const syncing = sync();
    await vi.waitFor(() => expect(plaidMock.accountsGetCalls).toHaveLength(2));
    if (event === "membership loss") {
      await prisma.membership.delete({ where: { userId_workspaceId: { userId: owner.userId, workspaceId } } });
    } else {
      await dispatchItemEvent({ id: plaidItemId }, { webhook_code: "USER_PERMISSION_REVOKED" }, env);
    }
    pending.resolve(balanceResponse(accountSnapshot(10)));
    await syncing;
    expect(await read()).toMatchObject({ balanceCurrent: account.balanceCurrent, lastBalanceSyncAt: account.lastBalanceSyncAt });
  });

  it("runs through manual sync, daily refresh, webhook dispatch and the retry job", async () => {
    const { read, workspaceId, plaidItemId, headers } = await link();
    plaidMock.transactionsSync.push(page("manual"), page("daily"), page("webhook"), page("retry"));
    plaidMock.accountsGet.push(
      balanceResponse(accountSnapshot(80)),
      balanceResponse(accountSnapshot(70)),
      new Error("temporary failure"),
      balanceResponse(accountSnapshot(60)),
    );
    const manual = await app.inject({ method: "POST", url: `${path(workspaceId)}/plaid-items/${plaidItemId}/sync`, headers });
    expect(manual.statusCode).toBe(200);
    expect((await read()).balanceCurrent?.toFixed(2)).toBe("80.00");
    await runDailyRefresh(env);
    expect((await read()).balanceCurrent?.toFixed(2)).toBe("70.00");

    const event = await prisma.plaidWebhookEvent.create({
      data: { plaidItemId, webhookType: "TRANSACTIONS", webhookCode: "SYNC_UPDATES_AVAILABLE", body: {} },
    });
    await dispatchWebhookSync(env, workspaceId, plaidItemId, event.id);
    const readEvent = () => prisma.plaidWebhookEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect((await readEvent()).processedAt).toBeNull();
    expect((await read()).balanceCurrent?.toFixed(2)).toBe("70.00");

    await runRetryUnprocessed(env);
    expect((await read()).balanceCurrent?.toFixed(2)).toBe("60.00");
    expect((await readEvent()).processedAt).toBeInstanceOf(Date);
    expect(plaidMock.accountsGetCalls).toHaveLength(5);
  });

  it("shows cached freshness and a safe connection status through accounts and MCP to current members", async () => {
    const { account, owner, workspaceId, headers, plaidItemId } = await link();
    await dispatchItemEvent({ id: plaidItemId }, { webhook_code: "USER_PERMISSION_REVOKED" }, env);
    const url = `${path(workspaceId)}/accounts`;
    const manualRows = await prisma.bankAccount.findMany({
      where: { workspaceId, plaidAccountId: null, plaidItemId: null },
      select: { id: true },
    });
    expect(manualRows.length).toBeGreaterThan(0);
    const manualIds = manualRows.map((row) => row.id).sort();
    const accountList = await app.inject({ url, headers });
    const expected = {
      id: account.id,
      plaidAccountId: account.id,
      isPlaidLinked: true,
      balanceCurrent: "100.12",
      lastBalanceSyncAt: account.lastBalanceSyncAt!.toISOString(),
      plaidItemLastSyncAt: expect.any(String),
      plaidItemStatus: "disconnected",
      balanceSource: "plaid_cached",
    };
    const rows = accountList.json<{ accounts: BankAccountDTO[] }>().accounts;
    expect(rows.find((row) => row.id === account.id)).toMatchObject(expected);
    expect(rows.filter((row) => row.plaidAccountId === null).map((row) => row.id).sort()).toEqual(manualIds);
    expect(rows.filter((row) => !isLinkedBankAccount(row)).map((row) => row.id).sort()).toEqual(manualIds);
    // Simulate a new client reading responses from an older API.
    for (const row of rows) {
      const { isPlaidLinked, ...legacyPayload } = row;
      expect(isLinkedBankAccount(legacyPayload as BankAccountDTO)).toBe(isPlaidLinked);
    }
    expect(accountList.body).not.toContain(providerAccountId);
    expect(accountList.body).not.toContain(providerItemId);
    expect(accountList.body).not.toContain(accessToken);

    const createKey = await app.inject({
      method: "POST", url: "/mcp/api-keys", headers: { ...headers, origin: env.WEB_APP_URL },
      payload: { requestId: randomUUID(), name: "Synthetic balance reader", permission: "read", selection: { mode: "all" } },
    });
    expect(createKey.statusCode).toBe(201);
    const { secret } = createKey.json<McpApiKeyCreatedDTO>();
    const readMcp = () => app.inject({
      method: "POST", url: "/mcp",
      headers: { authorization: `Bearer ${secret}`, accept: "application/json, text/event-stream" },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_accounts", arguments: { params: { id: workspaceId } } } },
    });
    const mcp = await readMcp();
    expect(mcp.statusCode).toBe(200);
    const eventLine = mcp.body.split("\n").find((line) => line.startsWith("data: "));
    const payload = eventLine ? JSON.parse(eventLine.slice(6)) : mcp.json();
    const mcpRows = JSON.parse(payload.result.content[0].text).data.accounts as BankAccountDTO[];
    expect(mcpRows.find((row) => row.id === account.id)).toMatchObject(expected);
    expect(mcp.body).not.toContain(providerAccountId);

    await prisma.membership.delete({ where: { userId_workspaceId: { userId: owner.userId, workspaceId } } });
    expect((await app.inject({ url, headers })).statusCode).toBe(404);
    expect((await readMcp()).body).toContain("workspace_access_denied");
  });
});
