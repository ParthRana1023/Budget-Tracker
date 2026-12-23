"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CARD_SERIES, categoryChartColors, paymentChartColor } from "@/lib/chartColors.mjs";
import {
  COLOR_PRESETS,
  PALETTE_ROLES,
  colorPreset,
  normalizeColorPalette,
  presetRoleColor,
  type ColorPalette,
  type PaletteGroup,
  type PaletteMode,
} from "@/lib/colorPalette.mjs";
import { PAYMENT_METHODS } from "@/lib/paymentMethods.mjs";
import { createClient } from "@/utils/supabase/client";
import type { Category, CreditCard, Settings } from "../dashboard/types";
import { BTN_LINE, Card, Row, SectionHead } from "./parts";

const GROUPS = [
  ["roles", "Site and charts"],
  ["categories", "Categories"],
  ["methods", "Payment methods"],
  ["cards", "Credit cards"],
] as const;
const SAMPLE = ["lime", "income", "spent", "debt", "report-spending"];
const TOGGLE = "min-h-10 cursor-pointer rounded-full px-3 text-sm font-semibold";
const selected = (on: boolean) => `${TOGGLE} ${on ? "bg-ink text-bg" : "text-ink-2 hover:bg-tile-2"}`;

function roleColor(preset: ReturnType<typeof colorPreset>, key: string, index: number) {
  const entry = PALETTE_ROLES.find(([id]) => id === key);
  return presetRoleColor(preset, key, index) ?? entry?.[index + 2] ?? "#85858f";
}

