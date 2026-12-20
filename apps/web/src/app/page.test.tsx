import React from "react";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { STRIPE_PRICING, TIER_LIMITS } from "@fina/shared";
import { STORE_LINKS } from "../lib/store-links";
import Landing, { metadata } from "./page";

const html = renderToStaticMarkup(<Landing />);
const publicDir = join(process.cwd(), "public");

function attributeValues(tag: string, attribute: string): string[] {
  const tags = html.match(new RegExp(`<${tag}\\b[^>]*>`, "g")) ?? [];
  return tags
    .map((source) => new RegExp(`${attribute}="([^"]*)"`).exec(source)?.[1])
    .filter((value): value is string => value !== undefined);
}

describe("Landing", () => {
  it("renders the story in order", () => {
    expect(metadata.title).toContain("AI agent");
    expect(metadata.openGraph).toMatchObject({
      title: metadata.title,
      description: metadata.description,
    });
    const order = ['id="top"', 'id="plaid"', 'id="mcp"', 'id="app"', 'id="pricing"', 'id="start"'];
    const positions = order.map((marker) => html.indexOf(marker));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("leads with the agent story and names MCP in the hero", () => {
    const hero = html.slice(html.indexOf('id="top"'), html.indexOf("data-stage"));
    expect(hero).toContain("managed by");
    expect(hero).toContain("MCP");
    expect(hero).toContain("chat-first money companion");
    expect(hero).toContain("Dots, Muse and Duet");
  });

  it("is a launched product with one call to action, sign up", () => {
    const hrefs = attributeValues("a", "href");
    expect(hrefs.filter((href) => href === "/sign-up").length).toBeGreaterThanOrEqual(3);
    expect(hrefs).not.toContain("/sign-in");
    expect(html).not.toContain(">Sign in<");
    expect(html).not.toContain("<form");
    expect(html).not.toMatch(/waitlist|early access|coming soon/i);
  });

  it("links to both store listings in the closing section and the footer", () => {
    const expected = [
      "https://apps.apple.com/app/id6778169653",
      "https://play.google.com/store/apps/details?id=com.withfina.app",
    ];
    expect(STORE_LINKS.map((link) => link.href)).toEqual(expected);
    const closing = html.slice(html.indexOf('id="start"'), html.indexOf("<footer"));
    const footer = html.slice(html.indexOf("<footer"));
    for (const href of expected) {
      const escaped = href.replace("&", "&amp;");
      expect(closing).toContain(`href="${escaped}"`);
      expect(footer).toContain(`href="${escaped}"`);
    }
    expect(html).toContain("Download on the App Store");
    expect(html).toContain("Get it on Google Play");
    const storeTags = (html.match(/<a\b[^>]*>/g) ?? []).filter((tag) =>
      /apps\.apple|play\.google/.test(tag),
    );
    expect(storeTags).toHaveLength(4);
    for (const tag of storeTags) {
      expect(tag).toContain('target="_blank"');
      expect(tag).toContain('rel="noopener noreferrer"');
    }
  });

  it("keeps every in-page link pointing at a real section", () => {
    const ids = new Set(attributeValues("[a-z0-9]+", "id"));
    for (const href of attributeValues("a", "href").filter((value) => value.startsWith("#"))) {
      expect(ids.has(href.slice(1)), href).toBe(true);
    }
  });

  it("states the MCP and Plaid facts without overclaiming", () => {
    expect(html).toContain("https://api.withfina.com/mcp");
    expect(html).toContain("remote MCP server");
    expect(html).toContain("existing Fina account");
    expect(html).toContain("role, plan and rate-limit checks");
    expect(html).toContain("cannot link or manage bank connections");
    expect(html).toContain("not affiliated with or endorsed by");
    expect(html).not.toMatch(/official partner|certified|built into|powered by|bank-grade/i);
    expect(html).not.toMatch(/rated|reviews|trusted by|users love/i);
  });

  it("tells the MCP section in plain steps, with no tool names", () => {
    const start = html.indexOf('id="mcp"');
    const section = html.slice(start, html.indexOf('id="app"'));
    expect(section).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
    const steps = section.match(/<li data-log[^>]*>.*?<\/li>/g) ?? [];
    expect(steps).toHaveLength(6);
    // Same order as the cards that come forward: edited transactions, then budgets.
    ["Costco", "Netflix", "Presto", "dining", "groceries", "shopping"].forEach((word, index) => {
      expect(steps[index]).toContain(word);
    });
    // The agents are named once, in the intro sentence, and never in a step.
    for (const step of steps) expect(step).not.toMatch(/Dots|Muse|Duet/);
    expect(section.match(/Dots|Muse|Duet/g)).toEqual(["Dots", "Muse", "Duet"]);
    expect(steps.filter((step) => step.includes("data-wide-only"))).toHaveLength(1);
    expect(section).toContain("How to connect");
    expect(section).toContain("https://api.withfina.com/mcp");
  });

  it("shows no tool name, argument text or tool-call label anywhere in the page copy", () => {
    // Visible words plus image alt text and aria labels, without markup and class names.
    const labels = [
      ...attributeValues("[a-z0-9]+", "alt"),
      ...attributeValues("[a-z0-9]+", "aria-label"),
    ];
    const copy = `${html.replace(/<[^>]*>/g, " ")} ${labels.join(" ")}`;
    expect(copy).not.toMatch(/\b[a-z]+(?:_[a-z]+)+\b/);
    expect(copy).not.toMatch(/tool call|yearMonth|allocations|\b[a-z]+[A-Z][a-z]+:|\bq:/);
    // Key: "value" pairs, as in a tool's arguments.
    expect(copy.replace(/&quot;/g, '"')).not.toMatch(/\w+:\s*"/);
    expect(copy).toContain("Filed by your agent");
  });

  it("takes prices and bank limits from @fina/shared", () => {
    expect(html).toContain(STRIPE_PRICING.pro.displayPrice);
    expect(html).toContain(STRIPE_PRICING.max.displayPrice);
    expect(html).toContain(`Up to ${TIER_LIMITS.pro.plaidItems} connected banks`);
    expect(html).toContain(`Up to ${TIER_LIMITS.max.plaidItems} connected banks`);
    expect(html).toContain("Bank connections are part of Pro and Max");
  });

  it("uses images that exist and builds the ribbon from cards", () => {
    const sources = attributeValues("img", "src");
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(existsSync(join(publicDir, source)), source).toBe(true);
    expect((html.match(/data-card/g) ?? []).length).toBeGreaterThanOrEqual(30);
  });

  it("keeps motion behind the reduced-motion check and cleans up", () => {
    const source = readFileSync(join(process.cwd(), "src/app/RibbonMotion.client.tsx"), "utf8");
    expect(source).toContain("(prefers-reduced-motion: no-preference)");
    expect(source).toContain("mm.revert()");
    expect(source).not.toMatch(/pin:\s*true/);
  });
});
