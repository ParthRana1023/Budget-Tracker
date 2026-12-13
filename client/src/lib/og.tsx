// Link-preview images (design handoff v11, Share Images): 1200×630, shown when a page's link is
// posted in WhatsApp, X, LinkedIn or Slack. Each site route's opengraph-image.tsx calls ogImage()
// with that page's own heading. Text stays inside the middle 1080×560 so WhatsApp's square crop reads.
// Fonts: the app's own Instrument Serif and Hanken Grotesk (SIL OFL), as TTF in assets/og because
// next/og can't read woff2; Hanken is cut to static 400/600/700 since it can't read variable fonts.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const OG_SIZE = { width: 1200, height: 630 };

const font = (file: string) => readFile(join(process.cwd(), "assets", "og", file));
const fonts = Promise.all([
  font("InstrumentSerif-Regular.ttf"),
  font("InstrumentSerif-Italic.ttf"),
  font("HankenGrotesk-400.ttf"),
  font("HankenGrotesk-600.ttf"),
  font("HankenGrotesk-700.ttf"),
]);

const TONES = {
  dark: { bg: "#0b0b0c", fg: "#f2f2ee", accent: "#c6f432", s2: "#5b5b63", s3: "#8fb4ff" },
  lime: { bg: "#c6f432", fg: "#0b0b0c", accent: "#0b0b0c", s2: "rgba(11,11,12,.45)", s3: "rgba(11,11,12,.25)" },
};

/**
 * @param title the page's heading as [plain, italic, plain after]; the italic part is the accent.
 * @param size heading size in px (96–120 in the handoff, shorter headings larger).
 */
export async function ogImage({
  eyebrow,
  title,
  tone = "dark",
  size = 104,
}: {
  eyebrow: string;
  title: [string, string, string?];
  tone?: keyof typeof TONES;
  size?: number;
}) {
  const t = TONES[tone];
  const [serif, serifItalic, sans400, sans600, sans700] = await fonts;
  // The app's address when set (APP_URL); no made-up domain otherwise.
  const host = process.env.APP_URL ? new URL(process.env.APP_URL).host : null;
  // One flex item per word, so the italic part wraps with the rest (Satori has no inline text runs).
  const words = title.flatMap((part, i) =>
    (part ?? "")
      .split(" ")
      .filter(Boolean)
      .map((w) => ({ w, em: i === 1 })),
  );

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "64px 72px",
        background: t.bg,
        color: t.fg,
        fontFamily: "Hanken Grotesk",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <svg width="44" height="44" viewBox="0 0 64 64">
          <rect x="14" y="6" width="36" height="10" rx="5" fill={t.accent} />
          <rect x="6" y="21" width="52" height="15" rx="7.5" fill={t.fg} />
          <rect x="6" y="41" width="52" height="15" rx="7.5" fill={t.fg} opacity=".45" />
        </svg>
        <div style={{ display: "flex", alignItems: "baseline" }}>
          <span style={{ fontFamily: "Instrument Serif", fontSize: 46 }}>save</span>
          <span style={{ fontWeight: 700, fontSize: 41, letterSpacing: "-0.035em", color: t.accent }}>first</span>
        </div>
        <span
          style={{
            marginLeft: "auto",
            fontSize: 20,
            fontWeight: 600,
            letterSpacing: "0.09em",
            textTransform: "uppercase",
            opacity: 0.7,
          }}
        >
          {eyebrow}
        </span>
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          marginTop: "auto",
          maxWidth: 980,
          fontFamily: "Instrument Serif",
          fontSize: size,
          lineHeight: 0.95,
          letterSpacing: "-0.02em",
        }}
      >
        {words.map(({ w, em }, i) => (
          <span
            key={i}
            style={{
              marginRight: "0.22em",
              ...(em ? { fontStyle: "italic", color: t.accent } : {}),
            }}
          >
            {w}
          </span>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 24, marginTop: 36 }}>
        <div style={{ display: "flex", height: 14, gap: 4, width: 300 }}>
          {[
            ["32%", t.accent],
            ["37%", t.s2],
            ["13%", t.s3],
            ["18%", t.fg],
          ].map(([w, bg]) => (
            <span key={w} style={{ width: w, background: bg, borderRadius: 7 }} />
          ))}
        </div>
        {host && <span style={{ fontSize: 24, opacity: 0.75 }}>{host}</span>}
      </div>
    </div>,
    {
      ...OG_SIZE,
      fonts: [
        { name: "Instrument Serif", data: serif, weight: 400, style: "normal" },
        { name: "Instrument Serif", data: serifItalic, weight: 400, style: "italic" },
        { name: "Hanken Grotesk", data: sans400, weight: 400, style: "normal" },
        { name: "Hanken Grotesk", data: sans600, weight: 600, style: "normal" },
        { name: "Hanken Grotesk", data: sans700, weight: 700, style: "normal" },
      ],
    },
  );
}
