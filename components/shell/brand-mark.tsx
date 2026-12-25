import { cn } from "@/lib/utils";

/**
 * HelpDesk First logo: a chat bubble (support) in a violet-to-cyan
 * gradient with a white pulse line (live device checks) and a small
 * marigold spark. On first paint the bubble pops in, the pulse draws
 * itself and the spark lights up; hovering the brand link replays it.
 * The animation lives in app/motion.css and is off for reduced motion.
 * Decorative; always pair it with the visible "HelpDesk First" name.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "hf-logomark relative inline-flex h-9 w-9 shrink-0 items-center justify-center",
        className
      )}
    >
      <svg viewBox="0 0 32 32" className="hf-logo h-full w-full">
        <defs>
          <linearGradient
            id="hf-logo-gradient"
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="0"
            x2="32"
            y2="32"
          >
            <stop offset="0" stopColor="#a855f7" />
            <stop offset="0.5" stopColor="#6366f1" />
            <stop offset="1" stopColor="#06b6d4" />
          </linearGradient>
        </defs>
        <g className="hf-logo-bubble" fill="url(#hf-logo-gradient)">
          <rect x="2" y="2" width="28" height="24.5" rx="8" />
          <path d="M6 22 14 26 7.6 30.3Q5.9 31.2 5.9 29.4Z" />
        </g>
        <path
          className="hf-logo-pulse"
          d="M7.5 15.2h3.6l2.2-4.6 3.5 8.6 2.4-5.4 1.3 1.4h4"
          pathLength={1}
          fill="none"
          stroke="#fff"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          className="hf-logo-spark"
          cx="25.6"
          cy="6.4"
          r="2.6"
          fill="#ffc24b"
          stroke="#fff"
          strokeWidth={1.2}
        />
      </svg>
    </span>
  );
}

/** Friendly assistant robot used in the sidebar helper card. Decorative. */
export function AssistantBot({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 44 44"
      aria-hidden
      className={cn("h-12 w-12 shrink-0 overflow-visible", className)}
    >
      <path
        d="M22 10V4"
        stroke="var(--primary)"
        strokeWidth={3}
        strokeLinecap="round"
      />
      <circle cx="22" cy="4" r="3" fill="#ffc24b" />
      <rect x="6" y="10" width="32" height="24" rx="8" fill="var(--primary)" />
      <g>
        <circle cx="16" cy="22" r="3" fill="var(--primary-foreground)" />
        <circle cx="28" cy="22" r="3" fill="var(--primary-foreground)" />
      </g>
      <path
        d="M17 28q5 3 10 0"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}
