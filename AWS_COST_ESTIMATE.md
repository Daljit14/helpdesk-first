# Cost estimate

US dollars a month, before tax. Amplify prices were read from AWS on 2026-12-24. The others are list prices to confirm in the AWS calculator.

| Item                                                     | Trying it out       | Production          |
| -------------------------------------------------------- | ------------------- | ------------------- |
| Amplify plan (hosting, database, sign-in, CDN, firewall) | Basic: 0            | Pro: 20             |
| Secrets Manager, one secret per environment              | 0.40                | 0.80                |
| S3, under 1 GB                                           | under 0.05          | under 0.10          |
| Lambda, EventBridge Scheduler, SNS email, one alarm      | 0 (free allowances) | 0 (free allowances) |
| CloudWatch logs                                          | about 0             | under 1             |
| Domain, if you buy one                                   | 0                   | about 1 to 2        |
| **Total**                                                | **under 1**         | **about 22 to 24**  |

Anthropic, Brevo, Turnstile, Sentry and Upstash bills do not change.

## Which plan

**Basic is enough for preview and testing.** It cannot run up an Amplify bill: it pauses at its limits. That is also why it is a poor fit for production:

- no point-in-time restore
- the site stops when the monthly allowance runs out
- 5 vCPU-hours a month cover builds and page requests together

**Pro is the recommendation for production**, mainly for its 7 days of point-in-time restore. The current free Supabase plan has no automatic backups either.

## Staying in budget

- Leave Amplify overage off (the default).
- Keep the database limit at 1 unit (set in `amplify.jsonc`). It sleeps after 5 idle minutes.
- Set an AWS Budget alert at 30 dollars before the first paid resource.
- During the overlap, the old Vercel and Supabase plans keep costing what they cost now.
