import { OG_SIZE, ogImage } from "@/lib/og";

// Link preview for this page (design handoff v11, Share Images); words from the page's own heading.
export const alt = "SaveFirst privacy policy";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogImage({
    eyebrow: "Privacy policy",
    title: ["Your money data,", "and what we do with it."],
    tone: "dark",
    size: 96,
  });
}
