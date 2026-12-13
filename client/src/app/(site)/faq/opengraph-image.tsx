import { OG_SIZE, ogImage } from "@/lib/og";

// Link preview for this page (design handoff v11, Share Images); words from the page's own heading.
export const alt = "SaveFirst FAQ";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({ eyebrow: "FAQ", title: ["Questions,", "answered."], tone: "dark", size: 120 });
}
