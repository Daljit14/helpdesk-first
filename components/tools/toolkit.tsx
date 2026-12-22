"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Lock, RefreshCw, Stethoscope } from "lucide-react";
import { cn } from "@/lib/utils";
import { CheckupReport, useFullCheckup } from "./full-checkup";
import { CATALOG, CATALOG_GROUPS, isCatalogId } from "./tool-catalog";
import { ToolRenderer } from "./tool-renderer";

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function scrollToPanel(id: string) {
  window.setTimeout(() => {
    document.getElementById(id)?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start",
    });
  }, 60);
}

export function Toolkit() {
  const [open, setOpen] = useState<string | null>(null);
  const checkup = useFullCheckup();
  const reportRef = useRef<HTMLDivElement | null>(null);

  // Deep links like /tools#camera open that tool.
  useEffect(() => {
    const fromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (isCatalogId(id)) {
        setOpen(id);
        scrollToPanel(id);
      }
    };
    queueMicrotask(fromHash);
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  function toggle(id: string) {
    const next = open === id ? null : id;
    setOpen(next);
    try {
      window.history.replaceState(
        null,
        "",
        next ? `#${next}` : window.location.pathname + window.location.search
      );
    } catch {
      // ignore
    }
    if (next) scrollToPanel(next);
  }

  function runCheckup() {
    void checkup.run();
    window.setTimeout(
      () =>
        reportRef.current?.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "nearest",
        }),
      80
    );
  }

  const runningCheckup = checkup.phase === "running";

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-8">
      {/* ---------- Hero ---------- */}
      <header className="hf-rise pt-2 sm:pt-6">
        <p className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <Lock className="h-3.5 w-3.5" aria-hidden />
          Private by design
        </p>
        <h1 className="mt-1 text-[28px] font-semibold leading-tight tracking-[-0.01em] sm:text-[32px]">
          Toolkit
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] text-muted-foreground">
          Quick self-checks for your device and connection — nothing leaves your
          browser.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={runCheckup}
            disabled={runningCheckup}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-70"
          >
            {runningCheckup ? (
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Stethoscope className="h-4 w-4" aria-hidden />
            )}
            {runningCheckup
              ? "Running check-up…"
              : checkup.phase === "done"
                ? "Run check-up again"
                : "Run a full check-up"}
          </button>
          <span className="text-sm text-muted-foreground">
            6 automatic checks · about 5 seconds · {Object.keys(CATALOG).length}{" "}
            tools in all
          </span>
        </div>
      </header>

      <div ref={reportRef} className="scroll-mt-24 empty:hidden">
        {checkup.phase !== "idle" && <CheckupReport state={checkup} />}
      </div>

      {/* ---------- Tool groups ---------- */}
      {CATALOG_GROUPS.map((group, gi) => {
        const openHere = open && group.tools.includes(open) ? open : null;
        return (
          <section
            key={group.id}
            id={`group-${group.id}`}
            aria-labelledby={`group-${group.id}-heading`}
            className="hf-rise"
            style={{ animationDelay: `${0.05 * gi}s` }}
          >
            <h2
              id={`group-${group.id}-heading`}
              className="text-2xl font-extrabold"
            >
              {group.title}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {group.description}
            </p>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.tools.map((id, i) => {
                const meta = CATALOG[id];
                const Icon = meta.icon;
                const expanded = open === id;
                return (
                  <li
                    key={id}
                    className="hf-pop"
                    style={{ animationDelay: `${0.05 * gi + i * 0.06}s` }}
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={expanded ? `tool-panel-${id}` : undefined}
                      onClick={() => toggle(id)}
                      className={cn(
                        "hf-tool-tile group flex h-full w-full items-center gap-3.5 rounded-2xl border p-4 text-left transition-[transform,border-color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25",
                        expanded
                          ? "border-primary bg-secondary text-secondary-foreground shadow-sm"
                          : "border-border bg-card hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
                      )}
                    >
                      <span className="hf-tool-tile-icon flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#7c5cff,#d946ef)] text-white shadow-[0_10px_24px_-12px_#7c5cff]">
                        <Icon className="h-6 w-6" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-extrabold">
                          {meta.label}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {meta.blurb}
                        </span>
                      </span>
                      <ChevronDown
                        className={cn(
                          "h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-300",
                          expanded && "rotate-180 text-primary"
                        )}
                        aria-hidden
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
            {openHere && (
              <div
                key={openHere}
                id={openHere}
                className="hf-swap mt-4 scroll-mt-24"
              >
                <div id={`tool-panel-${openHere}`}>
                  <ToolRenderer
                    id={openHere}
                    onSpeedTest={() => toggle("speed-test")}
                  />
                </div>
              </div>
            )}
          </section>
        );
      })}

      <p className="flex items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        <Lock className="h-4 w-4" aria-hidden />
        These checks run only in your browser. Results are never uploaded — you
        choose what to copy into a ticket.
      </p>
    </div>
  );
}
