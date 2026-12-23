import { CARD_SERIES, chartPresetStyles } from "./chartColors.mjs";
import { PAYMENT_METHODS } from "./paymentMethods.mjs";

/** @typedef {"dark" | "light"} PaletteMode */
/** @typedef {"classic" | "coastal" | "orchard" | "dusk"} PalettePreset */
/** @typedef {"roles" | "categories" | "methods" | "cards"} PaletteGroup */
/** @typedef {{ preset: PalettePreset } & Record<PaletteGroup, Record<string, Partial<Record<PaletteMode, string>>>>} ColorPalette */

// Values are listed in dark, light order.
export const PALETTE_ROLES = /** @type {const} */ ([
  ["lime", "Accent and positive states", "#c6f432", "#c6f432"],
  ["warn", "Warnings", "#ffb547", "#9a5c00"],
  ["danger", "Errors and overdue states", "#ff7a6b", "#c2382b"],
  ["income", "Income", "#62e186", "#36550a"],
  ["savings", "Savings", "#c6f432", "#3d5200"],
  ["spent", "Spending", "#ff7a6b", "#c2382b"],
  ["debt", "Debt", "#ffb547", "#9a5c00"],
  ["bills", "Bills", "#85858f", "#64646d"],
  ["available", "Available money", "#8fb4ff", "#2959b8"],
  ["investment-chart", "Investment growth", "#df9bea", "#883b83"],
  ["report-spending", "Payee spending without comparison", "#74bdff", "#2468cf"],
  ["spending-pace", "Spending pace", "#9edb58", "#427516"],
  ["payday-projection", "Until payday projection", "#c6f432", "#3d5200"],
  ["calendar-low", "Low spending", "#c6f432", "#3d5200"],
  ["calendar-medium", "Moderate spending", "#ffb547", "#9a5c00"],
  ["calendar-high", "High spending", "#ff7a6b", "#c2382b"],
  ["investment-dep", "Fixed and recurring deposits", "#c6f432", "#c6f432"],
  ["investment-ppf", "PPF", "#8fb4ff", "#3b6fe0"],
  ["investment-sav", "Savings accounts", "#a7a7a0", "#a7a7a0"],
  ["investment-mkt", "Funds and stocks", "#ffb547", "#9a5c00"],
  ["investment-oth", "Other investments", "#6f6f78", "#6f6f78"],
]);

/** @type {Array<{ id: PalettePreset, name: string, shift: number, roles: Record<string, [string, string]> }>} */
export const COLOR_PRESETS = [
  { id: "classic", name: "SaveFirst", shift: 0, roles: {} },
  {
    id: "coastal",
    name: "Coastal",
    shift: 7,
    roles: {
      lime: ["#61dfca", "#36b9aa"],
      income: ["#91e184", "#32742d"],
      savings: ["#81d0ab", "#36704f"],
      spent: ["#ff8c92", "#ab3950"],
      debt: ["#ffc078", "#975618"],
      available: ["#88c4ff", "#285cb0"],
      "investment-chart": ["#c4abef", "#6f479b"],
      "report-spending": ["#66cdea", "#196884"],
    },
  },
  {
    id: "orchard",
    name: "Orchard",
    shift: 16,
    roles: {
      lime: ["#f7ce76", "#edba56"],
      income: ["#a8d9a5", "#3e7140"],
      savings: ["#c4dc8a", "#566f2e"],
      spent: ["#ed8c6e", "#a13d2a"],
      debt: ["#f3af5c", "#8d561c"],
      available: ["#b3c5f1", "#4f619b"],
      "investment-chart": ["#e5a7bd", "#8c4869"],
      "report-spending": ["#b3b5f3", "#5759a3"],
    },
  },
  {
    id: "dusk",
    name: "Dusk",
    shift: 23,
    roles: {
      lime: ["#c4b5ff", "#beabf2"],
      income: ["#9cdd81", "#3b7130"],
      savings: ["#a3d3c0", "#386c56"],
      spent: ["#ff8cac", "#aa3e66"],
      debt: ["#efb68a", "#8c572f"],
      available: ["#a9b9fa", "#4f59a4"],
      "investment-chart": ["#eab2e1", "#883e7b"],
      "report-spending": ["#a99df7", "#5d49a8"],
    },
  },
];

