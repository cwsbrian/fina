import type { Metadata } from "next";
import React from "react";
import { STRIPE_PRICING, TIER_LIMITS } from "@fina/shared";
import { STORE_LINKS } from "../lib/store-links";
import styles from "./page.module.css";
import { RibbonMotion } from "./RibbonMotion.client";

const TITLE = "Fina — Your money, managed by your AI agent";
const DESCRIPTION =
  "Fina is a chat-first money companion. Your bank transactions come in through Plaid, and your own AI agent connects over MCP to manage them for you.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "Fina", title: TITLE, description: DESCRIPTION },
};

const MCP_URL = "https://api.withfina.com/mcp";

const NAV_LINKS = [
  { href: "#mcp", label: "MCP" },
  { href: "#plaid", label: "Plaid" },
  { href: "#app", label: "App" },
  { href: "#pricing", label: "Pricing" },
];

type Tone = "paper" | "mint" | "sun" | "navy" | "pine" | "sky" | "ink";

type Face = {
  tone: Tone;
  category: string;
  amount: string;
  note?: string;
  parts?: { label: string; amount: string }[];
};

type TxCard = { kind: "tx"; date: string; merchant: string; before: Face; after?: Face };
type BudgetState = { spent: string; limit: string; fill: number };
type BudgetCard = {
  kind: "budget";
  category: string;
  tone: Tone;
  before: BudgetState;
  after: BudgetState;
};
type ChatCard = { kind: "chat"; tone: Tone; who: string; text: string };
/** What the agent did or found, in plain words. */
type ResultCard = { kind: "result"; action: string; title: string; lines: string[] };
type AccountCard = { kind: "account"; tone: Tone; name: string; mask: string; balance: string };
type TagCard = { kind: "tag"; tone: Tone; word: string; detail: string };
type ScreenCard = {
  kind: "screen";
  shape: "phone" | "web";
  slot: string;
  src: string;
  alt: string;
};

type Card = (TxCard | BudgetCard | ChatCard | ResultCard | AccountCard | TagCard | ScreenCard) & {
  /** Kept in the smaller mobile ribbon. */
  small?: boolean;
};

