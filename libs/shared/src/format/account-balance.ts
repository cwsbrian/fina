import type { BankAccountDTO } from "../dto/accounts.js";

export function formatAccountBalance(amount: string | null | undefined, currency?: string): string {
  if (amount == null) return "Unavailable";
  const formatted = Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency ? `${formatted} ${currency}` : formatted;
}

export function accountBalanceDetails({
  plaidItemStatus,
  lastBalanceSyncAt,
  archivedAt,
  status,
}: Partial<Pick<BankAccountDTO, "plaidItemStatus" | "lastBalanceSyncAt" | "archivedAt" | "status">>): string {
  const connection =
    plaidItemStatus === "active" ? "Connected" :
    plaidItemStatus === "relink_required" ? "Needs login" :
    plaidItemStatus === "error" ? "Connection error" :
    plaidItemStatus === "disconnected" ? "Disconnected" : null;
  const account = archivedAt ? "Archived" : status === "closed" ? "Closed" : status === "hidden" ? "Hidden" : null;
  const freshness = lastBalanceSyncAt
    ? `Plaid cache saved ${new Date(lastBalanceSyncAt).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}`
    : connection ? "Plaid cache · save time unavailable" : null;
  return [account, connection, freshness].filter(Boolean).join(" · ");
}
