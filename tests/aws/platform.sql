-- Stand-in for what Amplify provides: roles, auth schema, extensions schema.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
create role amplify_admin login createrole bypassrls;
create schema extensions; grant usage on schema extensions to public; grant all on schema extensions to amplify_admin;
create schema auth; grant usage on schema auth to public;
create table auth."user"(id text primary key, name text not null, email text not null unique, "emailVerified" boolean not null default false, image text, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
grant references, select on auth."user" to amplify_admin;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
create function auth.uid() returns text language sql stable as $$select auth.jwt()->>'sub'$$;
alter default privileges for role amplify_admin revoke execute on functions from public;
grant create, usage on schema public to amplify_admin; grant usage on schema public to anon, authenticated, service_role;
-- The gateway's Better Auth keeps its tables in the auth schema.
create role auth_service login bypassrls;
grant usage, create on schema auth to auth_service;
alter table auth."user" owner to auth_service;
grant references, select on auth."user" to amplify_admin;
alter role auth_service set search_path = auth;
