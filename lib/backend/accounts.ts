import { createServiceClient } from "./data";
import type { User } from "./types";

export type AccountRow = {
  id: string;
  backend_user_id: string | null;
  email: string;
  email_confirmed_at: string | null;
  last_sign_in_at: string | null;
  banned_until: string | null;
  raw_user_meta_data: Record<string, unknown> | null;
  raw_app_meta_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string | null;
};

const COLUMNS =
  "id,backend_user_id,email,email_confirmed_at,last_sign_in_at,banned_until,raw_user_meta_data,raw_app_meta_data,created_at,updated_at";

export function toUser(row: AccountRow): User {
  return {
    id: row.id,
    email: row.email,
    created_at: row.created_at,
    updated_at: row.updated_at ?? undefined,
    last_sign_in_at: row.last_sign_in_at ?? undefined,
    email_confirmed_at: row.email_confirmed_at ?? undefined,
    banned_until: row.banned_until ?? undefined,
    user_metadata: row.raw_user_meta_data ?? {},
    app_metadata: row.raw_app_meta_data ?? {},
  };
}

export function isBanned(row: AccountRow): boolean {
  return Boolean(row.banned_until && Date.parse(row.banned_until) > Date.now());
}

const accounts = () => createServiceClient().from("app_users");

async function findBy(
  column: "id" | "backend_user_id" | "email",
  value: string
): Promise<AccountRow | null> {
  const { data, error } = await accounts()
    .select(COLUMNS)
    .eq(column, value)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as AccountRow | null) ?? null;
}

export const findAccount = (id: string) => findBy("id", id);
export const findAccountByBackendId = (id: string) =>
  findBy("backend_user_id", id);
/** Addresses are stored lower case, as Supabase stored them. */
export const findAccountByEmail = (email: string) =>
  findBy("email", email.trim().toLowerCase());

export async function createAccount(input: {
  backendUserId: string;
  email: string;
  confirmed: boolean;
  provider: "email" | "google" | "azure";
  metadata?: Record<string, unknown>;
}): Promise<AccountRow> {
  const { data, error } = await accounts()
    .insert({
      backend_user_id: input.backendUserId,
      email: input.email.trim().toLowerCase(),
      email_confirmed_at: input.confirmed ? new Date().toISOString() : null,
      raw_user_meta_data: input.metadata ?? {},
      raw_app_meta_data: {
        provider: input.provider,
        providers: [input.provider],
      },
    })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as AccountRow;
}

export async function updateAccount(
  id: string,
  values: Partial<Omit<AccountRow, "id" | "created_at">>
): Promise<AccountRow> {
  const { data, error } = await accounts()
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as AccountRow;
}

export async function listAccounts(
  page: number,
  perPage: number
): Promise<AccountRow[]> {
  // The Data API returns at most 1,000 rows per read.
  const size = Math.min(1000, Math.max(1, perPage));
  const from = (Math.max(1, page) - 1) * size;
  const { data, error } = await accounts()
    .select(COLUMNS)
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + size - 1);
  if (error) throw new Error(error.message);
  return (data ?? []) as AccountRow[];
}
