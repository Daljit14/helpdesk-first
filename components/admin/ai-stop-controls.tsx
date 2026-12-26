"use client";

import { useState, useTransition } from "react";
import { OctagonX, Play } from "lucide-react";
import { resumeAiAction, stopAiAction } from "@/app/actions/admin-ai-stop";

type Scope = "organization" | "global";

const BASE =
  "v2-touch inline-flex min-h-11 items-center gap-2 rounded-xl px-5 text-sm font-extrabold shadow-sm disabled:cursor-not-allowed disabled:opacity-50";

export function AiStopControls({
  scope,
  stopped,
  automatic,
  canResume,
}: {
  scope: Scope;
  stopped: boolean;
  automatic: boolean;
  canResume: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const where = scope === "global" ? "everywhere" : "for this organization";

  function run(action: (scope: Scope) => Promise<object>) {
    setError("");
    startTransition(async () => {
      try {
        const result = await action(scope);
        if ("error" in result) setError(String(result.error));
      } catch {
        setError("That did not go through. Check the state and try again.");
      }
      setConfirming(false);
    });
  }

  return (
    <div>
      {!stopped ? (
        // One press: in an emergency nobody should have to confirm.
        <button
          type="button"
          disabled={pending}
          onClick={() => run(stopAiAction)}
          className={`${BASE} bg-destructive text-white`}
        >
          <OctagonX className="h-4 w-4" aria-hidden />
          {pending ? "Stopping…" : `Stop AI ${where}`}
        </button>
      ) : automatic ? (
        <p className="text-sm font-semibold text-muted-foreground">
          A safety limit stopped this. Review it in the AI Resolution Center
          before starting again.
        </p>
      ) : !canResume ? (
        <p className="text-sm font-semibold text-muted-foreground">
          An admin has to start AI again.
        </p>
      ) : confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(resumeAiAction)}
            className={`${BASE} bg-primary text-primary-foreground`}
          >
            {pending ? "Starting…" : `Yes, start AI ${where}`}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirming(false)}
            className={`${BASE} border border-border bg-card text-foreground`}
          >
            Keep it stopped
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className={`${BASE} border border-border bg-card text-foreground`}
        >
          <Play className="h-4 w-4" aria-hidden />
          Start AI again {where}
        </button>
      )}
      <p
        role="alert"
        className="mt-2 min-h-5 text-sm font-bold text-destructive"
      >
        {error}
      </p>
    </div>
  );
}
