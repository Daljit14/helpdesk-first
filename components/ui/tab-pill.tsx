"use client";

import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";

/**
 * A highlight that glides from the old tab to the newly selected one,
 * instead of the colour jumping between buttons.
 *
 * Put <TabPill> as the first child of a `relative` tablist. It measures
 * the tab with aria-selected="true" and sits behind it. Until it has
 * measured (first paint, no JS, tests) the list keeps no data-pill-ready
 * attribute, so the selected tab keeps its own background.
 */
export function TabPill({
  listRef,
  activeKey,
}: {
  listRef: RefObject<HTMLElement | null>;
  activeKey: string;
}) {
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    function measure() {
      const current = listRef.current;
      const active = current?.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"]'
      );
      if (!current || !active) {
        current?.removeAttribute("data-pill-ready");
        setStyle(null);
        return;
      }
      setStyle({
        width: active.offsetWidth,
        height: active.offsetHeight,
        transform: `translate(${active.offsetLeft}px, ${active.offsetTop}px)`,
        borderRadius: getComputedStyle(active).borderRadius,
      });
      current.setAttribute("data-pill-ready", "");
    }

    // Measure after layout settles; the ResizeObserver keeps it in place
    // when tabs wrap or the window changes size.
    const frame = requestAnimationFrame(measure);
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(list);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [listRef, activeKey]);

  if (!style) return null;
  return <span aria-hidden="true" className="hf-tab-pill" style={style} />;
}
