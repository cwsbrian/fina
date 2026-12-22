import type { PlaidItemStatus } from "./plaid.js";

/** A row in `GET /workspaces/:id/accounts`. */
export type BankAccountDTO = {
  id: string;
  plaidItemId: string | null;
  /** @deprecated Use isPlaidLinked. Holds a Fina-local account ID or null. */
  plaidAccountId: string | null;
  isPlaidLinked: boolean;
  name: string;
  officialName: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  currency: string;
  status: "active" | "closed" | "hidden";
  /** Decimal serialized as a string; null for accounts without that balance type. */
  balanceCurrent: string | null;
  balanceAvailable: string | null;
  balanceLimit: string | null;
  balanceSource: "plaid_cached" | null;
  /** When Fina last fetched and saved Plaid’s cache. This is not a bank timestamp. */
  lastBalanceSyncAt: string | null;
  plaidItemStatus: PlaidItemStatus | null;
  /** When Fina last synced transactions for the Item. */
  plaidItemLastSyncAt: string | null;
  /** ISO 8601 timestamp; null when not archived. */
  archivedAt: string | null;
};

/** Accept the earlier account payload during an API/client rollout. */
export function isLinkedBankAccount(account: BankAccountDTO): boolean {
  return account.isPlaidLinked ?? (account.plaidAccountId != null || account.plaidItemId != null);
}
