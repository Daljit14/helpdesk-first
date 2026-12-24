# Migration status

Updated 2026-12-24. **18 of 37 items verified (49%).** An item counts only when it was checked, not when it was written.

Vercel and Supabase still serve everyone. Nothing in production has been changed, and nothing exists on AWS yet.

## Checklist

### 1. Discovery: 4 of 5

- [x] Repository, dependencies and environment variable names
- [x] Live database, accounts, files and jobs
- [x] Amplify and Next.js 16 compatibility
- [x] Costs, risks and unsupported features
- [ ] Variables and settings in the Vercel project

### 2. AWS infrastructure: 2 of 6

- [x] Amplify configuration
- [x] Template for storage, schedules, alarms and roles
- [ ] Preview environment running
- [ ] Support stack deployed
- [ ] Secrets and variables set
- [ ] Production environment running

### 3. Data: 2 of 5

- [x] Schema converted and compared with production
- [x] Export, load, account and file tools rehearsed with made-up data
- [ ] Real backup taken and restored once
- [ ] Real data rehearsal on preview
- [ ] Production load

### 4. Application: 3 of 5

- [x] Database, sign-in, storage, live updates and push moved off Supabase
- [x] Vercel runtime dependencies removed
- [x] Existing features and design kept, by tests
- [ ] Google and Microsoft sign-in confirmed on AWS
- [ ] AI, email, Turnstile and push confirmed on AWS

### 5. Development and deployment: 3 of 6

- [x] `aws-migration` branch
- [x] Reusable migration scripts and infrastructure as code
- [x] Backup and rollback procedures written
- [ ] GitHub connected to Amplify
- [ ] Automatic build and deployment seen working
- [ ] Alarms seen working

### 6. Security and validation: 2 of 4

- [x] Unit and existing desktop browser tests
- [x] Tenant isolation, sign-in and attachments, locally
- [ ] The same checks on AWS
- [ ] Performance and 60-second limit

### 7. Production: 1 of 4

- [x] Final sync and rollback plan written
- [ ] Address decided
- [ ] Cutover approved and done
- [ ] Old system retired

### 8. Documentation: 1 of 2

- [x] All nine documents
- [ ] Updated with results from AWS

## Access and decisions needed

1. **AWS access.** An AWS account signed in with `aws login` on the owner's computer.
2. **Approval to create preview.** Free Basic plan plus under 1 dollar a month.
3. **Approval for Pro in production,** 20 dollars a month. Not needed yet.
4. **An address.** A domain, or a redirect from the old one.
5. **Vercel access,** to compare variable names and feature flags.
6. **Set by the owner, never shared:** the Supabase connection string, the Google client secret, the Turnstile secret, and the keys that must be copied from Vercel.

## Risks

| Risk                                                | Handling                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------- |
| Amplify's new backend was released in November 2026 | Prove it on preview; keep the old system for two weeks                       |
| Encryption keys not copied exactly                  | Compare decrypted tickets on preview before cutover                          |
| AI replies longer than 60 seconds                   | Measure on preview                                                           |
| Old links once Vercel is retired                    | Own domain, or keep the redirect                                             |
| `main` keeps changing                               | Merge it into this branch weekly; rebuild the baseline if the schema changes |

Costs: [AWS_COST_ESTIMATE.md](AWS_COST_ESTIMATE.md). Errors and fixes: [AWS_TEST_RESULTS.md](AWS_TEST_RESULTS.md).
