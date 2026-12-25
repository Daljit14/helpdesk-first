/**
 * Shared building blocks for every admin page (Aurora design).
 *
 * Server-component friendly: nothing here uses hooks, so pages that are
 * server components can import these directly. Only `CountUp` (a client
 * component) is rendered inside for animated numbers.
 */
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CountUp } from "@/components/admin/ops/visuals";

export type HeroTone =
  "aurora" | "ocean" | "sunset" | "forest" | "midnight" | "rose";

export type StatTone =
  "primary" | "good" | "warn" | "danger" | "info" | "neutral";

const STAT_TONE: Record<StatTone, string> = {
  primary: "bg-secondary text-secondary-foreground",
  good: "bg-status-success/15 text-status-success",
  warn: "bg-status-warning/15 text-status-warning",
  danger: "bg-status-danger/15 text-status-danger",
  info: "bg-status-info/15 text-status-info",
  neutral: "bg-muted text-muted-foreground",
};

const BAR_TONE: Record<StatTone, string> = {
  primary: "hf-adm-bar",
  good: "bg-status-success",
  warn: "bg-status-warning",
  danger: "bg-status-danger",
  info: "bg-status-info",
  neutral: "bg-muted-foreground",
};

/** Full-width page wrapper. Tables inside get the Aurora table styling. */
export function AdminPage({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`adm-page mx-auto w-full max-w-[1600px] space-y-5 px-4 py-6 sm:px-6 lg:px-8 ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * Page heading in the help site's style: plain title and description on the
 * page, with any small facts (chips) and actions underneath. `icon` and
 * `tone` are kept so existing pages don't need to change; the help site
 * shows no icon or colour in its page headings.
 */
export function AdminHero({
  eyebrow,
  title,
  description,
  actions,
  children,
}: {
  eyebrow?: ReactNode;
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  tone?: HeroTone;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="hf-rise pb-1 pt-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          {eyebrow && (
            <p className="text-[13px] font-medium text-muted-foreground">
              {eyebrow}
            </p>
          )}
          <h1 className="mt-1 text-[28px] font-semibold leading-tight tracking-[-0.01em] sm:text-[32px]">
            {title}
          </h1>
          {description && (
            <p className="mt-2 max-w-2xl text-[15px] text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </header>
  );
}

/** Small grey pill for a fact under a page heading. */
export function HeroChip({
  label,
  value,
  pulse = false,
}: {
  label: string;
  value: ReactNode;
  pulse?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1 text-[13px]">
      {pulse && (
        <span className="h-2 w-2 rounded-full bg-status-success" aria-hidden />
      )}
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </span>
  );
}

/** Outline pill button, like the help site's secondary buttons. */
export const heroButton =
  "inline-flex h-9 items-center gap-2 rounded-full border border-border bg-background px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60";
/** Solid black pill button, like the help site's main buttons. */
export const heroButtonSolid =
  "inline-flex h-9 items-center gap-2 rounded-full bg-foreground px-3.5 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-60";

export function StatGrid({
  children,
  columns = 4,
}: {
  children: ReactNode;
  columns?: 3 | 4 | 5 | 6;
}) {
  const cols = {
    3: "sm:grid-cols-3",
    4: "sm:grid-cols-2 xl:grid-cols-4",
    5: "sm:grid-cols-3 xl:grid-cols-5",
    6: "sm:grid-cols-3 xl:grid-cols-6",
  }[columns];
  return <div className={`grid grid-cols-2 gap-3 ${cols}`}>{children}</div>;
}

/**
 * Animated number tile. `progress` (0–1) draws a small meter. With `href`
 * the whole tile is a link (for example to a filtered list); `active` marks
 * the tile whose filter is showing.
 */
export function StatTile({
  label,
  value,
  icon: Icon,
  tone = "primary",
  hint,
  progress,
  decimals,
  suffix,
  href,
  active = false,
}: {
  label: string;
  value: number | string;
  icon: LucideIcon;
  tone?: StatTone;
  hint?: ReactNode;
  index?: number;
  progress?: number;
  decimals?: number;
  suffix?: string;
  href?: string;
  active?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-muted-foreground">
          {label}
        </span>
        <span
          className={`flex h-8 w-8 items-center justify-center rounded-[10px] ${STAT_TONE[tone]}`}
        >
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      </span>
      <span className="text-[28px] font-semibold leading-tight tabular-nums">
        {typeof value === "number" ? (
          <CountUp value={value} decimals={decimals} suffix={suffix} />
        ) : (
          value
        )}
      </span>
      {progress !== undefined && (
        <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
          <span
            className={`block h-full rounded-full ${BAR_TONE[tone]}`}
            style={{
              width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`,
            }}
          />
        </span>
      )}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  const base = "flex flex-col gap-1.5 rounded-2xl border bg-card p-4";
  if (!href) return <div className={`${base} border-border`}>{body}</div>;
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={`${base} transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        active ? "border-foreground" : "border-border"
      }`}
    >
      {body}
    </Link>
  );
}

