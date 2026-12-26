import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ListChecks } from "lucide-react";
import { SetupChecklist } from "@/components/admin/setup-checklist";
import {
  AdminHero,
  AdminPage,
  HeroChip,
  Panel,
} from "@/components/admin/ui/admin-kit";
import { requireAdminPage } from "@/lib/admin/auth";
import {
  buildSetupSteps,
  loadSetupFacts,
  setupProgress,
} from "@/lib/admin/org-setup";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Setup",
  robots: { index: false, follow: false },
};

export default async function SetupPage() {
  const session = await requireAdminPage("/admin/setup");
  if (session.role !== "org_admin") notFound();
  const steps = buildSetupSteps(await loadSetupFacts(session.organizationId));
  const { done, total } = setupProgress(steps);
  return (
    <AdminPage>
      <AdminHero
        eyebrow="Your organization"
        title="Setup"
        description="Connect these once. Each one lets the AI solve more tickets without your staff."
        icon={ListChecks}
      >
        <HeroChip label="Done" value={`${done} of ${total}`} />
      </AdminHero>
      <Panel
        title="What to connect"
        description="Do them in any order. The AI reads only what it needs, and connecting something doesn't let it make changes by itself."
        icon={ListChecks}
      >
        <SetupChecklist steps={steps} />
      </Panel>
    </AdminPage>
  );
}
