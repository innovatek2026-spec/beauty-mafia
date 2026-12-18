"use client";

import { createElement, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * Shows a name in full, never with "…": it wraps up to `lines` lines and, if it still does not fit,
 * shrinks its font step by step down to `min` px. The starting size is whatever the CSS gives.
 * `vertical` fits along the block's height instead (writing-mode: vertical-rl names with a max-height).
 * `stack` adds data-stack="1" to the closest element matching that selector when even `min` px does not fit,
 * so a crowded header can move the name onto its own row (and fits again there).
 * `within` also shrinks it while it sticks out of the closest element matching that selector (e.g. a clipped stage).
 */
export function FitText({ as = "span", className, children, lines = 2, min = 12, vertical = false, stack, style, hidden, within }: {
  as?: "span" | "strong" | "b" | "h1" | "div"; className?: string; children: ReactNode; lines?: number; min?: number; vertical?: boolean; stack?: string; style?: CSSProperties; hidden?: boolean; within?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const text = typeof children === "string" ? children : "";
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const host = stack ? (el.closest(stack) as HTMLElement | null) : null;
    const box = within ? (el.closest(within) as HTMLElement | null) : null;
    const sticksOut = () => {
      if (!box) return false;
      // Layout offsets (not getBoundingClientRect), so an entrance animation's transform does not skew the check.
      let top = 0, left = 0, node: HTMLElement | null = el;
      while (node && node !== box) { top += node.offsetTop; left += node.offsetLeft; node = node.offsetParent as HTMLElement | null; }
      if (node !== box) return false;
      return top < -1 || left < -1 || top + el.offsetHeight > box.clientHeight + 1 || left + el.offsetWidth > box.clientWidth + 1;
    };
    const overflows = () => {
      if (sticksOut()) return true;
      if (vertical) return el.scrollHeight > el.clientHeight + 1;
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > lh * lines + 2;
    };
    const fit = () => {
      el.style.fontSize = "";
      const start = parseFloat(getComputedStyle(el).fontSize) || 16;
      let size = start;
      while (overflows() && size > min) { size = Math.max(min, size - 1); el.style.fontSize = `${size}px`; }
      if (host) {
        const crowded = overflows();
        if (crowded && host.dataset.stack !== "1") { host.dataset.stack = "1"; fit(); return; }
      }
    };
    const run = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (host) delete host.dataset.stack; fit(); }); };
    fit();
    const ro = new ResizeObserver(run);
    ro.observe(el.parentElement ?? el);
    document.fonts?.ready.then(run).catch(() => {});
    return () => { ro.disconnect(); cancelAnimationFrame(frame); };
  }, [text, lines, min, vertical, stack, within]);
  return createElement(as, { ref, className: `fit-text ${className ?? ""}`.trim(), style, "aria-hidden": hidden || undefined }, children);
}
