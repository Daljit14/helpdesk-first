import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getTickets } from "@/lib/guides-data";
import { getCurrentUser } from "@/lib/supabase/user";
import { TicketsTable } from "@/components/tickets-table";
import { PushSubscribeButton } from "@/components/push-subscribe-button";
import { NotificationPreferencesCard } from "@/components/notification-preferences";
import { getNotificationPreferences } from "@/app/actions/preferences";
import {
  isSecureAttachmentsEnabled,
  isTicketWorkflowEnabled,
  isUserPortalEnabled,
} from "@/lib/admin/flags";
import { createClient } from "@/lib/supabase/server";
import { isAccountDataEnabled } from "@/lib/account/flags";
import { isUiV2Enabled } from "@/lib/ui-v2";
import { PageHeader } from "@/components/ui/page-header";

export const metadata: Metadata = {
  title: "My tickets",
};

export default async function TicketsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/tickets");
  const portalEnabled = isTicketWorkflowEnabled() && isUserPortalEnabled();
  const uiV2 = isUiV2Enabled();
  const tickets = await getTickets(user.id, portalEnabled);
  const preferences = await getNotificationPreferences();
  const secureAttachmentsEnabled = isSecureAttachmentsEnabled();
  const attachmentCounts = new Map<string, number>();
  if (secureAttachmentsEnabled) {
    const supabase = await createClient();
    const { data: attachments } = await supabase
      .from("ticket_attachments")
      .select("ticket_id")
      .eq("uploader_id", user.id)
      .not("ticket_id", "is", null)
      .neq("status", "deleted");
    for (const attachment of attachments ?? []) {
      if (attachment.ticket_id) {
        attachmentCounts.set(
          attachment.ticket_id,
          (attachmentCounts.get(attachment.ticket_id) ?? 0) + 1
        );
      }
    }
  }
  const ticketsWithCounts = tickets.map((ticket) => ({
    ...ticket,
    attachmentCount: attachmentCounts.get(ticket.id) ?? 0,
  }));

  return (
    <section className="flex flex-1 flex-col px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-4xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <PageHeader
            title="My tickets"
            description={
              portalEnabled
                ? "Describe a problem once — track replies and confirm the fix here."
                : undefined
            }
          />
          <PushSubscribeButton />
        </div>
        {portalEnabled && (
          <Link
            href="/assistant"
            className={
              uiV2
                ? "v2-touch mb-2 inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 font-medium text-primary-foreground"
                : "glass-pill mb-2 inline-block bg-primary px-5 py-2 text-primary-foreground"
            }
          >
            New ticket
          </Link>
        )}
        {preferences && (
          <div id="notifications">
            <NotificationPreferencesCard
              userId={preferences.userId}
              emailEnabled={preferences.emailEnabled}
              pushEnabled={preferences.pushEnabled}
            />
          </div>
        )}
        {isAccountDataEnabled() && (
          <p className="mt-4 text-sm">
            <Link href="/account" className="underline underline-offset-4">
              Download your data or delete your account
            </Link>
          </p>
        )}
        <div className="mt-6">
          <TicketsTable
            initialTickets={ticketsWithCounts}
            userId={user.id}
            secureAttachmentsEnabled={secureAttachmentsEnabled}
            portalEnabled={portalEnabled}
          />
        </div>
      </div>
    </section>
  );
}
