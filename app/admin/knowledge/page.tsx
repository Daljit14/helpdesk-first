import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  BookOpen,
  CheckCircle2,
  Gauge,
  Layers,
  Lightbulb,
} from "lucide-react";
import { requireAdminPage } from "@/lib/admin/auth";
import {
  isKnowledgeGovernanceEnabled,
  isKnowledgeCaptureEnabled,
  isKnowledgeFreshnessEnabled,
  isKnowledgeHealthEnabled,
  isKnowledgeLearningEnabled,
} from "@/lib/admin/flags";
import {
  listGuides,
  listRevisionsForGuides,
  type KnowledgeGuide,
} from "@/lib/knowledge/governance";
import { KnowledgeTable } from "@/components/admin/knowledge-table";
import { KnowledgeDrafts } from "@/components/admin/knowledge-drafts";
import { KnowledgeHealth } from "@/components/admin/knowledge-health";
import { KnowledgeFreshness } from "@/components/admin/knowledge-freshness";
import {
  listKnowledgeDraftClusters,
  listKnowledgeDrafts,
} from "@/lib/knowledge/learning";
import { listKnowledgeHealthFindings } from "@/lib/knowledge/health";
import { listGuideFreshness } from "@/lib/knowledge/freshness";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAiModel,
  getAiProviderKind,
  getDailyCallBudget,
} from "@/lib/ai/config";
import {
  AdminHero,
  AdminPage,
  BarRows,
  HeroChip,
  Panel,
  StatGrid,
  StatTile,
  StatusPill,
} from "@/components/admin/ui/admin-kit";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Knowledge",
  robots: { index: false, follow: false },
};

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  in_review: "In review",
  approved: "Approved",
  retired: "Retired",
};

/** This organization's AI provider calls from the last 24 hours. */
async function recentProviderCalls(organizationId: string) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return createAdminClient()
    .from("ai_provider_calls")
    .select("outcome")
    .eq("organization_id", organizationId)
    .gte("created_at", since)
    .limit(1000);
}

