import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { StatusPill, type StatTone } from "@/components/admin/ui/admin-kit";
import type { SetupStatus, SetupStep } from "@/lib/admin/org-setup";

const LABEL: Record<SetupStatus, [string, StatTone]> = {
  done: ["Done", "good"],
  todo: ["To do", "info"],
  problem: ["Needs attention", "warn"],
  unknown: ["Unknown", "neutral"],
  locked: ["Not available yet", "neutral"],
};

export function SetupChecklist({ steps }: { steps: SetupStep[] }) {
  return (
    <ol className="divide-y divide-border">
      {steps.map((step, index) => {
        const [label, tone] = LABEL[step.status];
        return (
          <li
            key={step.id}
            className="flex flex-col gap-3 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-extrabold">
                  {index + 1}. {step.title}
                </h3>
                <StatusPill tone={tone}>{label}</StatusPill>
              </div>
              <p className="mt-1 text-sm">{step.unlocks}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {step.detail}
              </p>
            </div>
            {step.status !== "locked" && (
              <Link
                href={step.href}
                aria-label={`${step.status === "done" ? "Review" : step.action}: ${step.title}`}
                className={`v2-touch inline-flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-extrabold ${
                  step.status === "todo" || step.status === "problem"
                    ? "bg-primary text-primary-foreground"
                    : "border border-border bg-card text-foreground"
                }`}
              >
                {step.status === "done" ? "Review" : step.action}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}
