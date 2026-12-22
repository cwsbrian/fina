import type { AccountBalance } from "plaid";
import type { PlaidItemStatus, PlaidSyncDTO } from "@fina/shared";
import type { Env } from "../env.js";
import { HttpError } from "../auth/context.js";
import { prisma } from "../db.js";
import { logWarn } from "../logger.js";
import { plaidClient, sanitizePlaidError } from "./client.js";
import { lockPlaidItem } from "./lock.js";

export function accountConnectionStatus(
  item: { status: PlaidItemStatus; errorCode: string | null } | null,
  isPlaidLinked: boolean,
): PlaidItemStatus | null {
  if (!item) return isPlaidLinked ? "disconnected" : null;
  if (item.status === "error" && requiresLogin(item.errorCode)) return "relink_required";
  return item.status;
}

function requiresLogin(code: string | null): boolean {
  return code === "ITEM_LOGIN_REQUIRED" || code === "ITEM_LOCKED" || code === "INVALID_CREDENTIALS";
}

export function cachedBalanceFields(balances: AccountBalance, fetchedAt: Date) {
  return {
    balanceCurrent: balances.current ?? null,
    balanceAvailable: balances.available ?? null,
    balanceLimit: balances.limit ?? null,
    lastBalanceSyncAt: fetchedAt,
  };
}

export async function refreshCachedBalances(
  env: Env,
  sync: { workspaceId: string; plaidItemId: string; accessToken: string; lastSyncAt: Date },
): Promise<PlaidSyncDTO["balanceRefresh"]> {
  const { workspaceId, plaidItemId, accessToken, lastSyncAt } = sync;
  const currentItem = { id: plaidItemId, workspaceId, lastSyncAt, status: "active" } as const;
  try {
    // This free endpoint reads the Item's cache, including accounts omitted
    // from transaction deltas. Fetch once after the whole transaction sync.
    const { data } = await plaidClient(env).accountsGet(
      { access_token: accessToken },
      { timeout: 10_000 },
    );
    const fetchedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await lockPlaidItem(tx, plaidItemId);
      // A newer sync, disconnect or reconnect can supersede this response
      // while the network request is in flight.
      const item = await tx.plaidItem.findFirst({
        where: currentItem,
        select: { connectedBy: true, billingGraceEndsAt: true },
      });
      if (!item?.connectedBy || (item.billingGraceEndsAt && item.billingGraceEndsAt > fetchedAt)) return;
      const membership = await tx.membership.findUnique({
        where: { userId_workspaceId: { userId: item.connectedBy, workspaceId } },
        select: { userId: true },
      });
      if (!membership) return;

      for (const account of data.accounts) {
        const currency = account.balances?.iso_currency_code;
        // Without an ISO currency there is no safe label for these amounts.
        if (!currency || !/^[A-Z]{3}$/.test(currency)) continue;
        await tx.bankAccount.updateMany({
          where: { workspaceId, plaidItemId, plaidAccountId: account.account_id, archivedAt: null, status: "active" },
          data: { currency, ...cachedBalanceFields(account.balances, fetchedAt) },
        });
      }
    });
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 404) return;
    const { error_code: code } = sanitizePlaidError(err);
    if (requiresLogin(code)) {
      try {
        const result = await prisma.plaidItem.updateMany({
          where: currentItem,
          data: { status: "relink_required", errorCode: code },
        });
        if (result.count) return "relink_required";
        return;
      } catch {
        // A status write failure also leaves the committed transactions intact.
      }
    }
    logWarn({ plaidItemId, code }, "Cached Plaid balances could not be refreshed");
    return "failed";
  }
}