/** Card section with an icon heading. */
export function Panel({
  title,
  description,
  icon: Icon,
  actions,
  children,
  id,
  className = "",
  flush = false,
}: {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
  delay?: number;
  id?: string;
  className?: string;
  flush?: boolean;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={`scroll-mt-24 overflow-hidden rounded-2xl border border-border bg-card ${className}`}
    >
      <div
        className={`flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6 ${
          flush ? "border-b border-border pb-4" : ""
        }`}
      >
        <div className="flex min-w-0 items-start gap-3">
          {Icon && (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <Icon className="h-4 w-4" aria-hidden />
            </span>
          )}
          <div className="min-w-0">
            <h2 id={headingId} className="text-lg font-semibold">
              {title}
            </h2>
            {description && (
              <p className="text-sm text-muted-foreground">{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className={flush ? "" : "px-5 pb-5 pt-4 sm:px-6"}>{children}</div>
    </section>
  );
}

/** Friendly animated empty state. */
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
        <Icon className="h-6 w-6" aria-hidden />
      </span>
      <p className="mt-1 font-semibold">{title}</p>
      {body && <p className="max-w-md text-sm text-muted-foreground">{body}</p>}
      {action}
    </div>
  );
}

/** Horizontal animated bars; good for "count by X" breakdowns. */
export function BarRows({
  items,
  empty = "Nothing to show yet.",
  tone = "primary",
}: {
  items: { key: string; count: number; hint?: string }[];
  empty?: string;
  tone?: StatTone;
}) {
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item.key} className="space-y-1.5 text-[13px] font-medium">
          <span className="flex justify-between gap-3">
            <span className="truncate">{item.key}</span>
            <span className="text-muted-foreground tabular-nums">
              {item.hint ?? item.count}
            </span>
          </span>
          <span className="block h-2 overflow-hidden rounded-full bg-muted">
            <span
              className={`block h-full rounded-full ${BAR_TONE[tone]}`}
              style={{ width: `${(item.count / max) * 100}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Small coloured status pill. */
export function StatusPill({
  tone,
  children,
  pulse = false,
}: {
  tone: StatTone;
  children: ReactNode;
  pulse?: boolean;
}) {
  const dot = {
    primary: "bg-primary",
    good: "bg-status-success",
    warn: "bg-status-warning",
    danger: "bg-status-danger",
    info: "bg-status-info",
    neutral: "bg-muted-foreground",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${STAT_TONE[tone]}`}
    >
      <span className="relative h-1.5 w-1.5" aria-hidden>
        {pulse && (
          <span className={`hf-ping absolute inset-0 rounded-full ${dot}`} />
        )}
        <span className={`absolute inset-0 rounded-full ${dot}`} />
      </span>
      {children}
    </span>
  );
}
