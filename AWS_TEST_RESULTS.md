# Test results

Run on 2026-12-24 on the `aws-migration` branch. **All of it ran locally; nothing has run on AWS.**

The local backend is PostgreSQL 17, PostgREST 13 and Better Auth 1.7.7 (the version in AWS's SDK), joined by `tests/aws/gateway.mjs`, with an S3 emulator. It follows AWS's documentation but is not AWS's code.

| Check                                             | Result                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------- |
| Unit tests before any change                      | 3,174 passed, 15 skipped                                                        |
| Unit tests after                                  | 3,178 passed, 26 skipped (they need a backend; most are run below)              |
| Tenant isolation, 12 suites                       | Passed                                                                          |
| Sign-in, storage and queue integration            | 10 passed                                                                       |
| Existing browser tests, desktop Chrome            | 48 passed, 4 skipped                                                            |
| New browser walk-through                          | 7 of 7 steps passed                                                             |
| Type check, lint, formatting                      | No errors                                                                       |
| Production build with AWS's Next.js adapter       | Built                                                                           |
| Secrets, keys or backend address in browser files | None found                                                                      |
| 12 scheduled endpoints                            | Answer 200 with the secret; the push job was checked without it and answers 401 |
| Support stack template                            | No findings (`cfn-lint`)                                                        |

## Schema compared with production

88 tables, 511 constraints, 100 indexes, 65 functions, 179 policies, 228 row grants and 3 views match. 42 of 43 triggers match; the last is the replaced webhook. Intended rewrites are listed in `scripts/aws/verify_schema.py`.

## Migration rehearsal, with made-up data

| Check                                       | Result                           |
| ------------------------------------------- | -------------------------------- |
| Rows across 81 filled tables                | 1,173 of 1,173 identical by hash |
| Loading twice, and `--replace`              | Refused, then identical again    |
| Replacing after someone signed in           | Refused                          |
| Old passwords through the app's own sign-in | Work; hashes then gone           |
| Account UUIDs                               | Unchanged                        |
| Files                                       | 2 of 2 identical by SHA-256      |

## Bugs found and fixed on the way

- The load failed when restoring foreign keys, because `pg_dump` output clears the schema search path. It rolled back cleanly.
- Id counters could lag behind the data. The loader now sets them.
- A browser component pulled server code into its bundle.

## Two bugs in today's production

The copied functions fail the same way outside production, and the AWS version fixes both:

- **Accepting an invitation always fails** (`digest` is not found). Production has 7 invitations and none accepted.
- **The attachment retention job always fails** (`storage_path` is ambiguous), so expired files are never deleted.

## Not tested

- Anything on real AWS: cold starts, limits, email delivery, client addresses, `after()` work, streaming
- Real Google and Microsoft sign-in (the provider was simulated)
- Real Turnstile, Brevo, Anthropic, VirusTotal and web push
- Restoring a real backup, and a load with real data
- Mobile and Safari browser projects
- Performance under load

## Run it again

```bash
PG_BIN=<postgres 17 bin> POSTGREST=<postgrest binary> tests/aws/stack.sh
RUN_AWS_STACK_TEST=true AMPLIFY_BACKEND_URL=http://localhost:3901 \
  AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local AWS_REGION=us-east-1 \
  AWS_STACK_DATABASE_URL=postgres://amplify_admin@127.0.0.1:55432/app \
  npx vitest run tests/aws
```
