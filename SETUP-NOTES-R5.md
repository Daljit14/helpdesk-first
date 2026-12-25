# R5 setup notes: attachment malware scanning

Secure attachments (`HELP_DESK_SECURE_ATTACHMENTS_ENABLED`) now only hand out a
file, to requesters, staff or screenshot vision, when its scan is `clean`. No
SQL is needed: the scan state comes from the existing `status` and
`scan_verdict` columns.

## Scan states

| State          | Meaning                                           | Can be opened |
| -------------- | ------------------------------------------------- | ------------- |
| `pending_scan` | Uploaded, scan not finished                       | No            |
| `clean`        | Scanner found nothing, or staff marked it safe    | Yes           |
| `infected`     | Scanner flagged it; file deleted, upload rejected | No            |
| `scan_failed`  | Scanner errored or timed out; file kept privately | No            |
| `unscanned`    | No scanner was configured at upload time          | No            |

Staff see **Re-scan** and **Mark safe** on files that aren't clean. Mark safe
needs a reason and is written to `attachment_events` and `operations_audit`
(`attachment.mark_safe`). It is the only override.

## Choose a scanner

`HELP_DESK_ATTACHMENT_SCANNER`:

- **`hash_lookup`** (default when `VIRUSTOTAL_API_KEY` is set; `virustotal` is
  an alias). Sends only SHA-256 digests (sanitized file and original upload) to
  VirusTotal with `GET /api/v3/files/{sha256}`. File contents are never sent.
  A digest VirusTotal has never seen counts as clean, so this only catches
  known malware. Images are re-encoded before storage, which strips most
  embedded payloads; PDFs are not re-encoded.
- **`private`**: posts the sanitized file to your own HTTPS scanner, for
  example ClamAV behind a small HTTPS service. Set
  `HELP_DESK_PRIVATE_SCANNER_URL` and `HELP_DESK_PRIVATE_SCANNER_TOKEN` (sent as
  `Authorization: Bearer`). The endpoint must answer
  `{"verdict":"clean"|"infected"|"suspicious","engine":"clamav"}`. Public
  scanning services (VirusTotal, Hybrid Analysis, MetaDefender, abuse.ch, …),
  `http://` URLs and URLs with embedded credentials are refused.
- **`none`**: nothing is scanned and nothing can be opened until staff mark it
  safe.

## Owner steps

1. Create a VirusTotal API key (or deploy a private scanner). Check that the
   VirusTotal terms fit your use; the public API is for non-commercial use.
2. In Vercel (Preview first), set `HELP_DESK_ATTACHMENT_SCANNER=hash_lookup` and
   `VIRUSTOTAL_API_KEY`.
3. Upload a PNG on a test ticket and check it shows **Scanned: clean** and opens.
4. Existing files uploaded without a scanner show **Not scanned yet**. Staff
   can open the ticket and press **Re-scan** for each one.
5. Only then turn on `HELP_DESK_REQUESTER_AGENT_VISION_ENABLED` if wanted.

## Rollback

Set `HELP_DESK_ATTACHMENT_SCANNER=none`. Files already marked clean stay
available; new uploads wait for staff review.
