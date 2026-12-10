"use client";

import { MotionConfig } from "motion/react";
import { useEffect, type ReactNode } from "react";
import { installGestures, useReducedMotion } from "@/lib/motion";

/**
 * With reduced motion on, `motion` drops transform and layout animations and keeps fades (v9 §2).
 * Also installs press, hover lift and invalid-input shake for the whole app.
 */
export default function MotionProvider({ children }: { children: ReactNode }) {
  useEffect(installGestures, []);
  return <MotionConfig reducedMotion={useReducedMotion() ? "always" : "never"}>{children}</MotionConfig>;
}
