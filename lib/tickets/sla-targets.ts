import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_SLA_TARGETS, type SlaTargets } from "./sla";

// Apart from sla.ts, which browser code imports.
export async function getSlaTargets(
  organizationId: string
): Promise<SlaTargets> {
  const { data } = await createAdminClient()
    .from("organization_policies")
    .select("sla_targets")
    .eq("organization_id", organizationId)
    .maybeSingle();
  const raw = data?.sla_targets as Partial<SlaTargets> | null | undefined;
  return {
    first_response: {
      ...DEFAULT_SLA_TARGETS.first_response,
      ...(raw?.first_response ?? {}),
    },
    resolution: {
      ...DEFAULT_SLA_TARGETS.resolution,
      ...(raw?.resolution ?? {}),
    },
  };
}
