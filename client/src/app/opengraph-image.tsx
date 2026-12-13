import { OG_SIZE, ogImage } from "@/lib/og";

// Link preview for this page (design handoff v11, Share Images); words from the page's own heading.
export const alt = "SaveFirst: know what’s safe to spend, every day of the month";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({
    eyebrow: "Budgeting for a salary",
    title: ["Know what’s safe to spend,", "every day", "of the month."],
    tone: "lime",
    size: 96,
  });
}