const ROLE_IDS = new Set(PALETTE_ROLES.map(([key]) => String(key)));
const METHOD_IDS = new Set(PAYMENT_METHODS.map(([key]) => String(key)));
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const GROUPS = /** @type {const} */ (["roles", "categories", "methods", "cards"]);

/** @param {unknown} value @returns {Record<string, unknown>} */
const record = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : {};

/** Accept only known preset names, safe CSS keys, and six-digit hex colors before rendering. */
export function normalizeColorPalette(/** @type {unknown} */ value) {
  const source = record(value);
  /** @type {ColorPalette} */
  const palette = { preset: "classic", roles: {}, categories: {}, methods: {}, cards: {} };
  palette.preset = COLOR_PRESETS.find(({ id }) => id === source.preset)?.id ?? "classic";
  for (const group of GROUPS) {
    for (const [key, entry] of Object.entries(record(source[group]))) {
      const valid =
        group === "roles"
          ? ROLE_IDS.has(key)
          : group === "methods"
            ? METHOD_IDS.has(key)
            : UUID.test(key) || (group === "categories" && key === "unassigned");
      if (!valid) continue;
      const pair = record(entry);
      for (const mode of /** @type {const} */ (["dark", "light"])) {
        const color = pair[mode];
        if (typeof color === "string" && HEX_COLOR.test(color))
          (palette[group][key] ??= {})[mode] = color.toLowerCase();
      }
    }
  }
  return palette;
}

/** @param {PalettePreset} id */
export const colorPreset = (id) => COLOR_PRESETS.find((preset) => preset.id === id) ?? COLOR_PRESETS[0];

const CALENDAR_ROLES = new Map([
  ["calendar-low", "savings"],
  ["calendar-medium", "debt"],
  ["calendar-high", "spent"],
]);
const INVESTMENT_ROLES = ["investment-dep", "investment-ppf", "investment-sav", "investment-mkt", "investment-oth"];

/** @param {ReturnType<typeof colorPreset>} preset @param {string} role @param {number} modeIndex */
export function presetRoleColor(preset, role, modeIndex) {
  if (!preset.shift) return undefined;
  const index = INVESTMENT_ROLES.indexOf(role);
  if (index >= 0) return CARD_SERIES[(index + preset.shift) % CARD_SERIES.length][modeIndex];
  return preset.roles[CALENDAR_ROLES.get(role) ?? role]?.[modeIndex];
}

/** @param {string} hex */
function luminance(hex) {
  const values = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

export function paletteStyle(/** @type {unknown} */ input) {
  const palette = normalizeColorPalette(input);
  const preset = colorPreset(palette.preset);
  const rules = /** @type {const} */ (["dark", "light"]).map((mode, i) => {
    const declarations = new Map(preset.shift ? chartPresetStyles(preset.shift, preset.shift) : []);
    if (preset.shift) {
      CARD_SERIES.forEach((_, index) => {
        declarations.set(`--series-${index + 1}`, CARD_SERIES[(index + preset.shift) % CARD_SERIES.length][i]);
      });
    }
    for (const [key] of PALETTE_ROLES) {
      const color = palette.roles[key]?.[mode] ?? presetRoleColor(preset, key, i);
      if (!color) continue;
      declarations.set(`--${key}`, color);
      if (key === "lime") {
        declarations.set("--lime-ink", luminance(color) > 0.179 ? "#000000" : "#ffffff");
        declarations.set("--lime-text", `color-mix(in srgb, ${color} 50%, var(--ink))`);
      }
      if (key === "lime" || key === "warn" || key === "danger") {
        declarations.set(`--${key}-soft`, `color-mix(in srgb, ${color} 14%, var(--tile))`);
      }
      if (key === "danger") declarations.set("--danger-ink", luminance(color) > 0.179 ? "#000000" : "#ffffff");
    }
    for (const [group, prefix] of /** @type {const} */ ([
      ["categories", "category"],
      ["methods", "method"],
      ["cards", "card"],
    ])) {
      for (const [key, entry] of Object.entries(palette[group])) {
        if (entry[mode]) declarations.set(`--palette-${prefix}-${key}`, entry[mode]);
      }
    }
    const selector = mode === "dark" ? ':root[data-theme="dark"],:root:not([data-theme])' : 'html[data-theme="light"]';
    return declarations.size
      ? `${selector}{${[...declarations].map(([key, value]) => `${key}:${value}`).join(";")}}`
      : "";
  });
  return rules.join("");
}
