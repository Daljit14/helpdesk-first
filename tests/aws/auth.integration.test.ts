// @vitest-environment node
// Runs the app's own auth, data and storage code against tests/aws/stack.sh.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import pg from "pg";

const canRun = process.env.RUN_AWS_STACK_TEST === "true";
const sent = vi.hoisted(() => ({ mail: [] as { to: string; text: string }[] }));
vi.mock("@/lib/notifications/email", () => ({
  sendEmail: async (mail: { to: string; text: string }) => {
    sent.mail.push(mail);
    return { ok: true };
  },
}));

import { createServerAuthClient, type CookieJar } from "@/lib/backend/auth";
import { createServiceClient, createUserClient } from "@/lib/backend/data";
import { drainStatusPushes } from "@/lib/backend/status-push";
import { storage } from "@/lib/backend/storage";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";

const gateway = "http://localhost:3901";

class Jar implements CookieJar {
  values = new Map<string, string>();
  get(name: string) {
    const value = this.values.get(name);
    return value ? { value } : undefined;
  }
  set(name: string, value: string) {
    if (value) this.values.set(name, value);
    else this.values.delete(name);
  }
}
const browser = () => {
  const jar = new Jar();
  return { jar, auth: () => createServerAuthClient(jar) };
};
const address = () => `person-${randomUUID()}@example.com`;
const codeFor = (email: string) =>
  sent.mail
    .filter((m) => m.to === email)
    .at(-1)!
    .text.match(/\d{6}/)![0];
const password = "Correct-Horse1";

async function signUp(email = address()) {
  const b = browser();
  const result = await b.auth().signUp({
    email,
    password,
    options: { data: { full_name: "Pat Person" } },
  });
  expect(result.error).toBeNull();
  return { ...b, email };
}

