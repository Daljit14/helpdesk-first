import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  decryptCommentRows,
  decryptTicketRow,
} from "@/lib/security/ticket-crypto";

const PAGE = 500;

type Page = PromiseLike<{ data: unknown; error: unknown }>;

/** Reads every row: Supabase caps a single response, which would cut the export short. */
async function all<T>(page: (from: number, to: number) => Page): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error("account export query failed");
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
}

type TicketRow = {
  id: string;
  organization_id: string | null;
  message: string | null;
};
type CommentRow = {
  ticket_id: string;
  organization_id: string | null;
  author_id: string | null;
  author_type: string;
  message: string | null;
  created_at: string;
};

/**
 * Everything the signed-in person gave us or can already see. Staff-only notes
 * and other people's names are left out.
 */
export async function buildAccountExport(admin: SupabaseClient, user: User) {
  const own = (table: string, columns: string, order: string) =>
    all<Record<string, unknown>>((from, to) =>
      admin
        .from(table)
        .select(columns)
        .eq("user_id", user.id)
        .order(order)
        .range(from, to)
    );

  const tickets = await all<TicketRow & Record<string, unknown>>((from, to) =>
    admin
      .from("tickets")
      .select(
        "id,organization_id,issue_title,category,platform,priority,status,message,diagnostic_answers,created_at,updated_at,resolved_at,closed_at,resolution_summary,satisfaction_rating,satisfaction_comment"
      )
      .eq("user_id", user.id)
      .order("created_at")
      .order("id")
      .range(from, to)
  );
  const comments: CommentRow[] = [];
  // In batches: a long id list does not fit in one request URL.
  for (let i = 0; i < tickets.length; i += 50) {
    const ids = tickets.slice(i, i + 50).map((ticket) => ticket.id);
    comments.push(
      ...(await all<CommentRow>((from, to) =>
        admin
          .from("ticket_comments")
          .select(
            "ticket_id,organization_id,author_id,author_type,message,created_at"
          )
          .in("ticket_id", ids)
          .eq("visibility", "public")
          .order("id")
          .range(from, to)
      ))
    );
  }
  const readableComments = await decryptCommentRows(admin, comments);

  return {
    exportedAt: new Date().toISOString(),
    account: {
      email: user.email ?? null,
      name: user.user_metadata?.full_name ?? user.user_metadata?.name ?? null,
      createdAt: user.created_at,
      lastSignInAt: user.last_sign_in_at ?? null,
      signInMethods: user.app_metadata?.providers ?? [],
    },
    organizations: await own(
      "organization_members",
      "organization_id,role,created_at",
      "organization_id"
    ),
    tickets: await Promise.all(
      tickets.map(async (ticket) => ({
        ...(await decryptTicketRow(admin, ticket)),
        comments: readableComments
          .filter((comment) => comment.ticket_id === ticket.id)
          .map((comment) => ({
            from:
              comment.author_id === user.id
                ? "you"
                : comment.author_type === "user"
                  ? "requester"
                  : "support",
            message: comment.message,
            createdAt: comment.created_at,
          })),
      }))
    ),
    files: await all((from, to) =>
      admin
        .from("ticket_attachments")
        .select("id,ticket_id,original_name,byte_size,status,created_at")
        .eq("uploader_id", user.id)
        .order("id")
        .range(from, to)
    ),
    bookmarks: await own("bookmarks", "issue_id,created_at", "issue_id"),
    guideProgress: await own(
      "guide_progress",
      "issue_id,completed_steps,updated_at",
      "issue_id"
    ),
    guideRatings: await own("guide_ratings", "issue_id,vote", "issue_id"),
    notificationPreferences: await own(
      "notification_preferences",
      "email_enabled,push_enabled,updated_at",
      "user_id"
    ),
  };
}
