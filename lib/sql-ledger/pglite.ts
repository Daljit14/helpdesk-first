import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import type { ProbeRow } from "./detect";

/** Minimal stand-ins for the Supabase-managed schemas the SQL files use. */
export const SUPABASE_STUB_SCHEMA = `
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  raw_app_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz,
  last_sign_in_at timestamptz,
  email_confirmed_at timestamptz,
  confirmed_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz,
  is_anonymous boolean default false
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create schema storage;
create table storage.buckets (
  id text primary key,
  name text,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz default now()
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select string_to_array(name, '/') $$;
create schema cron;
create function cron.schedule(job text, schedule text, command text) returns bigint
  language sql as $$ select 1::bigint $$;
create function cron.unschedule(job text) returns boolean language sql as $$ select true $$;
create schema net;
create function net.http_get(url text, params jsonb default '{}', headers jsonb default '{}',
  timeout_milliseconds integer default 1000) returns bigint language sql as $$ select 1::bigint $$;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
create publication supabase_realtime;
set check_function_bodies = off;
set search_path to public, extensions;
`;

/** pg_cron and pg_net are Supabase extensions; the stub schema stands in. */
export const stripSupabaseExtensions = (sql: string) =>
  sql.replace(/create extension if not exists (pg_cron|pg_net)\b[^;]*;/gi, "");

export async function createSupabaseStubDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB_SCHEMA);
  return {
    db,
    apply: async (sql: string) => {
      await db.exec("begin;");
      try {
        await db.exec(stripSupabaseExtensions(sql));
        await db.exec("commit;");
      } catch (error) {
        await db.exec("rollback;");
        throw error;
      }
    },
    detect: async (query: string): Promise<ProbeRow[]> =>
      (await db.query<ProbeRow>(query)).rows,
  };
}
