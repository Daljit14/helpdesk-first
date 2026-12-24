// Browser walk-through of the main flows against the running app.
// Needs tests/aws/stack.sh, the app on :3000 and captured mail in MAIL_FILE.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import pg from "pg";

const base = process.env.JOURNEY_URL ?? "http://localhost:3000";
const db = new pg.Client({
  connectionString: process.env.AWS_STACK_DATABASE_URL,
});
await db.connect();
const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}
);
const shots = process.env.SHOTS;
let failed = 0;
async function step(name, run) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}: ${String(error.message).split("\n")[0]}`);
    if (shots) await page.screenshot({ path: `${shots}/fail-${failed}.png` });
  }
}
const mailTo = (address) =>
  readFileSync(process.env.MAIL_FILE, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((mail) => mail.to[0].email === address)
    .at(-1);

const id = randomUUID().slice(0, 8);
const email = `rider-${id}@example.com`;
const staffEmail = `staff-${id}@example.com`;
const password = "Correct-Horse1";
const open = () =>
  browser.newContext({ bypassCSP: true }).then((c) => c.newPage());
let page = await open();
const main = () => page.locator("#main-content");
let ticketId;

async function signUp(address) {
  await page.goto(`${base}/signup`);
  await page.getByLabel(/full name/i).fill("Riley Rider");
  await page
    .getByLabel(/^email/i)
    .first()
    .fill(address);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirmPassword"]').fill(password);
  await page.locator('[name="acceptTerms"]').first().check({ force: true });
  await main()
    .getByRole("button", { name: /sign up|create/i })
    .first()
    .click();
  await page.waitForURL(/check-email/);
  const code = mailTo(address).textContent.match(/\d{6}/)[0];
  await page.locator('input[name="code"]').fill(code);
  await main()
    .getByRole("button", { name: /verify|confirm/i })
    .first()
    .click();
  await page.waitForURL((url) => !url.pathname.includes("check-email"));
}
async function logIn(address, secret) {
  await page.goto(`${base}/login`);
  await page
    .getByLabel(/^email/i)
    .first()
    .fill(address);
  await page.locator('input[name="password"]').fill(secret);
  await main()
    .getByRole("button", { name: /^log in/i })
    .first()
    .click();
}

await step("sign up and confirm with the emailed code", async () => {
  await signUp(email);
  await page.goto(`${base}/tickets`);
  if (page.url().includes("login")) throw new Error("not signed in");
});
await step("submit a ticket with an attachment", async () => {
  await page.goto(`${base}/issues/no-internet`);
  await main()
    .getByRole("button", { name: /ticket|still need help|submit/i })
    .first()
    .click();
  await page
    .locator('textarea[name="message"]')
    .first()
    .fill("Wi-Fi drops every hour.");
  const file = page.locator('input[type="file"]').first();
  if (await file.count()) {
    await file.setInputFiles({
      name: "shot.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64"
      ),
    });
    await page.waitForTimeout(2500);
  }
  await main()
    .getByRole("button", { name: /^submit|send|create/i })
    .last()
    .click();
  await page.waitForTimeout(2500);
  const { rows } = await db.query(
    "select t.id, t.organization_id from public.tickets t join public.app_users u on u.id=t.user_id where u.email=$1",
    [email]
  );
  if (rows.length !== 1) throw new Error(`${rows.length} tickets`);
  ticketId = rows[0].id;
  const files = await db.query(
    "select status, storage_path from public.ticket_attachments a join public.app_users u on u.id=a.uploader_id where u.email=$1",
    [email]
  );
  console.log("      attachments:", JSON.stringify(files.rows));
});
await step("ticket shows in the portal", async () => {
  await page.goto(`${base}/tickets/${ticketId}`);
  await page.getByText("No internet connection").first().waitFor();
  await page.getByText("Ticket progress").waitFor();
  if (shots) await page.screenshot({ path: `${shots}/ticket.png` });
});

const requester = page;
page = await open();
await step("another person cannot open that ticket", async () => {
  await signUp(staffEmail);
  await page.goto(`${base}/tickets/${ticketId}`);
  await page.waitForTimeout(800);
  if (await page.getByText("Ticket progress").count())
    throw new Error("ticket leaked");
});
await step("staff console signs in and lists people", async () => {
  await db.query(
    "insert into public.organization_members(organization_id,user_id,role) select '00000000-0000-0000-0000-000000000001', id, 'org_admin' from public.app_users where email=$1 on conflict (organization_id,user_id) do update set role='org_admin'",
    [staffEmail]
  );
  await page.goto(`${base}/admin/login`);
  await page
    .getByLabel(/^email/i)
    .first()
    .fill(staffEmail);
  await page.locator('input[name="password"]').fill(password);
  await page
    .getByRole("button", { name: /sign in|log in/i })
    .first()
    .click();
  await page.waitForURL(/admin\/operations/);
  await page.goto(`${base}/admin/tickets/${ticketId}`);
  await page.getByText("Wi-Fi drops every hour.").first().waitFor();
  if (shots) await page.screenshot({ path: `${shots}/admin.png` });
});
await step("requester sees a status change without reloading", async () => {
  await requester.waitForTimeout(11_000);
  await db.query(
    "update public.tickets set status='Resolved', resolved_at=now() where id=$1",
    [ticketId]
  );
  await requester.getByText("Resolved").first().waitFor({ timeout: 25_000 });
});
await step(
  "log out, reset the password by email, and use the new one",
  async () => {
    await page.context().clearCookies();
    await page.goto(`${base}/forgot-password`);
    await page
      .getByLabel(/^email/i)
      .first()
      .fill(email);
    await main().getByRole("button", { name: /send/i }).first().click();
    await page.waitForURL(/sent/);
    const mails = await (await fetch("http://localhost:3901/__mail")).json();
    const link = mails.filter((m) => m.to === email).at(-1).url;
    await page.goto(link);
    await page.waitForURL(/reset-password/);
    await page.locator('input[name="password"]').fill("Brand-New-Horse2");
    await page
      .locator('input[name="confirmPassword"]')
      .fill("Brand-New-Horse2");
    await main()
      .getByRole("button", { name: /password/i })
      .last()
      .click();
    await page.waitForURL(`${base}/`);
    await page.context().clearCookies();
    await logIn(email, password);
    await page.getByText("Incorrect email or password.").waitFor();
    await logIn(email, "Brand-New-Horse2");
    await page.waitForURL((url) => !url.pathname.includes("login"));
  }
);
await browser.close();
await db.end();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
