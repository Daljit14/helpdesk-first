#!/usr/bin/env python3
"""Turn a read-only catalog snapshot of the Supabase database into the first
Amplify migration.

Usage: python3 -I scripts/aws/build_baseline.py snapshot.json > migrations/<ts>_baseline.sql

The snapshot holds structure only (no rows); scripts/aws/snapshot.sql makes it.
Every Supabase-only construct is rewritten here, in one place:

  auth.users           -> public.app_users (same UUIDs)
  auth.uid()           -> private.uid()    (UUID of the signed-in, confirmed user)
  auth.jwt()->>'email' -> private.email()  (confirmed address, never the raw claim)
  auth.role()          -> the role PostgREST switched to
  http_request trigger -> public.ticket_status_push_queue
"""
import json
import re
import sys

snap = json.load(open(sys.argv[1]))
out = []
emit = out.append


def q(name):
    return '"' + name.replace('"', '""') + '"' if not re.fullmatch(r"[a-z_][a-z0-9_]*", name) else name


def rewrite(sql, in_policy=False):
    if sql is None:
        return None
    if in_policy:
        # One evaluation per statement instead of one per row.
        sql = re.sub(r"\(\s*SELECT\s+auth\.uid\(\)\s+AS\s+uid\s*\)", "\0", sql, flags=re.I)
        sql = sql.replace("auth.uid()", "\0").replace("\0", "(select private.uid())")
    sql = sql.replace("auth.uid()", "private.uid()")
    sql = re.sub(r"auth\.jwt\(\)\s*->>\s*'email'(::text)?", "private.email()", sql)
    sql = sql.replace("auth.role()", "coalesce(current_setting('role', true), '')")
    sql = re.sub(r"\bauth\.users\b", "public.app_users", sql)
    return sql


emit(open(__file__.replace("build_baseline.py", "prelude.sql")).read().rstrip() + "\n")

emit("\n-- Sequences ---------------------------------------------------------------")
owned = []
for s in snap["sequences"]:
    if s["identity"]:
        continue
    emit(f"create sequence public.{q(s['name'])} as {s['type']} start {s['start']} increment {s['inc']};")
    if s["owned"]:
        owned.append(f"alter sequence public.{q(s['name'])} owned by public.{s['owned'].removeprefix('public.')};")

emit("\n-- Tables ------------------------------------------------------------------")
for t in snap["tables"]:
    cols = []
    for c in t["columns"]:
        line = f"  {q(c['name'])} {c['type']}"
        if c["generated"] == "s":
            line += f" generated always as ({c['default']}) stored"
        elif c["identity"]:
            line += " generated " + ("always" if c["identity"] == "a" else "by default") + " as identity"
        elif c["default"] is not None:
            line += f" default {rewrite(c['default'])}"
        if c["notnull"]:
            line += " not null"
        cols.append(line)
    emit(f"create table public.{q(t['name'])} (\n" + ",\n".join(cols) + "\n);")
    assert t["rls"], f"{t['name']} has RLS off in the source"
    emit(f"alter table public.{q(t['name'])} enable row level security;")
out.extend(owned)

emit("\n-- Functions ---------------------------------------------------------------")
emit("set local check_function_bodies = off;")
fixed = set()
for f in snap["functions"]:
    body = rewrite(f["def"]).rstrip()
    if f["name"] == "accept_invitation":
        # digest() lives in the extensions schema; the source search_path missed it.
        body = body.replace("SET search_path TO 'public'", "SET search_path TO 'public', 'extensions'")
        fixed.add(f["name"])
    if f["name"] == "purge_expired_attachments":
        # The OUT column storage_path/attachment_id made the RETURNING lists ambiguous.
        body = body.replace("AS $function$\nbegin", "AS $function$\n#variable_conflict use_column\nbegin")
        fixed.add(f["name"])
    if not f["config"]:
        body = re.sub(r"\nAS \$", "\n SET search_path TO 'public', 'extensions'\nAS $", body, count=1)
    emit(body + ";\n")
assert fixed == {"accept_invitation", "purge_expired_attachments"}, fixed

