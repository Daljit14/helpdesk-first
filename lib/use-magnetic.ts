"use client";

import { useEffect, useRef } from "react";

/**
 * "Magnetic" button: while a mouse is over the element it leans a few
 * pixels toward the pointer, then springs back when the pointer leaves.
 * Mouse and trackpad only (touch has no hover), and off for people who
 * ask for reduced motion. Pair with the `hf-magnetic` class, which adds
 * the spring transition on the `translate` property.
 */
export function useMagnetic<T extends HTMLElement>(strength = 0.3, max = 6) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window.matchMedia !== "function") return;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!finePointer.matches || reduced.matches) return;

    const clamp = (n: number) => Math.max(-max, Math.min(max, n));
    const move = (event: PointerEvent) => {
      const box = el.getBoundingClientRect();
      const dx = event.clientX - (box.left + box.width / 2);
      const dy = event.clientY - (box.top + box.height / 2);
      el.style.translate = `${clamp(dx * strength)}px ${clamp(dy * strength)}px`;
    };
    const leave = () => {
      el.style.translate = "";
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.style.translate = "";
    };
  }, [strength, max]);

  return ref;
}
