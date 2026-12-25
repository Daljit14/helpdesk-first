import { notFound } from "next/navigation";
import { AlertTriangle, Bell, CheckCircle2, Clock, Inbox } from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import {
  getNotificationCounts,
  getNotificationOutbox,
} from "@/app/actions/notifications";
import { NotificationOutbox } from "@/components/admin/notification-outbox";
import {
  AdminHero,
  AdminPage,
  HeroChip,
  Panel,
  StatGrid,
  StatTile,
} from "@/components/admin/ui/admin-kit";

export const dynamic = "force-dynamic";

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const session = await requireAdminPage("/admin/notifications");
  if (!session) notFound();
  const { status } = await searchParams;
  const [rows, stats] = await Promise.all([
    getNotificationOutbox(session.organizationId, status),
    getNotificationCounts(session.organizationId),
  ]);
  if (!rows || !stats) notFound();
  const deliveryRate = stats.total > 0 ? stats.sent / stats.total : 0;
  const current = status ?? "all";
  const filterLink = (value: string) =>
    value === "all"
      ? "/admin/notifications#outbox"
      : `/admin/notifications?status=${value}#outbox`;
  return (
    <AdminPage>
      <AdminHero
        eyebrow="Data & security"
        title="Notifications"
        description="Pending, sent, skipped, and dead outbox notifications, including SLA breach alerts."
        icon={Bell}
        tone="sunset"
      >
        <div className="flex flex-wrap gap-2">
          <HeroChip label="In outbox" value={stats.total} />
          <HeroChip
            label="Waiting"
            value={stats.pending}
            pulse={stats.pending > 0}
          />
          <HeroChip label="Dead" value={stats.dead} />
          <HeroChip label="Skipped" value={stats.skipped} />
          <HeroChip
            label="SLA alerts"
            value={stats.slaAlerts}
            pulse={stats.slaAlerts > 0}
          />
        </div>
      </AdminHero>

      <StatGrid>
        <StatTile
          label="Total"
          value={stats.total}
          icon={Inbox}
          hint="all notifications"
          href={filterLink("all")}
          active={current === "all"}
        />
        <StatTile
          label="Pending"
          value={stats.pending}
          icon={Clock}
          tone="warn"
          hint="pending or sending"
          href={filterLink("pending,sending")}
          active={current === "pending,sending"}
        />
        <StatTile
          label="Sent"
          value={stats.sent}
          icon={CheckCircle2}
          tone="good"
          progress={deliveryRate}
          href={filterLink("sent")}
          active={current === "sent"}
          hint={`${Math.round(deliveryRate * 100)}% delivered`}
        />
        <StatTile
          label="Failed or dead"
          value={stats.failed}
          icon={AlertTriangle}
          tone="danger"
          href={filterLink("failed,dead")}
          active={current === "failed,dead"}
        />
      </StatGrid>

      <Panel
        id="outbox"
        title="Outbox"
        description="Filter by status and replay dead notifications."
        icon={Bell}
      >
        <NotificationOutbox
          rows={rows}
          status={current}
          canReplay={session.role === "org_admin"}
        />
      </Panel>
    </AdminPage>
  );
}
