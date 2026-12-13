import { OG_SIZE, ogImage } from "@/lib/og";

// Link preview for this page (design handoff v11, Share Images); words from the page's own heading.
export const alt = "What’s new in SaveFirst";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({ eyebrow: "What’s new", title: ["Everything that’s", "changed."], tone: "dark", size: 110 });
}
