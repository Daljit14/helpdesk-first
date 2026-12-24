"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const avatarSchema = z.string().trim().min(1).max(64).nullable();

export async function saveAvatar(
  avatar: string | null
): Promise<{ error: { message: string } | null }> {
  const parsed = avatarSchema.safeParse(avatar);
  if (!parsed.success) return { error: { message: "Invalid avatar." } };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({
    data: { avatar: parsed.data },
  });
  return { error: error ? { message: "Could not save the avatar." } : null };
}