// Demo data written for this page, no real accounts. The Costco purchase and the three budgets
// use the same numbers as the seeded December 2026 screenshots.
const CARDS: Card[] = [
  {
    kind: "tx",
    small: true,
    date: "Dec 18",
    merchant: "Costco",
    before: { tone: "paper", category: "Uncategorized", amount: "$148.76" },
    after: {
      tone: "mint",
      category: "Split in 2",
      amount: "$148.76",
      parts: [
        { label: "Groceries", amount: "$118.76" },
        { label: "Shopping", amount: "$30.00" },
      ],
    },
  },
  {
    kind: "screen",
    small: true,
    shape: "phone",
    slot: "chat",
    src: "/landing/app-mobile-chat.webp",
    alt: "Fina chat on iPhone answering a question about dining spending this month.",
  },
  {
    kind: "result",
    small: true,
    action: "Found",
    title: "Costco",
    lines: ["1 purchase", "$148.76"],
  },
  {
    kind: "tx",
    small: true,
    date: "Dec 17",
    merchant: "Loblaws",
    before: { tone: "mint", category: "Groceries", amount: "$86.42" },
  },
  {
    kind: "budget",
    small: true,
    category: "Dining",
    tone: "sun",
    before: { spent: "$233.65", limit: "$260", fill: 0.899 },
    after: { spent: "$233.65", limit: "$300", fill: 0.779 },
  },
  {
    kind: "screen",
    small: true,
    shape: "web",
    slot: "web",
    src: "/landing/app-web-home.webp",
    alt: "Fina web app home with December 2026 cashflow, recent activity and workspace settings.",
  },
  {
    kind: "tx",
    small: true,
    date: "Dec 16",
    merchant: "Netflix",
    before: { tone: "paper", category: "Uncategorized", amount: "$20.99" },
    after: {
      tone: "sky",
      category: "Subscriptions",
      amount: "$20.99",
      note: "Filed by your agent",
    },
  },
  {
    kind: "account",
    small: true,
    tone: "navy",
    name: "Chequing",
    mask: "4417",
    balance: "$2,184.20",
  },
  {
    kind: "chat",
    small: true,
    tone: "paper",
    who: "You, to your agent",
    text: "The Costco run was groceries, except $30 of gift wrap.",
  },
  {
    kind: "tx",
    small: true,
    date: "Dec 15",
    merchant: "Rent",
    before: { tone: "navy", category: "Housing", amount: "$1,850.00" },
  },
  {
    kind: "screen",
    small: true,
    shape: "phone",
    slot: "activity",
    src: "/landing/app-mobile-activity.webp",
    alt: "Fina activity screen on iPhone with transactions grouped by day and category.",
  },
  {
    kind: "result",
    small: true,
    action: "Split",
    title: "Costco",
    lines: ["Groceries $118.76", "Shopping $30.00"],
  },
  {
    kind: "tx",
    small: true,
    date: "Dec 15",
    merchant: "Payroll",
    before: { tone: "pine", category: "Income", amount: "+$1,630.00" },
  },
  {
    kind: "budget",
    small: true,
    category: "Groceries",
    tone: "mint",
    before: { spent: "$330.74", limit: "$480", fill: 0.689 },
    after: { spent: "$449.50", limit: "$480", fill: 0.936 },
  },
  {
    kind: "tx",
    small: true,
    date: "Dec 14",
    merchant: "Presto",
    before: { tone: "paper", category: "Uncategorized", amount: "$40.00" },
    after: { tone: "navy", category: "Transit", amount: "$40.00", note: "Filed by your agent" },
  },
  { kind: "tag", small: true, tone: "sun", word: "Dining", detail: "9 transactions" },
  {
    kind: "tx",
    date: "Dec 13",
    merchant: "Pai",
    before: { tone: "sun", category: "Dining", amount: "$64.20" },
  },
  {
    kind: "screen",
    shape: "phone",
    slot: "budget",
    src: "/landing/app-mobile-budget.webp",
    alt: "Fina budget screen on iPhone with a monthly total and a bar for each category.",
  },
  {
    kind: "chat",
    tone: "mint",
    who: "Your agent",
    text: "Done. Costco is split, and December dining is now $300.",
  },
  {
    kind: "tx",
    date: "Dec 12",
    merchant: "Hydro",
    before: { tone: "sky", category: "Utilities", amount: "$74.15" },
  },
  {
    kind: "result",
    action: "Budgets set",
    title: "December",
    lines: ["Dining $300", "Shopping $160"],
  },
  {
    kind: "budget",
    category: "Shopping",
    tone: "ink",
    before: { spent: "$106.50", limit: "$200", fill: 0.533 },
    after: { spent: "$136.50", limit: "$160", fill: 0.853 },
  },
  {
    kind: "screen",
    shape: "web",
    slot: "web-budget",
    src: "/landing/app-web-budget.webp",
    alt: "Fina web app budget with a progress bar for each category.",
  },
  {
    kind: "tx",
    date: "Dec 11",
    merchant: "IKEA",
    before: { tone: "ink", category: "Shopping", amount: "$76.50" },
  },
  { kind: "account", tone: "pine", name: "Visa", mask: "0926", balance: "$412.87" },
  { kind: "tag", tone: "mint", word: "Groceries", detail: "12 transactions" },
  {
    kind: "tx",
    date: "Dec 10",
    merchant: "Shoppers",
    before: { tone: "paper", category: "Health", amount: "$23.18" },
  },
  {
    kind: "screen",
    shape: "phone",
    slot: "home",
    src: "/landing/app-mobile-home.webp",
    alt: "Fina home screen on iPhone with this month's cashflow.",
  },
  {
    kind: "result",
    action: "Checked",
    title: "Groceries",
    lines: ["$449.50 of $480", "December"],
  },
  {
    kind: "tx",
    date: "Dec 9",
    merchant: "Farm Boy",
    before: { tone: "mint", category: "Groceries", amount: "$58.30" },
  },
  {
    kind: "tx",
    date: "Dec 8",
    merchant: "Bar Raval",
    before: { tone: "sun", category: "Dining", amount: "$47.25" },
  },
  {
    kind: "screen",
    shape: "web",
    slot: "web-analysis",
    src: "/landing/app-web-analysis.webp",
    alt: "Fina web app analysis with income, expenses and spending by category.",
  },
  {
    kind: "tx",
    date: "Dec 6",
    merchant: "Indigo",
    before: { tone: "ink", category: "Shopping", amount: "$30.00" },
  },
  { kind: "tag", tone: "navy", word: "Housing", detail: "1 transaction" },
  {
    kind: "tx",
    date: "Dec 5",
    merchant: "Bell",
    before: { tone: "sky", category: "Utilities", amount: "$65.00" },
  },
  {
    kind: "tx",
    date: "Dec 1",
    merchant: "Payroll",
    before: { tone: "pine", category: "Income", amount: "+$1,630.00" },
  },
];

