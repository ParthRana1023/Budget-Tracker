import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { categoryChartColors, paymentChartColor } from "./chartColors.mjs";
import { PAYMENT_METHODS } from "./paymentMethods.mjs";

test("category colors stay distinct after a reorder, rename, archive, or new category", () => {
  const categories = Array.from({ length: 24 }, (_, i) => ({
    id: `c${i}`,
    created_at: `2026-12-${String(i + 1).padStart(2, "0")}`,
    name: `Category ${i}`,
    is_active: true,
  }));
  const before = categoryChartColors(categories);
  const after = categoryChartColors([
    { id: "new", created_at: "2027-01-01" },
    ...categories.toReversed().map((category) => ({ ...category, name: "Renamed", is_active: false })),
  ]);
  const colors = categories.map(({ id }) => before(id));
  assert.equal(new Set(colors).size, categories.length);
  assert.deepEqual(
    categories.map(({ id }) => after(id)),
    colors,
  );
  assert.ok(!colors.includes(after("new")));
  assert.ok(!colors.includes(after(null)));
});

test("each payment method has a distinct chart color with unknown methods using Other", () => {
  const colors = PAYMENT_METHODS.map(([key]) => paymentChartColor(key));
  assert.equal(new Set(colors).size, PAYMENT_METHODS.length);
  assert.equal(paymentChartColor(null), paymentChartColor("other"));
  assert.equal(paymentChartColor("legacy"), paymentChartColor("other"));
});

function oklab(color) {
  if (color.startsWith("oklch(")) {
    const [lightness, chroma, hue] = color.slice(6, -1).split(" ").map(Number);
    const radians = (hue * Math.PI) / 180;
    return [lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)];
  }
  assert.match(color, /^#[0-9a-f]{6}$/i);
  const [r, g, b] = color
    .slice(1)
    .match(/../g)
    .map((hex) => {
      const value = Number.parseInt(hex, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

test("chart palettes are perceptually separated from each other and the app palette in both themes", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const tokens = (rule) => Object.fromEntries([...rule.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v]));
  const dark = tokens(css.match(/:root\s*\{([^}]+)\}/)[1]);
  const light = { ...dark, ...tokens(css.match(/html\[data-theme="light"\]\s*\{([^}]+)\}/)[1]) };
  const appColors = [
    "bg",
    "tile",
    "tile-2",
    "track",
    "ink",
    "ink-2",
    "muted",
    "lime",
    "lime-text",
    "warn",
    "fixed",
    "flex",
    "danger",
    "income",
    "bills",
    "available",
    "report-spending",
    "invested",
    "investment-chart",
    ...Array.from({ length: 6 }, (_, i) => `series-${i + 1}`),
  ];
  const categories = Array.from({ length: 34 }, (_, i) => ({ id: String(i).padStart(2, "0") }));
  const categoryColor = categoryChartColors(categories);
  const chartColors = [
    ...categories.map(({ id }) => [`category ${id}`, categoryColor(id)]),
    ["unassigned", categoryColor(null)],
    ...PAYMENT_METHODS.map(([key]) => [key, paymentChartColor(key)]),
  ];
  const minimumDistance = 0.07;

  for (const [theme, values] of [
    ["light", light],
    ["dark", dark],
  ]) {
    const compared = appColors.map((key) => [key, oklab(values[key])]);
    for (const [name, pair] of chartColors) {
      const [lightHex, darkHex] = pair.match(/#[\da-f]{6}/gi);
      const color = oklab(theme === "light" ? lightHex : darkHex);
      for (const [other, existing] of compared) {
        const distance = Math.hypot(...color.map((channel, i) => channel - existing[i]));
        assert.ok(distance >= minimumDistance, `${theme}: ${name} and ${other} are too close (${distance.toFixed(3)})`);
      }
      compared.push([name, color]);
    }
  }
});
