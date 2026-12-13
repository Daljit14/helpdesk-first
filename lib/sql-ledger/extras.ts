import type { ExtraProbe } from "./probes";

/** Hand-written probes for files whose DDL the parser cannot tell apart. */
export const SQL_EXTRA_PROBES: Record<string, ExtraProbe[]> = {};
