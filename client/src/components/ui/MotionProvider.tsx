"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { useReducedMotion } from "@/lib/motion";

/** With reduced motion on, `motion` drops transform and layout animations and keeps fades (v9 §2). */
export default function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion={useReducedMotion() ? "always" : "never"}>{children}</MotionConfig>;
}