// One step per card that comes forward on the ring, in the same order: the edited transactions
// first, then the budgets. The last one is not in the smaller mobile ribbon.
const AGENT_STEPS: { text: string; wideOnly?: boolean }[] = [
  { text: "Split the Costco purchase: Groceries $118.76, Shopping $30.00" },
  { text: "Filed Netflix under Subscriptions" },
  { text: "Filed Presto under Transit" },
  { text: "Raised the December dining budget to $300" },
  { text: "Checked groceries: $449.50 of $480 spent" },
  { text: "Lowered the shopping budget to $160", wideOnly: true },
];

const APP_POINTS = [
  { name: "Chat", body: "Ask about your spending and get the numbers behind the answer." },
  { name: "Activity", body: "Bank and manual transactions in one feed, grouped by day." },
  { name: "Budget", body: "A monthly total and a limit for each category." },
];

const PLANS = [
  {
    name: "Free",
    price: "$0",
    unit: "",
    items: ["Manual transactions", "Categories", "Workspace sharing"],
  },
  {
    name: "Pro",
    price: STRIPE_PRICING.pro.displayPrice,
    unit: "/mo CAD",
    items: [
      `Up to ${TIER_LIMITS.pro.plaidItems} connected banks`,
      "Full Fina chat",
      "Budgets and recurring spend",
    ],
  },
  {
    name: "Max",
    price: STRIPE_PRICING.max.displayPrice,
    unit: "/mo CAD",
    items: [`Up to ${TIER_LIMITS.max.plaidItems} connected banks`, "Expanded AI usage"],
  },
];

const SECURITY_FACTS = [
  "You sign in to your bank in Plaid's own window. Fina does not see your bank login.",
  "Fina asks Plaid for accounts, balances and transactions. It does not ask for the ability to move money.",
  "Remove a bank connection in settings and Fina removes it at Plaid too.",
  "An agent signs in with OAuth and gets the same role, plan and rate-limit checks as the app.",
  "Agents cannot link or manage bank connections, change billing, delete your account or sign up for you.",
];

