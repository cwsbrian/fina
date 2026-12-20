"use client";

import React, { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(useGSAP, ScrollTrigger);

type RibbonMotionProps = {
  children: React.ReactNode;
  className: string | undefined;
};

/** Where one card sits in one formation. Positions are px from the viewport centre. */
type Pose = {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  /** Multiplier on the card's ribbon size, or an absolute scale when `abs` is set. */
  s: number;
  abs: boolean;
  o: number;
};

type CardInfo = {
  el: HTMLElement;
  after: HTMLElement | null;
  slot: string | null;
  changes: boolean;
  kind: string;
  /** The card's slot on the ring, in degrees. Edited cards are spaced evenly round it. */
  ringAngle: number;
  /** Row of the agent log this card's edit belongs to. Row 0 turns into row 1 once the edit starts. */
  logLine: number;
  /** Scale that fits the card's own size into the ribbon's poster box. */
  fit: number;
  w: number;
  h: number;
  last: string;
  lastBack: boolean;
  lastAfter: number;
};

type View = {
  max: number;
  vw: number;
  vh: number;
  wide: boolean;
  unit: number;
  time: number;
  /** Progress through the MCP section, and the stretch of it where the copy is pinned. */
  mcp: number;
  mcpA: number;
  mcpB: number;
  /** Right edge of the copy in the scatter section being drawn, in viewport pixels. */
  textRight: number;
  /** Ring slot of the last edited card. */
  lastAngle: number;
  /** The edited card that is out in front right now: who, where its slot is, how far out. */
  liftCard: CardInfo | null;
  liftTheta: number;
  liftE: number;
};

type Formation = (i: number, n: number, u: number, card: CardInfo, view: View) => Pose;

const POSTER_W = 220;
const POSTER_H = 290;
const PERSPECTIVE = 1500;
const RAD = Math.PI / 180;
/** Clear space kept between the copy and the nearest scattered card, and a tilted card's reach. */
const SCATTER_GAP = 100;
const SCATTER_REACH = 105;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => v * v * (3 - 2 * v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Stable pseudo-random number in [0, 1) for card `i` and channel `k`. */
function rand(i: number, k: number) {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

const pose = (p: Partial<Pose>): Pose => ({
  x: 0,
  y: 0,
  z: 0,
  rx: 0,
  ry: 0,
  rz: 0,
  s: 1,
  abs: false,
  o: 1,
  ...p,
});

/** Loose field of cards beside the headline. Targets are in screen space, then pushed out by depth. */
/** Where card `i` of `n` sits across the scatter, 0 for the leftmost card and 1 for the rightmost. */
const acrossCache = new Map<number, number[]>();
function across(i: number, n: number) {
  let list = acrossCache.get(n);
  if (!list) {
    const raw = Array.from({ length: n }, (_, k) => rand(k, 1));
    const min = Math.min(...raw);
    const max = Math.max(...raw);
    list = raw.map((v) => (v - min) / (max - min || 1));
    acrossCache.set(n, list);
  }
  return list[i] ?? 0;
}

const scatter: Formation = (i, n, u, _card, { vw, vh, wide, unit, time, textRight }) => {
  const a = rand(i, 1);
  const b = rand(i, 2);
  const c = rand(i, 3);
  const z = wide ? -1700 + c * 1500 : -1300 + c * 900;
  const depth = (PERSPECTIVE - z) / PERSPECTIVE;
  // On wide screens the cards grow and the field reaches left to just short of the copy, so
  // there is no empty band between the two. `reach` is how far a tilted card can stick out.
  const grow = wide ? Math.min(Math.max(vw / 1440, 1), 1.5) : 1;
  const reach = (SCATTER_REACH * unit * grow) / depth;
  const left = Math.min(textRight + SCATTER_GAP + reach - vw / 2, 0.14 * vw);
  const sx = wide ? mix(left, 0.49 * vw, across(i, n)) : (a - 0.5) * 0.95 * vw;
  const sy = wide ? (b - 0.46) * 0.92 * vh : (-0.43 + b * 0.4) * vh;
  return pose({
    x: sx * depth,
    y: (sy - (u - 0.5) * vh * (0.2 + c * 0.75)) * depth + Math.sin(time * 0.4 + i * 1.7) * 9,
    z,
    rx: (b - 0.5) * 64 + Math.sin(time * 0.5 + i) * 5,
    ry: (a - 0.5) * 90 + Math.cos(time * 0.35 + i * 0.6) * 6,
    rz: (c - 0.5) * 54,
    s: grow,
  });
};

/** Cards curve in from depth and stack into a feed, one row each. */
const stream: Formation = (i, n, u, _card, { vw, vh, wide, unit }) => {
  const cx = wide ? 0.2 * vw : 0;
  const head = wide ? 0.3 * vh : -0.15 * vh;
  const step = 86 * unit;
  const p = i - u * (n + 7) + 2;
  if (p <= 0) {
    const k = -p;
    return pose({
      x: cx,
      y: head - k * step,
      z: -k * 3,
      ry: -14,
      o: clamp01(1 - (k - (wide ? 6.5 : 3.2)) / 1.5),
    });
  }
  const a = Math.min(p / 9, 1);
  const e = a * a;
  return pose({
    x: cx + e * 0.52 * vw,
    y: head + (a * 0.16 * vh + e * 0.22 * vh) * (wide ? 1 : -1),
    z: -e * 1500,
    rx: a * 24,
    ry: -14 - a * 72,
    rz: a * 18,
    o: clamp01((1 - a) * 4),
  });
};

/** Degrees of ring turn, either side of the front, over which an edited card is out of its slot. */
const LIFT_WINDOW = 28;

/** How far the ring has turned. The first edited card reaches the front just after the section
    settles and the last one just before the copy lets go. */
const ringTurn = (u: number, view: View) =>
  mix(
    -LIFT_WINDOW - 4,
    view.lastAngle + LIFT_WINDOW + 4,
    (u - view.mcpA) / (view.mcpB - view.mcpA || 1),
  );

/** 0 to 1 and back as an edited card's slot passes the front, with a short hold in the middle. */
const liftAmount = (phi: number) => smooth(clamp01((1 - Math.abs(phi) / LIFT_WINDOW) * 1.35));

const wrapDeg = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** The ribbon coils into a turning ring. A card the agent edits slides out of its slot to the
    front, in the ring's own tilted space, and its neighbours part to let it through. */
const ring: Formation = (_i, _n, u, card, view) => {
  const { vw, vh, wide, unit } = view;
  const radius = (wide ? 390 : 300) * unit;
  const phi = card.ringAngle - ringTurn(u, view);
  const lift = card.changes ? liftAmount(phi) : 0;
  let theta = phi;
  if (view.liftE > 0 && view.liftCard !== card) {
    const gap = wrapDeg(phi - view.liftTheta);
    theta += view.liftE * 11 * Math.sign(gap) * Math.exp(-((gap / 22) ** 2));
  }
  const tilt = -13 * RAD;
  const x0 = mix(Math.sin(theta * RAD) * radius, Math.sin(theta * RAD) * radius * 0.3, lift);
  const z0 = mix(Math.cos(theta * RAD) * radius - radius - 80, 150 * unit, lift);
  const y0 = mix((card.ringAngle / 360 - 0.5) * 70 * unit, -8 * unit, lift);
  const z = y0 * Math.sin(tilt) + z0 * Math.cos(tilt);
  // Out in front the card is shown at its own size, never scaled up, so its text stays sharp.
  const frontSize =
    (wide ? Math.min(unit, 1) : 0.62 * Math.min(1, vh / 844)) * ((PERSPECTIVE - z) / PERSPECTIVE);
  return pose({
    x: (wide ? 0.25 * vw : 0) + x0,
    y: (wide ? 0.02 * vh : -0.235 * vh) + y0 * Math.cos(tilt) - z0 * Math.sin(tilt),
    z,
    rx: mix(-13, -5, lift),
    ry: mix(theta + 68, theta * 0.3, lift),
    s: mix(card.fit * unit, frontSize, lift),
    abs: true,
  });
};

/** The ring flattens into a tilted wall. */
const wall: Formation = (i, n, u, _card, { vw, vh, wide, unit }) => {
  const cols = wide ? 6 : 4;
  const rows = Math.ceil(n / cols);
  const px = ((i % cols) - (cols - 1) / 2) * 246 * unit;
  const py = (Math.floor(i / cols) - (rows - 1) / 2) * 316 * unit + (0.5 - u) * 620 * unit;
  const rx = 54 * RAD;
  const rz = -32 * RAD;
  const y1 = px * Math.sin(rz) + py * Math.cos(rz);
  return pose({
    x: (wide ? -0.24 * vw : 0) + px * Math.cos(rz) - py * Math.sin(rz),
    y: (wide ? 0 : -0.2 * vh) + y1 * Math.cos(rx),
    z: y1 * Math.sin(rx) - 260,
    rx: 54,
    rz: -32,
  });
};

/** App screens come forward, flat and large; the rest of the wall drops back. */
const screens: Formation = (i, n, u, card, view) => {
  const { vw, vh, wide } = view;
  const drift = 0.5 - u;
  if (card.slot === "web") {
    return pose({
      x: wide ? -0.23 * vw : 0,
      y: (wide ? -0.03 : -0.3) * vh + drift * 50,
      z: 0,
      s: ((wide ? 0.5 : 0.9) * vw) / card.w,
      abs: true,
    });
  }
  if (card.slot === "chat" || card.slot === "activity") {
    const first = card.slot === "chat";
    const height = (wide ? 0.6 : 0.36) * vh;
    return pose({
      x: wide ? (first ? 0.02 : 0.165) * vw : (first ? -0.22 : 0.22) * vw,
      y: (wide ? (first ? 0.09 : 0.02) : first ? -0.12 : -0.09) * vh + drift * (first ? 190 : 110),
      z: first ? 160 : 90,
      s: height / card.h,
      abs: true,
    });
  }
  const back = wall(i, n, u, card, view);
  return { ...back, z: back.z - 700, o: 0 };
};

/** Cards lift out of the way of the plain sections. */
const away: Formation = (i, n, u, card, view) => {
  const from = scatter(i + 40, n, u, card, view);
  return { ...from, y: from.y - view.vh * 1.5, o: 0 };
};

/** Right edge of the text and buttons in a section, in viewport pixels. */
function textRightOf(section: HTMLElement) {
  let right = 0;
  const range = document.createRange();
  section.querySelectorAll<HTMLElement>("h1, h2, p, a").forEach((el) => {
    range.selectNodeContents(el);
    for (const rect of Array.from(range.getClientRects())) right = Math.max(right, rect.right);
    if (el.tagName === "A") right = Math.max(right, el.getBoundingClientRect().right);
  });
  return right;
}

const pile: Formation = (i, _n, _u, _card, { vw, wide }) =>
  pose({
    x: wide ? 0.18 * vw : 0,
    y: 40,
    z: -900 - i * 6,
    rx: 20,
    ry: (rand(i, 4) - 0.5) * 160,
    rz: (rand(i, 5) - 0.5) * 80,
    s: 0.5,
    o: 0,
  });

const FORMATIONS: Record<string, Formation> = { scatter, stream, ring, wall, screens, away };

function blend(a: Pose, b: Pose, t: number, card: CardInfo, unit: number): Pose {
  const sa = a.abs ? a.s : a.s * card.fit * unit;
  const sb = b.abs ? b.s : b.s * card.fit * unit;
  return {
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    z: mix(a.z, b.z, t),
    rx: mix(a.rx, b.rx, t),
    ry: mix(a.ry, b.ry, t),
    rz: mix(a.rz, b.rz, t),
    s: mix(sa, sb, t),
    abs: true,
    o: mix(a.o, b.o, t),
  };
}

export function RibbonMotion({ children, className }: RibbonMotionProps) {
  const rootRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const root = rootRef.current;
      if (!root) return;
      ScrollTrigger.config({ ignoreMobileResize: true });
      const mm = gsap.matchMedia();

      mm.add("(prefers-reduced-motion: no-preference)", () => {
        root.dataset.motion = "on";
        const wideQuery = window.matchMedia("(min-width: 900px)");
        const beats = Array.from(root.querySelectorAll<HTMLElement>("[data-f]"));
        const logLines = Array.from(root.querySelectorAll<HTMLElement>("[data-log]"));
        const loader = root.querySelector<HTMLElement>("[data-loader]");
        const counter = root.querySelector<HTMLElement>("[data-loader-count]");
        const mcpIndex = beats.findIndex((beat) => beat.dataset.f === "ring");

        let cards: CardInfo[] = [];
        let spans: { top: number; height: number; form: Formation; textRight: number }[] = [];
        const state = { p: 0, intro: 0 };
        const view: View = {
          max: 0,
          vw: 0,
          vh: 0,
          wide: true,
          unit: 1,
          time: 0,
          mcp: 0,
          mcpA: 0.2,
          mcpB: 0.8,
          textRight: 0,
          lastAngle: 300,
          liftCard: null,
          liftTheta: 0,
          liftE: 0,
        };

        const measure = () => {
          view.max = ScrollTrigger.maxScroll(window);
          view.vw = window.innerWidth;
          view.vh = window.innerHeight;
          view.wide = wideQuery.matches;
          view.unit = view.wide ? Math.min(Math.max(view.vh / 900, 0.72), 1) : 0.58;
          cards = Array.from(root.querySelectorAll<HTMLElement>("[data-card]"))
            .filter((el) => view.wide || el.dataset.small !== undefined)
            .map((el) => {
              const w = el.offsetWidth || POSTER_W;
              const h = el.offsetHeight || POSTER_H;
              return {
                el,
                after: el.querySelector<HTMLElement>('[data-layer="after"]'),
                slot: el.dataset.slot ?? null,
                changes: el.dataset.change !== undefined,
                kind: el.dataset.kind ?? "",
                ringAngle: 0,
                logLine: 0,
                fit: Math.min(POSTER_W / w, POSTER_H / h),
                w,
                h,
                last: "",
                lastBack: false,
                lastAfter: -1,
              };
            });
          // Edited cards get evenly spaced ring slots, so only one is ever out in front.
          const total = cards.length;
          const edited = cards
            .filter((card) => card.changes)
            .sort((a, b) => Number(a.kind !== "tx") - Number(b.kind !== "tx"));
          const taken = new Set<number>();
          edited.forEach((card, index) => {
            const slot = Math.round((index * total) / edited.length);
            card.ringAngle = (slot / total) * 360;
            card.logLine = index;
            taken.add(slot);
          });
          let free = 0;
          for (const card of cards) {
            if (card.changes) continue;
            while (taken.has(free)) free++;
            card.ringAngle = (free / total) * 360;
            free++;
          }
          view.lastAngle = Math.max(0, ...edited.map((card) => card.ringAngle));
          const scrollY = window.scrollY;
          spans = beats.map((beat) => {
            const rect = beat.getBoundingClientRect();
            return {
              top: rect.top + scrollY,
              height: rect.height,
              form: FORMATIONS[beat.dataset.f ?? ""] ?? scatter,
              textRight: beat.dataset.f === "scatter" ? textRightOf(beat) : 0,
            };
          });
          const mcpSpan = spans[mcpIndex];
          if (mcpSpan) {
            view.mcpA = view.vh / (mcpSpan.height + view.vh);
            view.mcpB = mcpSpan.height / (mcpSpan.height + view.vh);
          }
        };

        const local = (index: number, y: number) => {
          const span = spans[index];
          if (!span) return 0;
          return clamp01((y - (span.top - view.vh)) / (span.height + view.vh));
        };

        const render = (time: number) => {
          if (!spans.length || !cards.length) return;
          view.time = time;
          const y = state.p * view.max;
          // The newest section that has started to enter owns the formation.
          let current = 0;
          let weight = 1;
          for (let k = 1; k < spans.length; k++) {
            const span = spans[k];
            if (!span) continue;
            const w = (y + view.vh * 0.85 - span.top) / (view.vh * 0.7);
            if (w > 0) {
              current = k;
              weight = Math.min(w, 1);
            }
          }
          const from = spans[Math.max(current - 1, 0)];
          const to = spans[current];
          if (!from || !to) return;
          const uFrom = local(Math.max(current - 1, 0), y);
          const uTo = local(current, y);
          view.mcp = mcpIndex < 0 ? 0 : local(mcpIndex, y);
          const n = cards.length;
          const turn = ringTurn(view.mcp, view);
          view.liftCard = null;
          view.liftE = 0;
          // The step that belongs to the card out in front. Between cards the last finished
          // edit keeps its step, so exactly one step is marked from the first edit on.
          let passedLine = -1;
          let lastPassed = -Infinity;
          for (const card of cards) {
            if (!card.changes) continue;
            const phi = card.ringAngle - turn;
            const lift = liftAmount(phi);
            if (lift > view.liftE) {
              view.liftCard = card;
              view.liftE = lift;
              view.liftTheta = phi;
            }
            if (phi < 0 && phi > lastPassed) {
              lastPassed = phi;
              passedLine = card.logLine;
            }
          }
          const activeLine = view.liftCard ? view.liftCard.logLine : passedLine;

          for (let i = 0; i < n; i++) {
            const card = cards[i];
            if (!card) continue;
            // Cards leave for the next formation one after another, like a ribbon.
            const t = smooth(clamp01(weight * 1.6 - (i / n) * 0.6));
            view.textRight = from.textRight;
            const a = from.form(i, n, uFrom, card, view);
            view.textRight = to.textRight;
            const b = current === 0 ? a : to.form(i, n, uTo, card, view);
            let out = blend(a, b, current === 0 ? 0 : t, card, view.unit);
            if (state.intro < 1) {
              const it = smooth(clamp01(state.intro * 1.5 - (i / n) * 0.5));
              out = blend(pile(i, n, 0, card, view), out, it, card, view.unit);
            }
            const transform =
              `translate(-50%, -50%) translate3d(${out.x.toFixed(1)}px, ${out.y.toFixed(1)}px, ${out.z.toFixed(1)}px) ` +
              `rotateX(${out.rx.toFixed(2)}deg) rotateY(${out.ry.toFixed(2)}deg) rotateZ(${out.rz.toFixed(2)}deg) ` +
              `scale(${out.s.toFixed(4)})`;
            const visible = out.o > 0.01;
            const next = visible ? `${transform}|${out.o.toFixed(2)}` : "hidden";
            if (next !== card.last) {
              card.last = next;
              card.el.style.visibility = visible ? "visible" : "hidden";
              if (visible) {
                card.el.style.transform = transform;
                card.el.style.opacity = out.o > 0.995 ? "" : out.o.toFixed(2);
              }
            }
            // Seen from behind, a card is a plain coloured plate instead of mirrored text.
            const rxr = out.rx * RAD;
            const ryr = out.ry * RAD;
            const back =
              Math.sin(ryr) * -out.x +
                -Math.sin(rxr) * Math.cos(ryr) * -out.y +
                Math.cos(rxr) * Math.cos(ryr) * (PERSPECTIVE - out.z) <
              0;
            if (back !== card.lastBack) {
              card.lastBack = back;
              card.el.dataset.back = String(back);
            }
            // The edit itself wipes across the card while it is held out in front.
            const shown = card.changes ? clamp01((7 - (card.ringAngle - turn)) / 14) : 0;
            if (card.after && shown !== card.lastAfter) {
              card.lastAfter = shown;
              card.after.style.opacity = shown > 0 ? "1" : "";
              card.after.style.clipPath =
                shown > 0 && shown < 1 ? `inset(0 ${(100 - shown * 100).toFixed(1)}% 0 0)` : "";
            }
          }

          logLines.forEach((line, index) => {
            const on = index === activeLine;
            if ((line.dataset.on === "true") !== on) line.dataset.on = String(on);
          });
        };

        measure();
        const drive = gsap.fromTo(
          state,
          { p: 0 },
          {
            p: 1,
            ease: "none",
            scrollTrigger: { trigger: root, start: 0, end: "max", scrub: 0.6 },
          },
        );
        ScrollTrigger.addEventListener("refresh", measure);
        gsap.ticker.add(render);

        // Short loader, then the cards fly out of a pile into the first formation.
        const count = { v: 0 };
        const intro = gsap.timeline();
        intro
          .to(count, {
            v: 99,
            duration: 0.9,
            ease: "power1.inOut",
            onUpdate: () => {
              if (counter) counter.textContent = String(Math.round(count.v));
            },
          })
          .to(loader, { autoAlpha: 0, duration: 0.35 })
          .to(state, { intro: 1, duration: 1.5, ease: "power2.out" }, "<");

        const onLoad = () => ScrollTrigger.refresh();
        window.addEventListener("load", onLoad, { once: true });

        return () => {
          window.removeEventListener("load", onLoad);
          ScrollTrigger.removeEventListener("refresh", measure);
          gsap.ticker.remove(render);
          intro.kill();
          drive.scrollTrigger?.kill();
          drive.kill();
          if (loader) gsap.set(loader, { clearProps: "all" });
          root.querySelectorAll<HTMLElement>("[data-card], [data-layer]").forEach((el) => {
            el.style.transform = "";
            el.style.opacity = "";
            el.style.visibility = "";
            el.style.clipPath = "";
            delete el.dataset.back;
          });
          logLines.forEach((line) => delete line.dataset.on);
          delete root.dataset.motion;
        };
      });

      return () => mm.revert();
    },
    { scope: rootRef },
  );

  return (
    <div ref={rootRef} className={className}>
      {children}
    </div>
  );
}
