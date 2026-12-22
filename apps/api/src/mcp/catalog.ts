import { z, type ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import {
  ChatMessageBody, CreateCategoryBody, CreateChatThreadBody, CreateGoalBody,
  CreateInviteBody, CreateWorkspaceBody, GetChatThreadQuery, ListChatThreadsQuery,
  ListScheduledSpendsQuery, PatchCategoryBody, PatchChatThreadBody, PatchGoalBody,
  PatchMeBody, PatchMemberRoleBody, PatchWorkspaceCurrencyBody, PostRecurringBody,
  PostScheduledSpendBody,
} from "@fina/shared";
import { AccountsQuerySchema, CreateAccountBody, PatchAccountBody } from "../routes/accounts.js";
import {
  CategorizeTransactionBody, ManualTxBody, PatchTxBody, TransactionsQuerySchema,
} from "../routes/transactions.js";
import { SetBudgetBody, SuggestBody } from "../routes/budget-plans.js";
import { OPERATIONS } from "./operations.js";

export type OperationName = (typeof OPERATIONS)[number][0];

// These are the same Zod schemas used by the normal routes. The remaining
// query and intent shapes mirror the small inline route contracts.
const bodies: Partial<Record<OperationName, ZodTypeAny>> = {
  update_profile: PatchMeBody,
  create_workspace: CreateWorkspaceBody,
  update_workspace_member: PatchMemberRoleBody,
  update_workspace_currency: PatchWorkspaceCurrencyBody,
  create_account: CreateAccountBody,
  update_account: PatchAccountBody,
  create_manual_transaction: ManualTxBody,
  update_transaction: PatchTxBody,
  categorize_transaction: CategorizeTransactionBody,
  create_category: CreateCategoryBody,
  update_category: PatchCategoryBody,
  set_default_budget: SetBudgetBody,
  set_month_budget: SetBudgetBody,
  suggest_budget_split: SuggestBody,
  create_recurring: PostRecurringBody,
  update_recurring: PostRecurringBody,
  create_schedule: PostScheduledSpendBody,
  update_schedule: PostScheduledSpendBody,
  create_goal: CreateGoalBody,
  update_goal: PatchGoalBody,
  invite_member: CreateInviteBody,
  create_chat_thread: CreateChatThreadBody,
  update_chat_thread: PatchChatThreadBody,
  send_chat_message: ChatMessageBody,
  consume_action_intent: z.object({
    overrides: z.record(z.unknown()).optional(),
    threadId: z.string().optional(),
  }),
};

const queries: Partial<Record<OperationName, ZodTypeAny>> = {
  list_accounts: AccountsQuerySchema,
  list_transactions: TransactionsQuerySchema,
  list_categories: z.object({ type: z.enum(["expense", "income"]).optional() }),
  get_analysis: z.object({ year: z.coerce.number().int().min(1970).max(2100).optional(), month: z.coerce.number().int().min(1).max(12).optional() }),
  list_schedules: ListScheduledSpendsQuery,
  list_goals: z.object({ includeArchived: z.enum(["true", "false"]).optional() }),
  list_chat_threads: ListChatThreadsQuery,
  get_chat_thread: GetChatThreadQuery,
};

const descriptions: Record<OperationName, string> = {
  get_profile: "Read the signed-in user's profile and notification preferences. Billing and IAP data are excluded.",
  update_profile: "Change the signed-in user's name, time zone, morning brief, pause, notification, or categorization preferences. The response excludes billing and IAP data.",
  list_workspaces: "List approved workspaces the signed-in user belongs to, including each workspace ID and role.",
  create_workspace: "Create a workspace owned by the signed-in user. Requires All workspaces access.",
  list_workspace_members: "List members and roles in one workspace.",
  update_workspace_member: "Change a member's role or transfer ownership; only the current owner may do this.",
  remove_workspace_member: "Leave a workspace or, as owner, remove another member.",
  update_workspace_currency: "Set a workspace's three-letter currency code; owner only.",
  list_accounts: "List accounts in a workspace. Plaid balances are cached in their account currency. lastBalanceSyncAt is when Fina saved the cache, and plaidItemLastSyncAt is the transaction sync time. Archived accounts are excluded unless requested.",
  create_account: "Create a manual account in a workspace.",
  update_account: "Rename or archive a manual account; Plaid-linked accounts cannot be edited here.",
  list_transactions: "Search and page through workspace transactions using dates, account, category, review state, or text filters.",
  get_transaction: "Read one workspace transaction by ID.",
  create_manual_transaction: "Add a manual transaction with merchant and amount; optional account, category, date, currency, and note.",
  update_transaction: "Edit a transaction's amount, merchant, date, note, budget impact, category, allocations, or account.",
  delete_transaction: "Remove one transaction from the workspace.",
  categorize_transaction: "Assign a transaction to a category by category name.",
  confirm_transaction_category: "Confirm the transaction's suggested category and matching review items.",
  snooze_transaction_category: "Snooze category review for this transaction for seven days.",
  dismiss_transaction_category: "Dismiss category review for this transaction.",
  list_categories: "List workspace categories, optionally filtered by expense or income type.",
  create_category: "Create a workspace expense or income category.",
  update_category: "Rename, restyle, or archive a category; its type cannot be changed.",
  get_default_budget: "Read the workspace's default budget and recent monthly average.",
  set_default_budget: "Save a default budget, optionally also overwriting the current month.",
  get_current_budget: "Read the current month's budget snapshot.",
  set_month_budget: "Save the budget for params.yearMonth in YYYY-MM format.",
  suggest_budget_split: "Suggest a category allocation for a total budget amount.",
  get_analysis: "Read the latest analysis or an explicit year and month.",
  list_recurring: "List recurring expenses in a workspace.",
  create_recurring: "Create a recurring expense with name, amount, cadence, and next date.",
  update_recurring: "Replace a recurring expense's name, amount, cadence, and next date.",
  delete_recurring: "Delete a recurring expense.",
  list_schedules: "List scheduled spends, optionally filtered by date range and status.",
  create_schedule: "Add a scheduled spend with category, amount, and scheduled date.",
  update_schedule: "Replace a scheduled spend's category, amount, and date.",
  dismiss_schedule: "Dismiss a scheduled spend.",
  delete_schedule: "Delete a scheduled spend.",
  list_goals: "List workspace savings goals, optionally including archived goals.",
  get_goal: "Read one goal and its current savings progress.",
  create_goal: "Create a savings goal with title, target amount, and due date at least one month away.",
  update_goal: "Edit a goal's title, description, amounts, due date, appearance, or archived state.",
  set_goal_strategy: "Regenerate the goal's savings strategy.",
  delete_goal: "Delete a goal.",
  list_invitations: "List pending workspace invitations; owner only.",
  invite_member: "Email a new editor or viewer invitation; owner only.",
  cancel_invitation: "Revoke a pending workspace invitation; owner only.",
  list_incoming_invitations: "List invitations addressed to the signed-in user for approved workspaces.",
  accept_incoming_invitation: "Accept an invitation addressed to the signed-in user for an approved workspace.",
  list_chat_threads: "List the user's Fina chat threads in approved workspaces, with optional archived filter and limit.",
  get_chat_thread: "Read one owned chat thread and its paged messages.",
  create_chat_thread: "Create or open a chat thread in workspaceId, which must be a workspace the signed-in user belongs to.",
  update_chat_thread: "Change the title of an owned chat thread.",
  mark_chat_thread_read: "Mark an owned chat thread as read.",
  delete_chat_thread: "Delete an owned chat thread.",
  send_chat_message: "Send text to an owned chat thread and receive Fina's answer; paid tier required.",
  consume_action_intent: "Apply a pending Fina action intent, optionally with edited field overrides.",
};

export function toolDescription(name: OperationName, method: string, path: string): string {
  return `${descriptions[name]} ${method} ${path}. The ordinary API enforces validation, membership, role, entitlement, and rate limits. ${method === "GET" ? "Requires mcp:read." : "Requires previously approved mcp:write access. This call does not prompt the user again."}`;
}

export function toolInputSchema(name: OperationName, path: string) {
  const fields: Record<string, ZodTypeAny> = {};
  const paramNames = [...path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map((match) => match[1]!);
  if (paramNames.length) {
    fields.params = z.object(Object.fromEntries(paramNames.map((key) => [key, z.string().min(1).max(200)])));
  }
  // POST /chat/threads selects a workspace through X-Workspace-Id rather than
  // the URL, so its tool must ask for that ID explicitly.
  if (name === "create_chat_thread") fields.workspaceId = z.string().min(1).max(200);
  if (queries[name]) fields.query = queries[name]!.optional();
  if (bodies[name]) fields.body = bodies[name]!;
  const schema = z.object(fields).strict();
  const jsonSchema = zodToJsonSchema(schema, { $refStrategy: "none" }) as Record<string, unknown>;
  return {
    "~standard": {
      version: 1 as const,
      vendor: "fina-zod3",
      validate: (value: unknown) => {
        const parsed = schema.safeParse(value);
        return parsed.success
          ? { value: parsed.data }
          : { issues: parsed.error.issues.map((issue) => ({ message: issue.message, path: issue.path })) };
      },
      jsonSchema: {
        input: () => jsonSchema,
        output: () => jsonSchema,
      },
    },
  };
}