function FaceView({ card, face, layer }: { card: TxCard; face: Face; layer: "before" | "after" }) {
  return (
    <div className={styles.face} data-tone={face.tone} data-layer={layer}>
      <div className={styles.txTop}>
        <span>{card.date}</span>
        <span>{face.category}</span>
      </div>
      <p className={styles.txMerchant}>{card.merchant}</p>
      {face.parts ? (
        <ul className={styles.txParts}>
          {face.parts.map((part) => (
            <li key={part.label}>
              <span>{part.label}</span>
              <span>{part.amount}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {face.note ? <p className={styles.txNote}>{face.note}</p> : null}
      <p className={styles.txAmount}>{face.amount}</p>
    </div>
  );
}

function BudgetView({
  card,
  state,
  layer,
}: {
  card: BudgetCard;
  state: BudgetState;
  layer: "before" | "after";
}) {
  return (
    <div className={styles.face} data-tone={card.tone} data-layer={layer}>
      <div className={styles.txTop}>
        <span>Budget</span>
        <span>December</span>
      </div>
      <p className={styles.txMerchant}>{card.category}</p>
      <div className={styles.bar}>
        <span style={{ width: `${Math.round(state.fill * 100)}%` }} />
      </div>
      <p className={styles.budgetOf}>of {state.limit}</p>
      <p className={styles.txAmount}>{state.spent}</p>
    </div>
  );
}

function CardView({ card }: { card: Card }) {
  switch (card.kind) {
    case "tx":
      return (
        <>
          <FaceView card={card} face={card.before} layer="before" />
          {card.after ? <FaceView card={card} face={card.after} layer="after" /> : null}
        </>
      );
    case "budget":
      return (
        <>
          <BudgetView card={card} state={card.before} layer="before" />
          <BudgetView card={card} state={card.after} layer="after" />
        </>
      );
    case "chat":
      return (
        <div className={styles.face} data-tone={card.tone}>
          <div className={styles.txTop}>
            <span>{card.who}</span>
          </div>
          <p className={styles.chatText}>{card.text}</p>
        </div>
      );
    case "result":
      return (
        <div className={styles.face} data-tone="ink">
          <div className={styles.txTop}>
            <span>Your agent</span>
            <span>{card.action}</span>
          </div>
          <p className={styles.resultTitle}>{card.title}</p>
          <ul className={styles.resultLines}>
            {card.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      );
    case "account":
      return (
        <div className={styles.face} data-tone={card.tone}>
          <div className={styles.txTop}>
            <span>Connected through Plaid</span>
          </div>
          <p className={styles.txMerchant}>{card.name}</p>
          <p className={styles.budgetOf}>ending {card.mask} (example)</p>
          <p className={styles.txAmount}>{card.balance}</p>
        </div>
      );
    case "tag":
      return (
        <div className={styles.face} data-tone={card.tone}>
          <div className={styles.txTop}>
            <span>Category</span>
          </div>
          <p className={styles.tagWord}>{card.word}</p>
          <p className={styles.budgetOf}>{card.detail}</p>
        </div>
      );
    case "screen":
      return <img src={card.src} alt="" loading="eager" decoding="async" />;
  }
}

/** The colour of a card's back, so the ribbon keeps its colour from behind. */
function cardTone(card: Card): Tone {
  switch (card.kind) {
    case "tx":
      return card.before.tone;
    case "result":
      return "ink";
    case "screen":
      return "paper";
    default:
      return card.tone;
  }
}

function StoreLinks({ className }: { className?: string | undefined }) {
  const links = STORE_LINKS.map((link) => (
    <a key={link.store} href={link.href} target="_blank" rel="noopener noreferrer">
      {link.label}
    </a>
  ));
  return className ? <p className={className}>{links}</p> : <>{links}</>;
}

export default function Landing() {
  return (
    <RibbonMotion className={styles.page}>
      <div className={styles.loader} data-loader aria-hidden="true">
        <span className={styles.loaderMark}>Fina</span>
        <span className={styles.loaderCount} data-loader-count>
          0
        </span>
      </div>

      <header className={styles.nav}>
        <a className={styles.logo} href="#top">
          Fina
        </a>
        <nav className={styles.navLinks} aria-label="Sections">
          {NAV_LINKS.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        <div className={styles.navActions}>
          <a className={styles.button} href="/sign-up">
            Get started
          </a>
        </div>
      </header>

      <main>
        <section className={`${styles.beat} ${styles.hero}`} id="top" data-f="scatter">
          <div className={styles.copy}>
            <h1 className={styles.h1}>
              Your money,
              <br />
              managed by
              <br />
              your AI agent
            </h1>
            <div className={styles.heroText}>
              <p>
                Fina is a chat-first money companion. Your bank transactions come in through Plaid.
              </p>
              <p>
                AI agents such as Dots, Muse and Duet connect over MCP and manage those transactions
                for you.
              </p>
            </div>
            <div className={styles.actions}>
              <a className={styles.button} href="/sign-up">
                Get started
              </a>
              <a className={styles.textLink} href="#mcp">
                How MCP works
              </a>
            </div>
            <p className={styles.fine}>
              New accounts start with a 30-day Pro trial. No card needed. Bank connections are part
              of Pro and Max.
            </p>
          </div>
        </section>

        <div className={styles.stage} data-stage aria-hidden="true">
          <div className={styles.space} data-space>
            {CARDS.map((card, index) => (
              <div
                key={index}
                className={styles.card}
                data-card
                data-kind={card.kind}
                data-tone={cardTone(card)}
                data-shape={card.kind === "screen" ? card.shape : undefined}
                data-slot={card.kind === "screen" ? card.slot : undefined}
                data-change={
                  (card.kind === "tx" && card.after) || card.kind === "budget" ? "" : undefined
                }
                data-small={card.small ? "" : undefined}
              >
                <CardView card={card} />
              </div>
            ))}
          </div>
        </div>

        <section className={styles.beat} id="plaid" data-f="stream">
          <div className={styles.copy}>
            <h2 className={styles.h2}>
              Your bank transactions
              <br />
              arrive through Plaid
            </h2>
            <div className={styles.cols}>
              <p>
                You sign in to your bank in Plaid&apos;s own window, so Fina does not see your bank
                login. Fina asks Plaid for accounts, balances and transactions.
              </p>
              <p>
                New transactions land in one feed. Remove a connection in settings and Fina removes
                it at Plaid too.
              </p>
            </div>
            <p className={styles.fine}>
              Linking a bank happens in the Fina app. Agents cannot link or manage bank connections
              over MCP.
            </p>
          </div>
        </section>

        <section className={styles.beat} id="mcp" data-f="ring">
          <div className={styles.copy}>
            <div className={styles.panel}>
              <h2 className={styles.h2}>
                Then your agent
                <br />
                manages them
                <br />
                over MCP
              </h2>
              <p className={styles.lede}>
                AI agents such as Dots, Muse and Duet connect to Fina over MCP and manage your
                transactions and budgets for you.
              </p>
              <ol className={styles.steps}>
                {AGENT_STEPS.map((step) => (
                  <li key={step.text} data-log data-wide-only={step.wideOnly ? "" : undefined}>
                    <span>{step.text}</span>
                  </li>
                ))}
              </ol>
              <p className={styles.connect}>
                <strong>How to connect</strong> Add <code className={styles.url}>{MCP_URL}</code> to
                your agent as a remote MCP server, then sign in to your existing Fina account and
                approve access.
              </p>
              <p className={styles.fine}>
                Agents get the same role, plan and rate-limit checks as the app. They cannot change
                billing or delete your account.
              </p>
            </div>
          </div>
        </section>

        <section className={styles.beat} id="app" data-f="wall" data-side="right">
          <div className={styles.copy}>
            <h2 className={styles.h2}>
              And the app
              <br />
              is there when
              <br />
              you want to look
            </h2>
            <div className={styles.cols}>
              <p>
                Everything your agent changes shows up in Fina on your phone and on the web, on the
                same data.
              </p>
            </div>
          </div>
        </section>

        <section className={styles.beat} data-f="screens" data-side="right" data-narrow>
          <div className={styles.copy}>
            <ul className={styles.points}>
              {APP_POINTS.map((point) => (
                <li key={point.name}>
                  <h3>{point.name}</h3>
                  <p>{point.body}</p>
                </li>
              ))}
            </ul>
          </div>
          <div className={styles.staticShots}>
            <img
              src="/landing/app-web-home.webp"
              alt="Fina web app home with December 2026 cashflow, recent activity and workspace settings."
              loading="lazy"
            />
            <img
              src="/landing/app-mobile-chat.webp"
              alt="Fina chat on iPhone answering a question about dining spending this month."
              loading="lazy"
            />
            <img
              src="/landing/app-mobile-activity.webp"
              alt="Fina activity screen on iPhone with transactions grouped by day and category."
              loading="lazy"
            />
          </div>
        </section>

        <section className={styles.plain} id="pricing" data-f="away">
          <div className={styles.plainHead}>
            <h2 className={styles.h2}>Pricing</h2>
            <p>Every new account starts with 30 days of Pro. No card needed.</p>
          </div>
          <table className={styles.plans}>
            <tbody>
              {PLANS.map((plan) => (
                <tr key={plan.name}>
                  <th scope="row">{plan.name}</th>
                  <td className={styles.price}>
                    {plan.price}
                    {plan.unit ? <span>{plan.unit}</span> : null}
                  </td>
                  <td>{plan.items.join(". ")}.</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className={styles.plainHead} id="security">
            <h2 className={styles.h2}>What Fina can and cannot do</h2>
          </div>
          <ul className={styles.facts}>
            {SECURITY_FACTS.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
        </section>

        <section className={`${styles.beat} ${styles.closing}`} id="start" data-f="scatter">
          <div className={styles.copy}>
            <h2 className={styles.h1}>
              Start with Fina.
              <br />
              Bring your agent.
            </h2>
            <div className={styles.heroText}>
              <p>
                Create an account, connect your bank through Plaid, then add Fina to Dots, Muse,
                Duet or any agent that supports remote MCP.
              </p>
            </div>
            <div className={styles.actions}>
              <a className={styles.button} href="/sign-up">
                Get started
              </a>
            </div>
            <StoreLinks className={styles.stores} />
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <p>
          Fina is not a bank and does not give investment, tax or legal advice. Dots, Muse and Duet
          are products of their respective owners; Fina is not affiliated with or endorsed by them.
          Card and feed examples on this page use demo data.
        </p>
        <div className={styles.footerLinks}>
          <span>© Fina 2026</span>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href="/security">Security</a>
          <StoreLinks />
        </div>
      </footer>
    </RibbonMotion>
  );
}
