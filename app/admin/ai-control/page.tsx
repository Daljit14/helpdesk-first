import type { Metadata } from "next";
import { Building2, Globe2, OctagonX } from "lucide-react";
import { AiStopControls } from "@/components/admin/ai-stop-controls";
import {
  AdminHero,
  AdminPage,
  HeroChip,
  Panel,
} from "@/components/admin/ui/admin-kit";
import { getAiStopState, type AiStop } from "@/lib/admin/ai-stop";
import { requireAdminPage } from "@/lib/admin/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Stop AI",
  robots: { index: false, follow: false },
};

function StateLine({ stop }: { stop: AiStop | null }) {
  return (
    <p className="mb-4 text-sm font-bold">
      {stop
        ? `Stopped since ${new Date(stop.setAt).toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`
        : "Not stopped"}
    </p>
  );
}

export default async function AiControlPage() {
  const session = await requireAdminPage("/admin/ai-control");
  const state = await getAiStopState(session);
  const stopped = Boolean(state.everywhere || state.organization);
  return (
    <AdminPage>
      <AdminHero
        eyebrow="Safety"
        title="Stop AI"
        description="Stops AI within seconds. Tickets, guides and staff replies keep working."
        icon={OctagonX}
        tone="aurora"
      >
        <HeroChip
          label="AI"
          value={
            state.readFailed ? "Unknown" : stopped ? "Stopped" : "Not stopped"
          }
        />
      </AdminHero>
      {state.readFailed && (
        <p role="alert" className="text-sm font-bold text-destructive">
          The current state could not be read. Reload the page. You can still
          press stop.
        </p>
      )}
      <Panel
        title="This organization"
        description="Stops the AI agent and all AI fixes. Chats in progress go to a person. General answers in the assistant keep working."
        icon={Building2}
      >
        <StateLine stop={state.organization} />
        <AiStopControls
          scope="organization"
          stopped={Boolean(state.organization)}
          automatic={Boolean(state.organization?.automatic)}
          canResume={session.role === "org_admin"}
        />
      </Panel>
      {session.isPlatformAdmin && (
        <Panel
          title="Everywhere"
          description="Stops all AI in every organization, including assistant answers and ticket sorting. People get the written guides instead."
          icon={Globe2}
        >
          <StateLine stop={state.everywhere} />
          {state.everywhere?.automatic && (
            <div className="mb-4">
              <p className="mb-3 text-sm text-muted-foreground">
                A safety limit has stopped AI actions, but assistant answers
                still run. Press stop to turn those off too.
              </p>
              <AiStopControls
                scope="global"
                stopped={false}
                automatic={false}
                canResume
              />
            </div>
          )}
          {!state.everywhere?.automatic && (
            <AiStopControls
              scope="global"
              stopped={Boolean(state.everywhere)}
              automatic={false}
              canResume
            />
          )}
        </Panel>
      )}
      {!session.isPlatformAdmin && state.everywhere && (
        <p className="text-sm font-bold">
          AI actions are also stopped in every organization by the platform.
        </p>
      )}
    </AdminPage>
  );
}
