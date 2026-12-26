import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DeleteAccount } from "@/components/account/delete-account";
import { PageHeader } from "@/components/ui/page-header";
import {
  DELETION_GRACE_DAYS,
  getScheduledDeletion,
} from "@/lib/account/deletion";
import {
  isAccountDataEnabled,
  isAccountDeletionEnabled,
} from "@/lib/account/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/supabase/user";

export const metadata: Metadata = {
  title: "Your account",
  robots: { index: false },
};

export default async function AccountPage() {
  if (!isAccountDataEnabled()) notFound();
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/account");
  const deletionEnabled = isAccountDeletionEnabled();
  const scheduled = deletionEnabled
    ? await getScheduledDeletion(createAdminClient(), user.id)
    : null;

  return (
    <section className="flex flex-1 flex-col px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto grid w-full max-w-2xl gap-6">
        <PageHeader title="Your account" description={user.email} />
        <section
          aria-labelledby="your-data"
          className="grid gap-3 rounded-2xl border border-border bg-card p-5"
        >
          <h2 id="your-data" className="text-xl font-semibold">
            Download your data
          </h2>
          <p className="text-sm">
            Your account details, tickets, messages, bookmarks and guide
            progress, in one JSON file. Files you uploaded are listed; download
            them from each ticket.
          </p>
          {/* A plain link: the browser saves the file. */}
          <a
            href="/api/account/export"
            download
            className="justify-self-start rounded-full bg-primary px-5 py-2.5 font-semibold text-primary-foreground"
          >
            Download my data
          </a>
        </section>
        {deletionEnabled && (
          <DeleteAccount
            graceDays={DELETION_GRACE_DAYS}
            scheduledFor={
              scheduled &&
              new Intl.DateTimeFormat("en-US", {
                dateStyle: "long",
                timeZone: "UTC",
              }).format(new Date(scheduled))
            }
          />
        )}
      </div>
    </section>
  );
}
