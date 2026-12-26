"use client";

import { useActionState } from "react";
import {
  cancelAccountDeletion,
  requestAccountDeletion,
} from "@/app/actions/account";

export function DeleteAccount({
  scheduledFor,
  graceDays,
}: {
  /** Already formatted, so server and browser agree on the time zone. */
  scheduledFor: string | null;
  graceDays: number;
}) {
  const [requested, request, requesting] = useActionState(
    requestAccountDeletion,
    null
  );
  const [cancelled, cancel, cancelling] = useActionState(
    cancelAccountDeletion,
    null
  );
  const error = scheduledFor ? cancelled?.error : requested?.error;

  return (
    <section
      aria-labelledby="delete-account"
      className="grid gap-3 rounded-2xl border border-border bg-card p-5"
    >
      <h2 id="delete-account" className="text-xl font-semibold">
        Delete your account
      </h2>
      {scheduledFor ? (
        <form action={cancel} className="grid gap-3">
          <p role="status">
            Your account will be deleted on <strong>{scheduledFor}</strong>. You
            can keep using it until then.
          </p>
          <button
            type="submit"
            disabled={cancelling}
            className="justify-self-start rounded-full border border-border px-5 py-2.5 font-semibold disabled:opacity-60"
          >
            {cancelling ? "Cancelling…" : "Keep my account"}
          </button>
        </form>
      ) : (
        <form action={request} className="grid gap-3">
          <p className="text-sm">
            We wait {graceDays} days, so you can change your mind. Then we
            remove your messages, files, bookmarks and sign-in. This can&apos;t
            be undone.
          </p>
          <p className="text-sm text-muted-foreground">
            Your support team keeps a record that each ticket existed, its
            category and dates, and their own replies. Open tickets lose your
            description, so close them or finish them first.
          </p>
          <label className="grid gap-1.5 text-sm font-semibold">
            Type your email address to confirm
            <input
              name="email"
              type="email"
              required
              autoComplete="off"
              className="h-11 max-w-sm rounded-xl border border-input bg-background px-3 font-normal"
            />
          </label>
          <button
            type="submit"
            disabled={requesting}
            className="justify-self-start rounded-full bg-destructive px-5 py-2.5 font-semibold text-white disabled:opacity-60"
          >
            {requesting ? "Scheduling…" : "Delete my account"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
