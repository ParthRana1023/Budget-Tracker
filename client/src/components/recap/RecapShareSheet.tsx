"use client";

// Share this recap (design handoff v11, Recap › Share): a lime image, Story or Square, with amounts
// off by default. Shared as a file where the browser can (navigator.share), otherwise saved. Only
// the image leaves the app; it carries no link to the account.

import { useState } from "react";
import clsx from "clsx";
import Dialog from "@/components/ui/Dialog";
import { Switch } from "@/components/dashboard/popups/parts";
import { drawRecapShare, SHARE_SIZE, type ShareContent } from "@/lib/recapShare.mjs";

type Format = "story" | "square";
const FORMATS: [Format, string][] = [
  ["story", "Story · 9:16"],
  ["square", "Square · 1:1"],
];
// Preview sizes from the handoff.
const PREVIEW = { story: { w: 216, h: 384, big: 46 }, square: { w: 300, h: 300, big: 52 } };

async function drawImage(c: ShareContent, fmt: Format) {
  const css = getComputedStyle(document.body);
  const serif = css.getPropertyValue("--font-instrument").trim() || "serif";
  const sans = css.getPropertyValue("--font-hanken").trim() || "sans-serif";
  await Promise.all([
    document.fonts.load(`200px ${serif}`),
    document.fonts.load(`700 40px ${sans}`),
    document.fonts.load(`500 40px ${sans}`),
  ]).catch(() => {});
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_SIZE[fmt].w;
  canvas.height = SHARE_SIZE[fmt].h;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("no canvas");
  drawRecapShare(g, c, fmt, { serif, sans, host: window.location.host });
  return new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("no image"))), "image/png"));
}

export default function RecapShareSheet({
  open,
  onClose,
  title,
  id,
  content,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** The recap key, for the file name. */
  id: string;
  /** The card with amounts hidden and shown, worded on the server. */
  content: { hidden: ShareContent; shown: ShareContent };
  onToast: (text: string) => void;
}) {
  const [fmt, setFmt] = useState<Format>("story");
  const [showAmounts, setShowAmounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const c = showAmounts ? content.shown : content.hidden;
  const pv = PREVIEW[fmt];

  const exportImage = async (share: boolean) => {
    setBusy(true);
    try {
      const blob = await drawImage(c, fmt);
      const name = `savefirst-${id}-recap.png`;
      const file = new File([blob], name, { type: "image/png" });
      if (share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `${title} recap` });
        } catch {
          // Cancelled: nothing to say.
        }
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        onToast(share ? "Sharing isn’t available here, so the image was saved" : "Image saved");
      }
    } catch {
      onToast("Couldn’t make the image");
    }
    setBusy(false);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="Recap"
      title="Share this recap"
      size="sm"
      onSubmit={(e) => {
        e.preventDefault();
        void exportImage(true);
      }}
      submitLabel="Share image"
      busy={busy}
      cancelLabel="Save image"
      onCancel={() => void exportImage(false)}
      hint=""
    >
      <div
        role="img"
        aria-label={`Preview of the image: ${c.eyebrow}, ${c.big} ${c.label}`}
        className="flex flex-none flex-col self-center rounded-2xl bg-[#c6f432] px-[18px] pt-[18px] pb-4 text-[#0b0b0c] shadow-[0_20px_50px_-24px_rgba(0,0,0,.7)] transition-[width,height] duration-300 ease-[cubic-bezier(.2,.7,.2,1)]"
        style={{ width: pv.w, height: pv.h }}
      >
        <span className="inline-flex items-baseline leading-none" aria-hidden>
          <span className="font-serif text-[19px]">save</span>
          <span className="text-[17px] font-bold tracking-[-0.035em]">first</span>
        </span>
        <div className="my-auto flex flex-col gap-1" aria-hidden>
          <span className="text-[10px] font-bold tracking-[.09em] uppercase">{c.eyebrow}</span>
          <span className="tabular truncate font-serif leading-[.92] tracking-[-.01em]" style={{ fontSize: pv.big }}>
            {c.big}
          </span>
          <span className="text-[12px] font-medium">{c.label}</span>
          <div className="mt-2.5 flex flex-col">
            {c.stats.map(([k, v]) => (
              <div
                key={k}
                className="flex justify-between gap-2 border-t border-[rgba(11,11,12,.25)] py-1.5 text-[11px]"
              >
                <span className="flex-none">{k}</span>
                <strong className="truncate text-right font-bold">{v}</strong>
              </div>
            ))}
          </div>
        </div>
        <span className="text-[10px] font-medium" aria-hidden>
          {typeof window === "undefined" ? "" : window.location.host}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Image shape"
        className="flex gap-0.5 rounded-full border border-line-2 p-[3px]"
      >
        {FORMATS.map(([f, label]) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={fmt === f}
            onClick={() => setFmt(f)}
            className={clsx(
              "h-[38px] flex-1 cursor-pointer rounded-full border-0 text-[13px] font-semibold",
              fmt === f ? "bg-ink text-bg" : "bg-transparent text-ink-2",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-3.5">
        <span className="flex flex-1 flex-col">
          <span className="text-sm font-semibold">Show amounts</span>
          <span className="text-[13px] text-muted">
            {showAmounts ? "The image shows what you saved." : "Off: the image shows percentages and days only."}
          </span>
        </span>
        <Switch on={showAmounts} onToggle={() => setShowAmounts((s) => !s)} label="Show amounts" />
      </div>
      <p className="m-0 text-[13px] text-pretty text-muted">
        Only this image is shared. It doesn’t link to your account.
      </p>
    </Dialog>
  );
}
