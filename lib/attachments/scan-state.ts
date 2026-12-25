/**
 * Scan lifecycle derived from `ticket_attachments.status` + `scan_verdict`:
 * pending_scan → clean | infected | scan_failed. `unscanned` means no scanner
 * was configured at upload time. Only `clean` files are ever served.
 */
export type ScanState =
  | "pending_scan"
  | "clean"
  | "infected"
  | "scan_failed"
  | "unscanned"
  | "rejected"
  | "unavailable";

export type ScanStateRow = {
  status: string;
  scan_verdict: string | null;
  storage_path?: string | null;
  deleted_at?: string | null;
};

export function attachmentScanState(row: ScanStateRow): ScanState {
  if (row.status === "deleted" || row.deleted_at) return "unavailable";
  if (row.scan_verdict === "infected" || row.scan_verdict === "suspicious")
    return "infected";
  if (row.status === "rejected") return "rejected";
  if (row.scan_verdict === "error") return "scan_failed";
  if (row.scan_verdict === "unscanned") return "unscanned";
  if (row.scan_verdict === "clean") return "clean";
  return "pending_scan";
}

/** The single rule for handing out file bytes or signed URLs. */
export function canServeAttachment(row: ScanStateRow): boolean {
  return (
    row.status === "ready" &&
    row.scan_verdict === "clean" &&
    !row.deleted_at &&
    Boolean(row.storage_path)
  );
}

export function scanStateLabel(
  state: ScanState,
  rejectionReason?: string | null
): string {
  switch (state) {
    case "pending_scan":
      return "Waiting for security scan";
    case "clean":
      return "Scanned: clean";
    case "infected":
      return "Blocked: malware found";
    case "scan_failed":
      return "Security scan failed";
    case "unscanned":
      return "Not scanned yet";
    case "rejected":
      return `Rejected${rejectionReason ? ` (${rejectionReason})` : ""}`;
    case "unavailable":
      return "Deleted";
  }
}

/** Signs a download only after `canServeAttachment` passes. */
export async function signServableAttachment<T extends ScanStateRow>(
  row: T | null,
  sign: (storagePath: string) => Promise<string | null>
): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  if (!row) return { ok: false, reason: "Attachment is not available." };
  if (!canServeAttachment(row)) {
    const state = attachmentScanState(row);
    return {
      ok: false,
      reason:
        state === "pending_scan" ||
        state === "scan_failed" ||
        state === "unscanned"
          ? "This file can't be opened until its security scan is clean."
          : "Attachment is not available.",
    };
  }
  const url = await sign(row.storage_path as string);
  return url
    ? { ok: true, url }
    : { ok: false, reason: "Unable to open attachment." };
}
