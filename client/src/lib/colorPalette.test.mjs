import test from "node:test";
import assert from "node:assert/strict";
import { normalizeColorPalette, paletteStyle } from "./colorPalette.mjs";
import { categoryChartColors, cardChartColor, paymentChartColor } from "./chartColors.mjs";

const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("appearance ignores unsafe values and keeps each light and dark override separate", () => {
  const palette = normalizeColorPalette({
    preset: "missing",
    roles: { spent: { dark: "#AD1234", light: "</style>" }, "invalid;token": { dark: "#000000" } },
    categories: { [id]: { light: "#0a0b0c" }, "invalid:id": { dark: "#ffffff" } },
    cards: [],
    methods: { upi: { dark: "red" } },
  });
  assert.deepEqual(palette, {
    preset: "classic",
    roles: { spent: { dark: "#ad1234" } },
    categories: { [id]: { light: "#0a0b0c" } },
    cards: {},
    methods: {},
  });
  const css = paletteStyle(palette);
  assert.match(css, /\[data-theme="dark"\].*--spent:#ad1234/);
  assert.ok(css.includes(`html[data-theme="light"]{--palette-category-${id}:#0a0b0c}`));
  assert.equal(paletteStyle(null), "");
});

test("presets and custom colors use the same chart identities", () => {
  const css = paletteStyle({
    preset: "dusk",
    categories: { [id]: { dark: "#102030" } },
    methods: { upi: { light: "#403020" } },
    cards: { [id]: { dark: "#113355" } },
    roles: { lime: { dark: "#ffffff", light: "#000000" } },
  });
  assert.ok(css.includes("--palette-category-slot-0:light-dark("));
  assert.ok(css.includes("--palette-method-slot-upi:light-dark("));
  assert.ok(css.includes("--calendar-high:#ff8cac"));
  assert.ok(css.includes("--lime:#ffffff;--lime-ink:#000000"));
  assert.ok(css.includes("--lime:#000000;--lime-ink:#ffffff"));
  assert.ok(css.includes(`--palette-category-${id}:#102030`));
  assert.ok(css.includes("--palette-method-upi:#403020"));
  assert.ok(css.includes(`--palette-card-${id}:#113355`));
  assert.ok(categoryChartColors([{ id }])(id).startsWith(`var(--palette-category-${id},`));
  assert.ok(paymentChartColor("upi").startsWith("var(--palette-method-upi,"));
  assert.ok(cardChartColor(id, 0).startsWith(`var(--palette-card-${id},`));
});