export default async function KnowledgePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  if (!isKnowledgeGovernanceEnabled()) notFound();
  const session = await requireAdminPage("/admin/knowledge");
  const params = await searchParams;
  const statusFilter = ["draft", "in_review", "approved", "retired"].includes(
    params.status ?? ""
  )
    ? (params.status as KnowledgeGuide["status"])
    : undefined;
  const queryFilter = params.q?.trim().toLowerCase() ?? "";
  // The number cards count every guide; only the table below follows the
  // status and search filter, so clicking a card doesn't change the cards.
  const allGuides = await listGuides(session.organizationId);
  const guides = allGuides.filter(
    (guide) =>
      (!statusFilter || guide.status === statusFilter) &&
      (!queryFilter ||
        guide.title.toLowerCase().includes(queryFilter) ||
        guide.slug.toLowerCase().includes(queryFilter))
  );
  const [
    { data: calls },
    revisions,
    drafts,
    clusters,
    healthFindings,
    freshness,
  ] = await Promise.all([
    recentProviderCalls(session.organizationId),
    listRevisionsForGuides(
      guides.map((guide) => guide.id),
      session.organizationId
    ),
    isKnowledgeLearningEnabled()
      ? listKnowledgeDrafts(session.organizationId)
      : Promise.resolve([]),
    isKnowledgeCaptureEnabled()
      ? listKnowledgeDraftClusters(session.organizationId)
      : Promise.resolve([]),
    isKnowledgeHealthEnabled()
      ? listKnowledgeHealthFindings(session.organizationId)
      : Promise.resolve([]),
    isKnowledgeFreshnessEnabled()
      ? listGuideFreshness(session.organizationId)
      : Promise.resolve([]),
  ]);
  const captureEnabled = isKnowledgeCaptureEnabled();

  const approved = allGuides.filter(
    (guide) => guide.status === "approved"
  ).length;
  const inReview = allGuides.filter(
    (guide) => guide.status === "in_review"
  ).length;
  const draftsPending = drafts.filter(
    (draft) =>
      draft.status === "draft" || draft.status === "needs_security_review"
  ).length;
  const openFindings = healthFindings.filter(
    (finding) => finding.status === "open"
  ).length;
  const criticalFindings = healthFindings.filter(
    (finding) => finding.severity === "critical" && finding.status === "open"
  ).length;
  const statusRows = (["approved", "in_review", "draft", "retired"] as const)
    .map((status) => ({
      key: STATUS_LABEL[status],
      count: allGuides.filter((guide) => guide.status === status).length,
    }))
    .filter((row) => row.count > 0);
  const aiEnabled = process.env.HELP_DESK_AI_ENABLED === "true";
  // "ok 5, error 1" rather than every call's outcome one by one.
  const outcomeCounts = new Map<string, number>();
  for (const call of calls ?? [])
    outcomeCounts.set(call.outcome, (outcomeCounts.get(call.outcome) ?? 0) + 1);
  const outcomes = [...outcomeCounts].map(
    ([outcome, count]) => `${outcome} ${count}`
  );
  const budget = getDailyCallBudget();

  return (
    <AdminPage>
      <AdminHero
        eyebrow="Knowledge governance"
        title="Knowledge Base"
        description="Governed support guides, AI-learned drafts waiting for review, and health findings from real support outcomes."
        icon={BookOpen}
        tone="forest"
      >
        <div className="flex flex-wrap gap-2">
          <HeroChip label="Guides" value={allGuides.length} />
          <HeroChip label="Approved" value={approved} />
          {isKnowledgeLearningEnabled() && (
            <HeroChip
              label="Drafts pending"
              value={draftsPending}
              pulse={draftsPending > 0}
            />
          )}
          {isKnowledgeHealthEnabled() && (
            <HeroChip label="Open findings" value={openFindings} />
          )}
        </div>
      </AdminHero>

      <StatGrid>
        <StatTile
          label="Guides"
          href="/admin/knowledge#guides"
          value={allGuides.length}
          icon={BookOpen}
          index={0}
        />
        <StatTile
          label="Approved"
          href="/admin/knowledge?status=approved#guides"
          value={approved}
          icon={CheckCircle2}
          tone="good"
          index={1}
          progress={allGuides.length ? approved / allGuides.length : 0}
          hint={`${inReview} in review`}
        />
        <StatTile
          label="Drafts pending"
          href={isKnowledgeLearningEnabled() ? "#drafts" : undefined}
          value={draftsPending}
          icon={Lightbulb}
          tone="warn"
          index={2}
          hint={`${drafts.length} learning drafts total`}
        />
        <StatTile
          label="Open health findings"
          href={isKnowledgeHealthEnabled() ? "#health" : undefined}
          value={openFindings}
          icon={AlertTriangle}
          tone={criticalFindings > 0 ? "danger" : "info"}
          index={3}
          hint={`${criticalFindings} critical`}
        />
      </StatGrid>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Panel title="Guides by status" icon={Layers} delay={0.1}>
          <BarRows
            items={statusRows}
            tone="good"
            empty="No guides match this view."
          />
        </Panel>
        <Panel title="AI provider" icon={Bot} delay={0.15}>
          <div className="grid gap-3 sm:grid-cols-2">
            <p className="flex items-center justify-between gap-2 rounded-2xl border border-border p-3 text-sm font-bold">
              <span>AI enabled: {aiEnabled ? "Yes" : "No"}</span>
              <StatusPill
                tone={aiEnabled ? "good" : "neutral"}
                pulse={aiEnabled}
              >
                {aiEnabled ? "On" : "Off"}
              </StatusPill>
            </p>
            <p className="rounded-2xl border border-border p-3 text-sm font-bold">
              Provider: {getAiProviderKind()}
            </p>
            <p className="truncate rounded-2xl border border-border p-3 text-sm font-bold">
              Model: {getAiModel()}
            </p>
            <p className="flex items-center gap-2 rounded-2xl border border-border p-3 text-sm font-bold">
              <Gauge className="h-4 w-4 text-muted-foreground" aria-hidden />
              Today&apos;s budget: {budget === 0 ? "Unlimited" : budget}
            </p>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Last 24 hours: {outcomes.join(", ") || "No provider calls"}
          </p>
        </Panel>
      </div>

      <div id="guides" className="scroll-mt-20">
        <KnowledgeTable
          guides={guides}
          initialStatus={statusFilter ?? ""}
          initialQuery={params.q ?? ""}
          canWrite={session.role === "org_admin"}
          revisions={revisions}
        />
      </div>
      {isKnowledgeLearningEnabled() && (
        <div id="drafts" className="scroll-mt-20">
          <KnowledgeDrafts
            drafts={drafts}
            canWrite={session.role === "org_admin"}
            clusters={clusters}
            captureEnabled={captureEnabled}
          />
        </div>
      )}
      {isKnowledgeFreshnessEnabled() && (
        <KnowledgeFreshness
          items={freshness}
          canWrite={session.role === "org_admin"}
        />
      )}
      {isKnowledgeHealthEnabled() && (
        <div id="health" className="scroll-mt-20">
          <KnowledgeHealth
            findings={healthFindings}
            canWrite={session.role === "org_admin"}
          />
        </div>
      )}
    </AdminPage>
  );
}
