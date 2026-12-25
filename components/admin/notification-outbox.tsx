"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Bell, CheckCircle2, Inbox, Mail, RotateCcw } from "lucide-react";
import { replayNotifications } from "@/app/actions/notifications";
import {
  EmptyState,
  StatusPill,
  type StatTone,
} from "@/components/admin/ui/admin-kit";

type Row = {
  id: string;
  event_type: string;
  channel: string;
  subject: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
};

const FIELD =
  "h-10 w-full min-w-0 rounded-xl border border-border bg-muted px-3 text-sm text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const PRIMARY_BUTTON =
  "inline-flex h-10 w-fit items-center gap-2 rounded-full bg-foreground px-4 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-60";

const STATUS_TONE: Record<string, StatTone> = {
  pending: "warn",
  sending: "info",
  sent: "good",
  failed: "danger",
  dead: "danger",
  skipped: "neutral",
};

function formatTimestamp(value: string) {
  return new Date(value).toLocaleString();
}

export function NotificationOutbox({
  rows,
  canReplay,
  status = "all",
}: {
  rows: Row[];
  canReplay: boolean;
  /** Status the server filtered by ("all" for every status). */
  status?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [loading, startLoading] = useTransition();

  function changeStatus(value: string) {
    setSelected(new Set());
    startLoading(() => {
      router.replace(
        value === "all" ? pathname : `${pathname}?status=${value}`,
        { scroll: false }
      );
    });
  }

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  function replay() {
    if (selected.size === 0) return;
    startTransition(async () => {
      const result = await replayNotifications(Array.from(selected));
      if ("error" in result) setNotice(result.error ?? null);
      else setNotice(`Replayed ${result.replayed} notification(s).`);
      setSelected(new Set());
      router.refresh();
    });
  }

  return (
    <div className="grid gap-4">
      {notice && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-border bg-muted p-3 text-sm"
        >
          <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden />
          {notice}
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="grid w-full max-w-xs gap-1.5 text-sm font-medium">
          Filter by status
          <select
            value={status}
            onChange={(event) => changeStatus(event.target.value)}
            aria-busy={loading}
            className={FIELD}
          >
            <option value="all">All</option>
            <option value="pending,sending">Pending or sending</option>
            <option value="failed,dead">Failed or dead</option>
            <option value="pending">Pending</option>
            <option value="sending">Sending</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
            <option value="dead">Dead</option>
            <option value="skipped">Skipped</option>
          </select>
        </label>
        {canReplay && selected.size > 0 && (
          <button
            type="button"
            disabled={pending}
            onClick={replay}
            className={PRIMARY_BUTTON}
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
            Replay selected ({selected.size})
          </button>
        )}
      </div>
      {rows.length === 0 && status === "all" ? (
        <EmptyState
          icon={Inbox}
          title="No notifications yet"
          body="Emails and alerts queued by ticket events will show up here."
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="Nothing with this status"
          body="Pick another status to see more notifications."
        />
      ) : (
        <ul className={`grid gap-3 ${loading ? "opacity-60" : ""}`}>
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-card p-4"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                  <Mail className="h-4 w-4" aria-hidden />
                </span>
                <div className="grid min-w-0 gap-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    <span>{row.event_type}</span>
                    <span className="text-muted-foreground">
                      · {row.channel}
                    </span>
                    <StatusPill
                      tone={STATUS_TONE[row.status] ?? "neutral"}
                      pulse={row.status === "sending"}
                    >
                      {row.status}
                    </StatusPill>
                  </div>
                  <p className="max-w-xl truncate">{row.subject}</p>
                  {row.last_error && (
                    <p className="break-words text-xs text-status-danger">
                      {row.last_error}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Attempts {row.attempts} · {formatTimestamp(row.created_at)}
                  </p>
                </div>
              </div>
              {canReplay && row.status === "dead" && (
                <input
                  type="checkbox"
                  aria-label={`Select ${row.subject} for replay`}
                  className="mt-1 h-4 w-4 accent-primary"
                  checked={selected.has(row.id)}
                  onChange={() => toggle(row.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {rows.length >= 50 && (
        <p className="text-xs text-muted-foreground">
          Showing the latest 50. Pick a status to narrow the list.
        </p>
      )}
    </div>
  );
}
