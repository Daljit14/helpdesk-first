#!/usr/bin/env python3
"""Compare two catalog snapshots (source Supabase, target Amplify).

Usage: python3 -I scripts/aws/verify_schema.py source.json target.json
Exits 1 on any difference that is not one of the intended rewrites.
"""
import json
import re
import sys

src, dst = (json.load(open(p)) for p in sys.argv[1:3])
ADDED_TABLES = {"app_users", "ticket_status_push_queue"}
ADDED_FUNCS = {"verify_legacy_password", "discard_legacy_password", "issue_email_code",
               "confirm_email_code", "claim_ticket_status_pushes"}
CHANGED_TRIGGERS = {"ticket_status_push"}


def norm(text):
    text = text or ""
    text = re.sub(r"\(\s*SELECT\s+(auth|private)\.uid\(\)\s+AS\s+uid\s*\)|(auth|private)\.uid\(\)", "UID", text, flags=re.I)
    text = re.sub(r"auth\.jwt\(\)\s*->>\s*'email'(::text)?|private\.email\(\)", "EMAIL", text)
    text = re.sub(r"\bauth\.role\(\)|coalesce\(current_setting\('role', true\), ''\)", "ROLE", text)
    text = re.sub(r"\bauth\.users\b|\bpublic\.app_users\b|\bapp_users\b", "USERS", text)
    text = re.sub(r"\n#variable_conflict use_column", "", text)
    text = re.sub(r"\n SET search_path TO [^\n]*", "", text)
    return re.sub(r"[\s()]+", " ", text.replace("public.", "")).strip()


def keyed(rows, key, value):
    return {key(r): value(r) for r in rows or []}


def privs(snap):
    res = {}
    for r in snap["relacl"]:
        if r["kind"] == "S":
            continue
        for role, p in re.findall(r"(\w+)=([A-Za-z*]*)/", r["acl"] or ""):
            if role in ("anon", "authenticated", "service_role"):
                res[(r["name"], role)] = "".join(sorted(set(p) & set("rawd")))
    return {k: v for k, v in res.items() if v}


checks = {
    "tables+columns": lambda s: keyed(s["tables"], lambda t: t["name"], lambda t: (t["rls"], [(c["name"], c["type"], c["notnull"], norm(c["default"]), c["identity"], c["generated"]) for c in t["columns"]])),
    "constraints": lambda s: keyed(s["constraints"], lambda c: (c["table"].replace("public.", ""), c["name"]), lambda c: (c["type"], norm(c["def"]), c["validated"])),
    "indexes": lambda s: keyed(s["indexes"], lambda i: i["name"], lambda i: norm(i["def"])),
    "functions": lambda s: keyed(s["functions"], lambda f: (f["name"], f["args"]), lambda f: (f["secdef"], norm(f["def"]))),
    "triggers": lambda s: keyed(s["triggers"], lambda t: (t["table"].replace("public.", ""), t["name"]), lambda t: (norm(t["def"]), t["enabled"])),
    "policies": lambda s: keyed([p for p in s["policies"] if p["schema"] == "public"], lambda p: (p["table"], p["name"]), lambda p: (p["permissive"], sorted(p["roles"]), p["cmd"], norm(p["qual"]), norm(p["check"]))),
    "row grants": privs,
    "views": lambda s: keyed(s["views"], lambda v: v["name"], lambda v: True),
}


def expected(kind, k):
    name = k if isinstance(k, str) else k[0]
    return (name in ADDED_TABLES or name.startswith(tuple(ADDED_TABLES))
            or kind == "functions" and name in ADDED_FUNCS
            or kind == "triggers" and k[1] in CHANGED_TRIGGERS)


bad = 0
for kind, get in checks.items():
    a, b = get(src), get(dst)
    problems = [("missing in target", k) for k in a if k not in b]
    problems += [("extra in target", k) for k in b if k not in a and not expected(kind, k)]
    problems += [("differs", k) for k in a if k in b and a[k] != b[k] and not expected(kind, k)]
    same = sum(1 for k in a if b.get(k) == a[k])
    print(f"{'FAIL' if problems else 'ok  '} {kind}: {same}/{len(a)} identical")
    for p in problems[:20]:
        print("     ", *p, "\n        src:", str(a.get(p[1]))[:300], "\n        dst:", str(b.get(p[1]))[:300])
    bad += len(problems)
sys.exit(1 if bad else 0)
