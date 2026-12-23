import { paletteStyle } from "@/lib/colorPalette.mjs";

/** Scoped to the signed-in page so an account's colors leave with its session. */
export default function PaletteStyle({ value }: { value: unknown }) {
  const css = paletteStyle(value);
  return css ? <style data-color-palette>{css}</style> : null;
}
