/** Status surfaced by the API for a Plaid item connection. */
export type PlaidItemStatus = "active" | "error" | "relink_required" | "disconnected";

/** A row in `GET /workspaces/:id/plaid-items`. */
export type PlaidItemDTO = {
  id: string;
  institutionName: string;
  status: PlaidItemStatus;
  errorCode: string | null;
  /** ISO 8601 timestamp; null if never synced. */
  lastSyncAt: string | null;
  /** ISO 8601 deadline for Free-plan connection retention. While present,
   * newly imported transactions are stored but hidden from product reads. */
  billingGraceEndsAt: string | null;
  accountCount: number;
  connectedByUserId: string | null;
  connectedByName: string | null;
};

/** Response from manual Item sync. Balance refresh can fail after transactions commit. */
export type PlaidSyncDTO = {
  added: number;
  modified: number;
  removed: number;
  skipped?: "lock_held";
  balanceRefresh?: "failed" | "relink_required";
};
