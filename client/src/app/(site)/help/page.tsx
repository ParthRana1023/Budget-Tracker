import type { Metadata } from "next";
import HelpView from "@/components/site/HelpView";

export const metadata: Metadata = { title: "Help · SaveFirst" };

export default function HelpPage() {
  return <HelpView />;
}