describe.skipIf(!canRun)("Amplify backend", () => {
  beforeEach(() => {
    vi.stubEnv("HELP_DESK_AUTH_SECRET", "test-secret-test-secret-test-secret");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
  });

  test("sign-up needs the emailed code, then signs in that browser only", async () => {
    const { jar, auth, email } = await signUp();
    expect((await auth().getUser()).data.user).toBeNull();
    const early = await browser()
      .auth()
      .signInWithPassword({ email, password });
    expect(early.error?.message).toBe("Email not confirmed");

    const wrong = codeFor(email) === "000000" ? "111111" : "000000";
    expect(
      (await auth().verifyOtp({ email, token: wrong, type: "signup" })).error
    ).toBeTruthy();
    const other = browser();
    const ok = await auth().verifyOtp({
      email,
      token: codeFor(email),
      type: "signup",
    });
    expect(ok.error).toBeNull();
    const me = (await auth().getUser()).data.user;
    expect(me).toMatchObject({
      email,
      user_metadata: { full_name: "Pat Person" },
    });
    expect(me?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await other.auth().getUser()).data.user).toBeNull();
    expect(jar.values.has("hd_pending")).toBe(false);

    const claims = (await auth().getClaims()).data!.claims;
    expect(claims.sub).toBe(me!.id);
    expect(claims.aal).toBe("aal1");
    const [{ timestamp }] = claims.amr as { timestamp: number }[];
    expect(Math.abs(Date.now() / 1000 - timestamp)).toBeLessThan(60);

    await auth().signOut();
    expect((await auth().getUser()).data.user).toBeNull();
  });

  test("five wrong codes burn the code", async () => {
    const { auth, email } = await signUp();
    const right = codeFor(email);
    const wrong = right === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1)
      await auth().verifyOtp({ email, token: wrong, type: "signup" });
    expect(
      (await auth().verifyOtp({ email, token: right, type: "signup" })).error
    ).toBeTruthy();
  });

  test("an unconfirmed account sees no data even with a valid token", async () => {
    const { email } = await signUp();
    const response = await fetch(`${gateway}/auth/sign-in/email`, {
      method: "POST",
      headers: {
        apikey: "hpk_v1.local",
        "content-type": "application/json",
        origin: gateway,
      },
      body: JSON.stringify({ email, password }),
    });
    const cookie = response.headers.getSetCookie()[0].split(";")[0];
    const { token } = await (
      await fetch(`${gateway}/auth/token`, {
        headers: { apikey: "hpk_v1.local", cookie },
      })
    ).json();
    const direct = createUserClient(token);
    const insert = await direct
      .from("bookmarks")
      .insert({ user_id: randomUUID(), issue_id: "x" });
    expect(insert.error).toBeTruthy();
    expect((await direct.from("tickets").select("id")).data).toEqual([]);
    expect((await direct.from("app_users").select("id")).error?.code).toBe(
      "42501"
    );
    expect(
      (
        await direct.rpc("verify_legacy_password", {
          p_email: email,
          p_password: password,
        })
      ).error
    ).toBeTruthy();
  });

  test("an old Supabase password works once and is then forgotten", async () => {
    const email = address();
    const id = randomUUID();
    const admin = createServerAdmin({ baseUrl: `${gateway}/auth` });
    const created = await admin.createUser({
      email,
      name: "Imported",
      password: randomUUID(),
      data: { emailVerified: true },
    });
    const db = new pg.Client({
      connectionString: process.env.AWS_STACK_DATABASE_URL,
    });
    await db.connect();
    try {
      await db.query(
        "insert into public.app_users(id,backend_user_id,email,email_confirmed_at) values ($1,$2,$3,now())",
        [id, created.data.user!.id, email]
      );
      await db.query(
        "insert into private.legacy_credentials(user_id,password_hash) values ($1, extensions.crypt($2, extensions.gen_salt('bf',10)))",
        [id, password]
      );
      const wrong = await browser()
        .auth()
        .signInWithPassword({ email, password: "Wrong-Horse1" });
      expect(wrong.error).toBeTruthy();
      const b = browser();
      const right = await b.auth().signInWithPassword({ email, password });
      expect(right.error).toBeNull();
      expect(right.data.user?.id).toBe(id);
      const left = await db.query(
        "select 1 from private.legacy_credentials where user_id=$1",
        [id]
      );
      expect(left.rowCount).toBe(0);
      const again = await browser()
        .auth()
        .signInWithPassword({ email, password });
      expect(again.error).toBeNull();
    } finally {
      await db.end();
    }
  });

  test("a reset link changes the password, retires the old one, and works once", async () => {
    const { auth, email } = await signUp();
    await auth().verifyOtp({ email, token: codeFor(email), type: "signup" });
    const visitor = browser();
    await visitor.auth().resetPasswordForEmail(email, {
      redirectTo: "http://localhost:3000/auth/callback?next=/reset-password",
    });
    const mails = (await (await fetch(`${gateway}/__mail`)).json()) as {
      to: string;
      url: string;
      token: string;
    }[];
    const mail = mails.filter((m) => m.to === email).at(-1)!;
    const back = new URL(new URL(mail.url).searchParams.get("callbackURL")!);
    const account = back.searchParams.get("account")!;
    const open = () =>
      visitor
        .auth()
        .exchangeCodeForSession(`recovery.${account}~${mail.token}`);
    expect(
      (
        await visitor
          .auth()
          .exchangeCodeForSession(`recovery.${account}x~${mail.token}`)
      ).error
    ).toBeTruthy();
    expect((await open()).error).toBeNull();
    const next = "Brand-New-Horse2";
    expect(
      (await visitor.auth().updateUser({ password: next })).error
    ).toBeNull();
    expect((await visitor.auth().getUser()).data.user?.email).toBe(email);
    expect(
      (await browser().auth().signInWithPassword({ email, password })).error
    ).toBeTruthy();
    await open();
    expect(
      (await visitor.auth().updateUser({ password: "Third-Horse-3" })).error
    ).toBeTruthy();
  });

  test("Google sign-in links to the existing account; other browsers can't finish it", async () => {
    const { auth, email } = await signUp();
    const before = await auth().verifyOtp({
      email,
      token: codeFor(email),
      type: "signup",
    });
    const b = browser();
    const started = await b.auth().signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: "http://localhost:3000/auth/callback?next=/tickets",
        queryParams: { prompt: "login" },
      },
    });
    expect(started.data.url).toContain("prompt=login");
    const park = async (input: object) =>
      (
        (await (
          await fetch(`${gateway}/__park`, {
            method: "POST",
            body: JSON.stringify(input),
          })
        ).json()) as { handle: string }
      ).handle;
    const handle = await park({ email, name: "Pat", emailVerified: true });
    expect(
      (await browser().auth().exchangeCodeForSession(`resume.${handle}`)).error
    ).toBeTruthy();
    const done = await b.auth().exchangeCodeForSession(`resume.${handle}`);
    expect(done.error).toBeNull();
    expect(done.data.user?.id).toBe(before.data.user?.id);
    expect(done.data.user?.app_metadata.providers).toEqual(["email", "google"]);

    // An address the provider did not verify gets no access without a code.
    const m = browser();
    await m.auth().signInWithOAuth({
      provider: "azure",
      options: { redirectTo: "http://localhost:3000/auth/callback" },
    });
    const unverified = await m
      .auth()
      .exchangeCodeForSession(
        `resume.${await park({ email: address(), name: "M", emailVerified: false })}`
      );
    expect(unverified.error?.code).toBe("email_not_confirmed");
    expect((await m.auth().getUser()).data.user).toBeNull();
  });

  test("invitations and domain claims use the confirmed address", async () => {
    const service = createServiceClient();
    const { auth, email } = await signUp();
    await auth().verifyOtp({ email, token: codeFor(email), type: "signup" });
    const org = randomUUID();
    expect(
      (await service.from("organizations").insert({ id: org, name: "Invited" }))
        .error
    ).toBeNull();
    const token = randomUUID();
    const hash = Buffer.from(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
    ).toString("hex");
    const me = (await auth().getUser()).data.user!;
    const invited = await service.from("organization_invitations").insert({
      organization_id: org,
      email,
      role: "support_agent",
      token_hash: hash,
      invited_by: me.id,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(invited.error).toBeNull();
    const mine = createUserClient(await auth().accessToken());
    const accepted = await mine.rpc("accept_invitation", { raw_token: token });
    expect(accepted.error).toBeNull();
    expect(accepted.data).toBe(org);
  });

  test("a status change is queued once and delivered to one caller", async () => {
    const service = createServiceClient();
    const { auth, email } = await signUp();
    await auth().verifyOtp({ email, token: codeFor(email), type: "signup" });
    const me = (await auth().getUser()).data.user!;
    const org = randomUUID();
    await service.from("organizations").insert({ id: org, name: "Push" });
    const ticket = await service
      .from("tickets")
      .insert({
        organization_id: org,
        user_id: me.id,
        issue_id: "no-internet",
        issue_title: "No internet",
        message: "Help",
        status: "Open",
      })
      .select("id")
      .single();
    expect(ticket.error).toBeNull();
    await service
      .from("tickets")
      .update({ status: "In Progress" })
      .eq("id", ticket.data!.id);
    await service
      .from("tickets")
      .update({ message: "Help!" })
      .eq("id", ticket.data!.id);
    const queued = await service
      .from("ticket_status_push_queue")
      .select("status")
      .eq("ticket_id", ticket.data!.id);
    expect(queued.data).toEqual([{ status: "In Progress" }]);
    await drainStatusPushes(service);
    expect(await drainStatusPushes(service)).toEqual({ sent: 0, failed: 0 });
  });

  test("the retention purge runs", async () => {
    const result = await createServiceClient().rpc("purge_expired_attachments");
    expect(result.error).toBeNull();
  });

  test.skipIf(!process.env.HELP_DESK_S3_ENDPOINT)(
    "files round-trip, never overwrite, and uploads obey type and size",
    async () => {
      const area = storage.from("ticket-attachments-quarantine");
      const path = `${randomUUID()}/a.png`;
      const bytes = new Uint8Array([1, 2, 3, 4]);
      expect(
        (await area.upload(path, bytes, { contentType: "image/png" })).error
      ).toBeNull();
      expect(
        (await area.upload(path, bytes, { contentType: "image/png" })).error
      ).toBeTruthy();
      const back = await area.download(path);
      expect(new Uint8Array(await back.data!.arrayBuffer())).toEqual(bytes);
      const link = await area.createSignedUrl(path, 60);
      expect((await fetch(link.data!.signedUrl)).status).toBe(200);
      expect((await area.remove([path])).error).toBeNull();
      expect((await area.download(path)).error).toBeTruthy();
      expect((await area.download("../secret")).error?.message).toBe(
        "Invalid storage path."
      );
      const post = await area.createUpload(path, "image/png", 4);
      const policy = JSON.parse(
        Buffer.from(post.data!.fields.Policy, "base64").toString()
      );
      expect(policy.conditions).toContainEqual(["content-length-range", 1, 4]);
      expect(policy.conditions).toContainEqual([
        "eq",
        "$Content-Type",
        "image/png",
      ]);
      const form = new FormData();
      for (const [k, v] of Object.entries(post.data!.fields)) form.append(k, v);
      form.append("file", new Blob([bytes], { type: "image/png" }));
      expect(
        (await fetch(post.data!.url, { method: "POST", body: form })).ok
      ).toBe(true);
      expect((await area.download(path)).error).toBeNull();
    }
  );
});
