import { OG_SIZE, ogImage } from "@/lib/og";

// Link preview for this page (design handoff v11, Share Images); words from the page's own heading.
export const alt = "SaveFirst help";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({ eyebrow: "Help", title: ["How can we", "help?"], tone: "dark", size: 120 });
}
