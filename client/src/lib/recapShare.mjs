// Recap share image (design handoff v11, Recap › Share this recap): what the lime card says and how
// it is drawn on a 1080 px canvas, Story (9:16) or Square. Amounts stay off unless the person turns
// them on; with them off the big figure is the savings rate. The image never links to the account.

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** @typedef {{ eyebrow: string, big: string, label: string, stats: [string, string][] }} ShareContent */

/**
 * @param {{ partial: boolean, saved: number, savingsRate: number | null, noSpendDays: number,
 *   bestStreak: number, closestGoal: { name: string, pct: number } | null }} r recap() from lib/recap.mjs
 * @param {{ title: string, money: (minor: number) => string, showAmounts: boolean }} o
 * @returns {ShareContent}
 */
export function recapShareContent(r, { title, money, showAmounts }) {
  const rate = r.savingsRate;
  const noSpend = ["No-spend days", String(r.noSpendDays)];
  const rest = [
    ["Best streak", plural(r.bestStreak, "day")],
    ["Closest goal", r.closestGoal ? `${r.closestGoal.name} · ${r.closestGoal.pct}%` : "None yet"],
  ];
  const base = { eyebrow: `${title}${r.partial ? " so far" : ""}` };
  if (showAmounts)
    return {
      ...base,
      big: money(r.saved),
      label: rate != null ? `saved, ${rate}% of what came in` : "saved",
      stats: /** @type {[string, string][]} */ ([noSpend, ...rest]),
    };
  // No income logged: no rate to show, so the no-spend days lead instead.
  if (rate == null)
    return {
      ...base,
      big: String(r.noSpendDays),
      label: r.noSpendDays === 1 ? "no-spend day" : "no-spend days",
      stats: /** @type {[string, string][]} */ (rest),
    };
  return {
    ...base,
    big: `${rate}%`,
    label: "of what came in went to savings",
    stats: /** @type {[string, string][]} */ ([noSpend, ...rest]),
  };
}

export const SHARE_SIZE = { story: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };

const LIME = "#c6f432";
const INK = "#0b0b0c";
const RULE = "rgba(11,11,12,.25)";
const P = 88;

/** `text`, cut with "…" to fit `max` px in the context's current font. */
function fit(g, text, max) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/**
 * Draws the card (positions from the handoff's drawImg). `fonts` are the app's own families
 * (next/font), so the canvas uses the same faces as the page.
 * @param {CanvasRenderingContext2D} g
 * @param {ShareContent} c @param {"story" | "square"} fmt
 * @param {{ serif: string, sans: string, host: string }} o
 */
export function drawRecapShare(g, c, fmt, { serif, sans, host }) {
  const story = fmt === "story";
  const { w: W, h: H } = SHARE_SIZE[fmt];
  const inner = W - 2 * P;
  g.fillStyle = LIME;
  g.fillRect(0, 0, W, H);
  g.fillStyle = INK;
  g.textBaseline = "alphabetic";

  g.font = `76px ${serif}`;
  g.fillText("save", P, P + 60);
  const w1 = g.measureText("save").width;
  g.font = `700 68px ${sans}`;
  g.fillText("first", P + w1, P + 60);

  let y = story ? 660 : 330;
  g.font = `700 34px ${sans}`;
  g.fillText(fit(g, c.eyebrow.toUpperCase(), inner), P, y);

  y += story ? 250 : 210;
  // The big figure shrinks to fit the width (long amounts in some currencies).
  let size = story ? 240 : 210;
  g.font = `${size}px ${serif}`;
  while (size > 96 && g.measureText(c.big).width > inner) g.font = `${(size -= 8)}px ${serif}`;
  g.fillText(c.big, P, y);

  y += 80;
  g.font = `500 44px ${sans}`;
  g.fillText(fit(g, c.label, inner), P, y);

  y += story ? 150 : 95;
  for (const [k, v] of c.stats) {
    g.fillStyle = RULE;
    g.fillRect(P, y - 58, inner, 2);
    g.fillStyle = INK;
    g.font = `500 40px ${sans}`;
    g.fillText(k, P, y);
    const kw = g.measureText(k).width;
    g.font = `700 40px ${sans}`;
    const val = fit(g, v, inner - kw - 40);
    g.fillText(val, W - P - g.measureText(val).width, y);
    y += story ? 112 : 88;
  }

  g.font = `500 34px ${sans}`;
  g.fillText(host, P, H - P);
}