emit("\n-- Constraints (keys, unique and checks, then foreign keys) ----------------")
for kind in "puxcf":
    for c in snap["constraints"]:
        if c["type"] == kind:
            tail = "" if c["validated"] or "NOT VALID" in c["def"] else " NOT VALID"
            emit(f"alter table public.{c['table'].removeprefix('public.')} add constraint {q(c['name'])} {rewrite(c['def'])}{tail};")

emit("\n-- Indexes -----------------------------------------------------------------")
for i in snap["indexes"]:
    emit(i["def"] + ";")

emit("\n-- Views -------------------------------------------------------------------")
for v in snap["views"]:
    if v["name"] == "admin_auth_users":
        v["def"] = v["def"].replace("    confirmed_at,", "    email_confirmed_at AS confirmed_at,")
    emit(f"create view public.{q(v['name'])} with (security_invoker = true) as\n{rewrite(v['def']).rstrip().rstrip(';')};")

emit("\n-- Triggers ----------------------------------------------------------------")
for t in snap["triggers"]:
    if t["name"] == "ticket_status_push":
        emit("create trigger ticket_status_push after update of status on public.tickets\n"
             "  for each row when (old.status is distinct from new.status)\n"
             "  execute function private.queue_ticket_status_push();")
        continue
    emit(rewrite(t["def"]) + ";")
    if t["enabled"] == "D":
        emit(f"alter table {t['table']} disable trigger {q(t['name'])};")

emit("\n-- Row level security policies ---------------------------------------------")
for p in snap["policies"]:
    if p["schema"] != "public":
        continue
    roles = ", ".join(p["roles"])
    sql = f"create policy {q(p['name'])} on public.{q(p['table'])}"
    if p["permissive"] != "PERMISSIVE":
        sql += " as restrictive"
    sql += f" for {p['cmd'].lower()} to {roles}"
    if p["qual"]:
        sql += f"\n  using ({rewrite(p['qual'], True)})"
    if p["check"]:
        sql += f"\n  with check ({rewrite(p['check'], True)})"
    emit(sql + ";")

emit("\n-- Grants ------------------------------------------------------------------")
emit("-- Same row privileges as the source. TRUNCATE, REFERENCES, TRIGGER and\n"
     "-- MAINTAIN are not carried over for anon/authenticated: RLS does not cover them.")
PRIV = {"r": "select", "a": "insert", "w": "update", "d": "delete"}
SEQ = {"r": "select", "w": "update", "U": "usage"}


def acl(text):
    for item in re.findall(r"([a-z_]*)=([A-Za-z*]*)/", text or ""):
        yield item


for r in snap["relacl"]:
    name = q(r["name"])
    if r["kind"] == "S":
        emit(f"grant usage, select on sequence public.{name} to authenticated, service_role;")
        continue
    emit(f"revoke all on public.{name} from public, anon, authenticated;")
    for role, privs in acl(r["acl"]):
        if role in ("anon", "authenticated", "service_role"):
            names = [PRIV[x] for x in privs if x in PRIV]
            if names:
                emit(f"grant {', '.join(names)} on public.{name} to {role};")
for c in snap["colacl"]:
    for role, privs in acl(c["acl"]):
        for x in privs:
            emit(f"grant {PRIV[x]} ({q(c['column'])}) on public.{c['table']} to {role};")
for f in snap["functions"]:
    sig = f"public.{q(f['name'])}({f['args']})"
    emit(f"revoke all on function {sig} from public, anon, authenticated;")
    granted = {r for r, x in acl(f["acl"]) if "X" in x}
    is_trigger = re.search(r"RETURNS trigger", f["def"], re.I)
    roles = [] if is_trigger else [r for r in ("anon", "authenticated") if r in granted or "" in granted]
    emit(f"grant execute on function {sig} to {', '.join(roles + ['service_role'])};")

sql = "\n".join(out) + "\n"
for banned in (r"\bauth\.users\b", r"auth\.jwt\(\)\s*->>\s*'email'", r"auth\.role\(\)", r"supabase_functions", r"\bstorage\.", r"\bvault\.", r"\bnet\."):
    body = "\n".join(l for l in sql.splitlines() if not l.lstrip().startswith("--"))
    assert not re.search(banned, body), banned
sys.stdout.write(sql)
