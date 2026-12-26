"use server";

import { revalidatePath } from "next/cache";
import { DELETION_GRACE_DAYS, isStaffAccount } from "@/lib/account/deletion";
import { isAccountDeletionEnabled } from "@/lib/account/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/supabase/user";
import {
  allowRequesterAction,
  TICKET_LIMIT_ERROR,
} from "@/lib/tickets/rate-limit";

export type AccountActionState = { error?: string } | null;

async function requester() {
  if (!isAccountDeletionEnabled()) return { error: "Not available." };
  const user = await getCurrentUser();
  if (!user) return { error: "Log in again to continue." };
  if (!(await allowRequesterAction("account", user.id)))
    return { error: TICKET_LIMIT_ERROR };
  return { user };
}

export async function requestAccountDeletion(
  _previous: AccountActionState,
  form: FormData
): Promise<AccountActionState> {
  const auth = await requester();
  if (!("user" in auth) || !auth.user) return { error: auth.error };
  const { user } = auth;
  const typed = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!user.email || typed !== user.email.toLowerCase())
    return { error: "That doesn't match your account's email address." };

  const admin = createAdminClient();
  try {
    if (await isStaffAccount(admin, user.id))
      return {
        error:
          "Staff accounts can't be deleted here. Ask your organization's admin to remove your staff role first.",
      };
  } catch {
    return { error: "We couldn't schedule the deletion. Try again." };
  }
  const now = new Date();
  // ignoreDuplicates: asking twice must not move the date.
  const { error } = await admin.from("account_deletion_requests").upsert(
    {
      user_id: user.id,
      requested_at: now.toISOString(),
      delete_after: new Date(
        now.getTime() + DELETION_GRACE_DAYS * 86_400_000
      ).toISOString(),
    },
    { onConflict: "user_id", ignoreDuplicates: true }
  );
  if (error) return { error: "We couldn't schedule the deletion. Try again." };
  revalidatePath("/account");
  return null;
}

export async function cancelAccountDeletion(): Promise<AccountActionState> {
  const auth = await requester();
  if (!("user" in auth) || !auth.user) return { error: auth.error };
  const { error } = await createAdminClient()
    .from("account_deletion_requests")
    .delete()
    .eq("user_id", auth.user.id)
    .is("redacted_at", null);
  if (error) return { error: "We couldn't cancel the deletion. Try again." };
  revalidatePath("/account");
  return null;
}
