import { OG_SIZE, ogImage } from "@/lib/og";

// Link preview for this page (design handoff v11, Share Images); words from the page's own heading.
export const alt = "About SaveFirst";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({
    eyebrow: "About",
    title: ["Budgeting that starts with", "what you keep."],
    tone: "dark",
    size: 104,
  });
}
