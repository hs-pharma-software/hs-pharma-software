"use client";

import { useEffect } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { DUR, EASE_OUT } from "@/lib/motion";

/** A total that rolls to its new value when a line is added or changed. */
export function Rolling({ value, format = (n) => n.toFixed(2) }: { value: number; format?: (n: number) => string }) {
  const safe = Number.isFinite(value) ? value : 0;
  const now = useMotionValue(safe);
  const text = useTransform(now, (v) => format(v));
  const still = useReducedMotion();
  useEffect(() => {
    if (still) { now.set(safe); return; }
    const run = animate(now, safe, { duration: DUR.slow * 1.4, ease: EASE_OUT });
    return () => run.stop();
  }, [safe, now, still]);
  return <motion.span className="tabular-nums">{text}</motion.span>;
}
