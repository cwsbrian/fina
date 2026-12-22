import { z } from "zod";
import { Prisma } from "@prisma/client";
import { accountConnectionStatus } from "../../plaid/balances.js";
import type { BankAccountDTO, PresentationBlock } from "@fina/shared";
import { prisma } from "../../db.js";
import type { ToolDef } from "./types.js";

const Args = z.object({
  include_archived: z
    .boolean()
    .describe("Whether to include archived bank accounts. Defaults to false.")
    .optional(),
});

type Args = z.infer<typeof Args>;

type Account = {
  id: string;
  name: string;
  officialName: string | null;
  type: string;
  subtype: string | null;
  currency: string;
  status: "active" | "closed" | "hidden";
  balanceCurrent: string | null;
  balanceAvailable: string | null;
  balanceLimit: string | null;
  balanceSource: BankAccountDTO["balanceSource"];
  lastBalanceSyncAt: string | null;
  archivedAt: string | null;
  institutionName: string | null;
  plaidItemStatus: BankAccountDTO["plaidItemStatus"];
  plaidItemErrorCode: string | null;
  plaidItemLastSyncAt: string | null;
};

export const listAccounts: ToolDef<Args, { accounts: Account[]; block?: PresentationBlock }> = {
  name: "listAccounts",
  description:
    "List bank accounts with balances in each account’s currency. Plaid balances are cached and lastBalanceSyncAt records when Fina saved them. Positive credit and loan balances are debts. Use the accounts_list net balance when present and explain when a total is unavailable.",
  args: Args,
  async run(ctx, args) {
    const where: { workspaceId: string; archivedAt?: null } = { workspaceId: ctx.workspaceId };
    if (args.include_archived !== true) where.archivedAt = null;

    const rows = await prisma.bankAccount.findMany({
      where,
      include: {
        plaidItem: {
          select: { workspaceId: true, institutionName: true, status: true, errorCode: true, lastSyncAt: true },
        },
      },
    });

    const statusOrder: Record<string, number> = { active: 0, hidden: 1, closed: 2 };
    rows.sort((a, b) => {
      const aArch = a.archivedAt ? 1 : 0;
      const bArch = b.archivedAt ? 1 : 0;
      if (aArch !== bArch) return aArch - bArch;
      const sa = statusOrder[a.status] ?? 99;
      const sb = statusOrder[b.status] ?? 99;
      if (sa !== sb) return sa - sb;
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      return a.id.localeCompare(b.id);
    });

    const accounts: Account[] = rows.map((r) => {
      const item = r.plaidItem?.workspaceId === r.workspaceId ? r.plaidItem : null;
      const isPlaidLinked = r.plaidAccountId !== null || r.plaidItemId !== null;
      return {
        id: r.id,
        name: r.name,
        officialName: r.officialName,
        type: r.type,
        subtype: r.subtype,
        currency: r.currency,
        status: r.status,
        balanceCurrent: r.balanceCurrent?.toFixed(2) ?? null,
        balanceAvailable: r.balanceAvailable?.toFixed(2) ?? null,
        balanceLimit: r.balanceLimit?.toFixed(2) ?? null,
        balanceSource: isPlaidLinked ? "plaid_cached" : null,
        lastBalanceSyncAt: r.lastBalanceSyncAt?.toISOString() ?? null,
        archivedAt: r.archivedAt?.toISOString() ?? null,
        institutionName: item?.institutionName ?? null,
        plaidItemStatus: accountConnectionStatus(item, isPlaidLinked),
        plaidItemErrorCode: item?.errorCode ?? null,
        plaidItemLastSyncAt: item?.lastSyncAt?.toISOString() ?? null,
      };
    });

    const block: PresentationBlock = {
      type: "accounts_list",
      title: "Accounts",
      ...summarizeBalances(accounts),
      rows: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        balance: a.balanceCurrent,
        currency: a.currency,
        institution: a.institutionName,
        status: a.plaidItemStatus,
        accountStatus: a.status,
        balanceSource: a.balanceSource,
        lastBalanceSyncAt: a.lastBalanceSyncAt,
        archivedAt: a.archivedAt,
        isLiability: LIABILITY_TYPES.has(a.type),
      })),
    };
    return { accounts, block };
  },
};

const ASSET_TYPES = new Set(["depository", "investment", "brokerage", "cash"]);
const LIABILITY_TYPES = new Set(["credit", "loan"]);

type BalanceSummary = Pick<
  Extract<PresentationBlock, { type: "accounts_list" }>,
  "currency" | "total_balance" | "assets" | "liabilities" | "footer"
>;

function summarizeBalances(accounts: Account[]): BalanceSummary {
  const active = accounts.filter((a) => a.archivedAt === null && a.status === "active");
  if (active.length === 0) return {};
  const currencies = new Set(active.map((a) => a.currency));
  if (currencies.size > 1) return { footer: "Net balance unavailable across currencies." };
  const currency = active[0]!.currency;
  let assets = new Prisma.Decimal(0);
  let liabilities = new Prisma.Decimal(0);
  for (const account of active) {
    const isLiability = LIABILITY_TYPES.has(account.type);
    if (account.balanceCurrent === null ||
      (account.plaidItemStatus !== null && account.plaidItemStatus !== "active") ||
      (!isLiability && !ASSET_TYPES.has(account.type))) {
      return { currency, footer: "Net balance unavailable while account balances are incomplete." };
    }
    if (isLiability) liabilities = liabilities.plus(account.balanceCurrent);
    else assets = assets.plus(account.balanceCurrent);
  }
  return {
    currency,
    assets: assets.toFixed(2),
    liabilities: liabilities.toFixed(2),
    total_balance: assets.minus(liabilities).toFixed(2),
    ...(active.some((a) => a.balanceSource === "plaid_cached")
      ? { footer: "Totals use the saved Plaid balances for active accounts." }
      : {}),
  };
}