const chartHex = (color: string, mode: PaletteMode) =>
  color.match(/#[\da-f]{6}/gi)?.[mode === "light" ? 0 : 1] ?? (mode === "light" ? "#526384" : "#8d9fbe");

type Props = {
  userId: string;
  settings: Settings;
  categories: Category[];
  cards: CreditCard[];
  onSaved: (palette: ColorPalette) => void;
};

export default function ColorPaletteSection({ userId, settings, categories, cards, onSaved }: Props) {
  const router = useRouter();
  const [draft, setDraft] = useState(() => normalizeColorPalette(settings.color_palette));
  const [group, setGroup] = useState<PaletteGroup>("roles");
  const [mode, setMode] = useState<PaletteMode>(settings.theme === "light" ? "light" : "dark");
  const [status, setStatus] = useState<"saving" | "saved" | "error" | null>(null);
  const preset = colorPreset(draft.preset);
  const index = mode === "dark" ? 0 : 1;
  const categoryColor = categoryChartColors(categories, preset.shift);
  const choices: Record<PaletteGroup, Array<{ key: string; name: string; defaultColor: string }>> = {
    roles: PALETTE_ROLES.map(([key, name]) => ({ key, name, defaultColor: roleColor(preset, key, index) })),
    categories: [
      ...categories.map(({ id, name, is_active }) => ({
        key: id,
        name: is_active === false ? `${name} (archived)` : name,
        defaultColor: chartHex(categoryColor(id), mode),
      })),
      { key: "unassigned", name: "Uncategorized", defaultColor: chartHex(categoryColor(null), mode) },
    ],
    methods: PAYMENT_METHODS.map(([key, name]) => ({
      key,
      name,
      defaultColor: chartHex(paymentChartColor(key, preset.shift), mode),
    })),
    cards: cards.map(({ id, name, archived_at }, i) => ({
      key: id,
      name: archived_at ? `${name} (archived)` : name,
      defaultColor: CARD_SERIES[(i + preset.shift) % CARD_SERIES.length][index],
    })),
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(normalizeColorPalette(settings.color_palette));
  const hasCustom = GROUPS.some(([key]) => Object.keys(draft[key]).length > 0);

  const change = (next: ColorPalette) => {
    setDraft(next);
    setStatus(null);
  };
  const colorChange = (key: string, color?: string) => {
    const entries = { ...draft[group] };
    const pair = { ...entries[key] };
    if (color) pair[mode] = color;
    else delete pair[mode];
    if (Object.keys(pair).length) entries[key] = pair;
    else delete entries[key];
    change({ ...draft, [group]: entries });
  };
  const save = async () => {
    setStatus("saving");
    try {
      const palette = normalizeColorPalette(draft);
      const { error } = await createClient()
        .from("user_settings")
        .update({ color_palette: palette })
        .eq("user_id", userId)
        .select("user_id")
        .single();
      if (error) throw error;
      setDraft(palette);
      onSaved(palette);
      setStatus("saved");
      router.refresh();
    } catch {
      setStatus("error");
    }
  };

  return (
    <fieldset disabled={status === "saving"} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      <legend className="sr-only">Colors and palettes</legend>
      <SectionHead title="Colors & palettes" lede="Choose a palette or set your own colors for light and dark mode." />
      <Card>
        <div className="flex flex-col gap-3 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h3 className="m-0 text-sm font-semibold">Color presets</h3>
            <div role="group" aria-label="Color mode" className="flex gap-1 rounded-full border border-line-2 p-0.5">
              {(["dark", "light"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={selected(mode === item)}
                  aria-pressed={mode === item}
                  onClick={() => setMode(item)}
                >
                  {item === "dark" ? "Dark" : "Light"}
                </button>
              ))}
            </div>
          </div>
          <div role="group" aria-label="Color presets" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {COLOR_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={draft.preset === item.id}
                onClick={() => change({ ...draft, preset: item.id })}
                className={`flex min-w-0 cursor-pointer flex-col gap-2 rounded-xl border bg-bg p-3 text-left text-sm font-semibold ${draft.preset === item.id ? "border-lime" : "border-line-2"}`}
              >
                {item.name}
                <span aria-hidden className="flex h-2.5 overflow-hidden rounded-full">
                  {SAMPLE.map((key) => (
                    <span key={key} className="flex-1" style={{ background: roleColor(item, key, index) }} />
                  ))}
                </span>
              </button>
            ))}
          </div>
          <p className="m-0 text-sm text-muted">Custom colors carry over when you switch presets.</p>
        </div>
        <div className="flex flex-wrap gap-1 px-4 py-3 sm:px-6" role="group" aria-label="Colors to customize">
          {GROUPS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={selected(group === key)}
              aria-pressed={group === key}
              onClick={() => setGroup(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {choices[group].map(({ key, name, defaultColor }) => {
          const custom = draft[group][key]?.[mode];
          const color = custom ?? defaultColor;
          const id = `palette-${group}-${key}`;
          return (
            <Row key={key} label={name} htmlFor={id}>
              <input
                id={id}
                type="color"
                value={color}
                onChange={(e) => colorChange(key, e.target.value)}
                className="h-10 w-12 cursor-pointer rounded-md border border-line-2 bg-transparent p-1"
              />
              <span className="w-[5.5ch] text-xs text-muted tabular">{color.toUpperCase()}</span>
              <button
                type="button"
                aria-label={`Reset ${name} color`}
                className={BTN_LINE}
                disabled={!custom}
                onClick={() => colorChange(key)}
              >
                Reset
              </button>
            </Row>
          );
        })}
        {!choices[group].length && (
          <p className="m-0 p-5 text-sm text-muted">Add a credit card to choose its chart color.</p>
        )}
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="min-h-11 cursor-pointer rounded-full bg-lime px-5 text-sm font-bold text-lime-ink disabled:opacity-60"
          disabled={!dirty}
          onClick={() => void save()}
        >
          {status === "saving" ? "Saving…" : "Save colors"}
        </button>
        {hasCustom && (
          <button
            type="button"
            className={BTN_LINE}
            onClick={() => change({ ...draft, roles: {}, categories: {}, methods: {}, cards: {} })}
          >
            Reset custom colors
          </button>
        )}
        <span role="status" className={status === "error" ? "text-sm text-danger" : "text-sm text-muted"}>
          {status === "saved" ? "Colors saved." : status === "error" ? "Couldn’t save colors. Try again." : ""}
        </span>
      </div>
    </fieldset>
  );
}
