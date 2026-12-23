// Each pair is [dark theme, light theme]. Checked together in OKLab, including the app's chart
// and status colors, so the same categories remain distinguishable when the theme changes.
const CATEGORY_COLORS = [
  ["#1e7fb6", "#1b5274"],
  ["#986e42", "#633c0d"],
  ["#be22b8", "#440241"],
  ["#4ea989", "#039571"],
  ["#8785f4", "#4115b5"],
  ["#9cae65", "#617209"],
  ["#b356fe", "#8963af"],
  ["#c87b93", "#a66a7d"],
  ["#cc9016", "#ad7c1d"],
  ["#208ff6", "#0e2743"],
  ["#fb66f3", "#b43dae"],
  ["#518750", "#053008"],
  ["#fca9ba", "#d25577"],
  ["#8f61aa", "#8e0fc1"],
  ["#f7cbfb", "#650f6e"],
  ["#f87db3", "#af0869"],
  ["#8547f3", "#3d2c67"],
  ["#d01d80", "#673f4f"],
  ["#9d8ac0", "#8e4ae2"],
  ["#ffd1bb", "#d06217"],
  ["#b1daf8", "#27709c"],
  ["#c95897", "#86155c"],
  ["#6c77c5", "#4334dc"],
  ["#f53b69", "#d91454"],
  ["#9c851a", "#685a1f"],
  ["#54c686", "#064527"],
  ["#0e9021", "#166e1e"],
  ["#d398b5", "#8b5571"],
  ["#d842d1", "#a00b9b"],
  ["#ba4e61", "#780a2b"],
  ["#9e49ca", "#700e99"],
  ["#a4eed8", "#24584b"],
  ["#6d9ee7", "#06428f"],
  ["#b29973", "#3d2801"],
].map(([dark, light]) => `light-dark(${light}, ${dark})`);

const UNASSIGNED = "light-dark(#562640, #a26b87)";

/** @typedef {(id?: string | null) => string} CategoryChartColor */

/**
 * Assign from the full category list, including archived rows. Creation order keeps colors
 * independent of names, chart rankings, filters, and categories added later.
 * @param {Array<{ id: string, created_at?: string | null }>} categories
 * @returns {CategoryChartColor}
 */
export function categoryChartColors(categories, shift = 0) {
  const ordered = [...categories].sort(
    (a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id),
  );
  const colors = new Map(
    ordered.map(({ id }, i) => {
      // Larger catalogues still receive deterministic colors. Chart labels identify every entry.
      const hue = ((i * 137.508) % 360).toFixed(3);
      const color =
        i < CATEGORY_COLORS.length
          ? `var(--palette-category-slot-${i}, ${CATEGORY_COLORS[(i + shift) % CATEGORY_COLORS.length]})`
          : `light-dark(oklch(0.49 0.12 ${hue}), oklch(0.75 0.12 ${hue}))`;
      return [id, color];
    }),
  );
  return (id) =>
    id && colors.has(id)
      ? `var(--palette-category-${id}, ${colors.get(id)})`
      : `var(--palette-category-unassigned, ${UNASSIGNED})`;
}

const OTHER_METHOD = "light-dark(#76865e, #a3ce51)";
const METHOD_COLORS = new Map([
  ["upi", "light-dark(#248ca9, #17a5ca)"],
  ["debit_card", "light-dark(#140c84, #4c68eb)"],
  ["credit_card", "light-dark(#df0f88, #fb3a9f)"],
  ["cash", "light-dark(#3e960b, #56ae31)"],
  ["other", OTHER_METHOD],
]);

const METHODS = [...METHOD_COLORS.keys()];
const METHOD_PALETTE = [...METHOD_COLORS.values()];

/** @param {string | null | undefined} key */
export function paymentChartColor(key, shift = 0) {
  const id = key && METHOD_COLORS.has(key) ? key : "other";
  const color = METHOD_PALETTE[(METHODS.indexOf(id) + shift) % METHODS.length];
  return `var(--palette-method-${id}, var(--palette-method-slot-${id}, ${color}))`;
}

/** CSS variables for a preset, keeping the chart identities stable as data is filtered. */
export function chartPresetStyles(categoryShift, methodShift) {
  return [
    ...CATEGORY_COLORS.map((_, i) => [
      `--palette-category-slot-${i}`,
      CATEGORY_COLORS[(i + categoryShift) % CATEGORY_COLORS.length],
    ]),
    ...METHODS.map((id, i) => [`--palette-method-slot-${id}`, METHOD_PALETTE[(i + methodShift) % METHODS.length]]),
  ];
}

export const CARD_SERIES = [
  ["#8fb4ff", "#2959b8"],
  ["#df9bea", "#883b83"],
  ["#76dcbe", "#08705c"],
  ["#d6a990", "#8e5136"],
  ["#a8a8b2", "#64646d"],
  ["#b5a6ff", "#6045a0"],
];

/** @param {string} id @param {number} index */
export const cardChartColor = (id, index) =>
  `var(--palette-card-${id}, var(--series-${(index % CARD_SERIES.length) + 1}))`;
