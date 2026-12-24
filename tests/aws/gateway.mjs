// Local stand-in for a deployed Amplify backend, for rehearsals and CI: one
// host serving /auth (the Better Auth version AWS runs) and /rest (PostgREST).
// It follows the documented contract but is not AWS's code, so a preview
// deployment still has to confirm the results. Never use it for real data.
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import pg from "pg";

const require = createRequire(
  createRequire(import.meta.url).resolve("@aws-amplifygen3/auth-js")
);
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { betterAuth } = await load("better-auth");
const { getMigrations } = await load("better-auth/db/migration");

const port = Number(process.env.GATEWAY_PORT ?? 3901);
const rest = process.env.GATEWAY_POSTGREST ?? "http://127.0.0.1:3902";
const secret = process.env.GATEWAY_JWT_SECRET;
const key = "hpk_v1.local";
const base = `http://localhost:${port}`;
const pool = new pg.Pool({
  connectionString: process.env.GATEWAY_DATABASE_URL,
});
const mail = [];

const auth = betterAuth({
  baseURL: base,
  basePath: "/auth",
  secret,
  database: pool,
  logger: { level: "error" },
  telemetry: { enabled: false },
  advanced: { cookiePrefix: "amplifygen3" },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 8,
    sendResetPassword: async ({ user, url, token }) =>
      void mail.push({ to: user.email, url, token }),
  },
  trustedOrigins: [base, "http://localhost:3000", "http://localhost:3200"],
  rateLimit: { enabled: false },
});
await (await getMigrations(auth.options)).runMigrations();
const ctx = await auth.$context;

const b64 = (value) => Buffer.from(value).toString("base64url");
function jwt(claims) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(
    JSON.stringify({ iat: now, exp: now + 900, ...claims })
  )}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}
const signed = (request) =>
  Boolean(request.headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256"));
const json = (status, body, headers = {}) =>
  Response.json(body, { status, headers });

const parked = new Map();
const admin = {
  async "POST /create-user"({ email, password, name, data = {} }) {
    const address = email.toLowerCase();
    if ((await ctx.internalAdapter.findUserByEmail(address))?.user)
      return json(422, { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" });
    const user = await ctx.internalAdapter.createUser({
      email: address,
      name,
      emailVerified: data.emailVerified === true,
    });
    if (password)
      await ctx.internalAdapter.linkAccount({
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: await ctx.password.hash(password),
      });
    return json(200, { user });
  },
  async "POST /set-user-password"({ userId, newPassword }) {
    if (newPassword.length < 8)
      return json(400, { code: "PASSWORD_TOO_SHORT" });
    await ctx.internalAdapter.updatePassword(
      userId,
      await ctx.password.hash(newPassword)
    );
    return json(200, { status: true });
  },
  async "POST /update-user"({ userId, data }) {
    return json(200, await ctx.internalAdapter.updateUser(userId, data));
  },
  async "POST /revoke-user-sessions"({ userId }) {
    await pool.query('delete from session where "userId" = $1', [userId]);
    return json(200, { success: true });
  },
  async "POST /remove-user"({ userId }) {
    await pool.query('delete from "user" where id = $1', [userId]);
    return json(200, { success: true });
  },
  async "GET /list-users"(_, url) {
    const { rows } = await pool.query(
      'select id,email,name,"emailVerified" from "user" order by email limit $1 offset $2',
      [url.searchParams.get("limit") ?? 50, url.searchParams.get("offset") ?? 0]
    );
    return json(200, { users: rows, total: rows.length });
  },
};

async function dataApi(request, url) {
  const headers = new Headers(request.headers);
  if (signed(request))
    headers.set("authorization", `Bearer ${jwt({ role: "service_role" })}`);
  else if (!headers.get("authorization"))
    headers.set("authorization", `Bearer ${jwt({ role: "anon" })}`);
  for (const name of ["host", "apikey", "connection", "content-length"])
    headers.delete(name);
  const body = await request.arrayBuffer();
  const response = await fetch(rest + url.pathname.slice(5) + url.search, {
    method: request.method,
    headers,
    ...(body.byteLength ? { body } : {}),
  });
  const out = new Headers(response.headers);
  out.delete("content-encoding");
  out.delete("transfer-encoding");
  return new Response(response.status === 204 ? null : response.body, {
    status: response.status,
    headers: out,
  });
}

async function resume(request) {
  const { handle } = await request.json();
  const input = parked.get(handle);
  parked.delete(handle);
  if (
    !input ||
    !request.headers.get("x-amplifygen3-session")?.includes("state=st4te")
  )
    return json(400, { code: "INVALID_HANDLE" });
  const found = await ctx.internalAdapter.findUserByEmail(input.email);
  const user = found?.user ?? (await ctx.internalAdapter.createUser(input));
  const session = await ctx.internalAdapter.createSession(user.id);
  const mac = createHmac("sha256", secret)
    .update(session.token)
    .digest("base64");
  return json(
    200,
    { redirectTo: "http://localhost:3000/" },
    {
      "X-AmplifyGen3-Set-Session": JSON.stringify([
        `amplifygen3.session_token=${encodeURIComponent(`${session.token}.${mac}`)}; Path=/; HttpOnly; Max-Age=604800`,
      ]),
    }
  );
}

async function handle(request) {
  const url = new URL(request.url);
  // Test hooks: read captured mail, and pretend a provider sent someone back.
  if (url.pathname === "/__mail") return json(200, mail);
  if (url.pathname === "/__park") {
    const id = randomUUID();
    parked.set(id, await request.json());
    return json(200, { handle: id });
  }
  // A link opened from an email carries a token, not the key.
  const emailed = /^\/auth\/reset-password\/[^/]+$/.test(url.pathname);
  if (
    !emailed &&
    !signed(request) &&
    request.headers.get("apikey") !== key
  )
    return json(401, { code: "invalid_credential" });
  if (url.pathname.startsWith("/rest/")) return dataApi(request, url);

  const path = url.pathname.slice("/auth".length);
  if (path === "/health") return json(200, { ok: true });
  if (path.startsWith("/admin/")) {
    if (!signed(request)) return json(403, { code: "FORBIDDEN" });
    const action = admin[`${request.method} ${path.slice("/admin".length)}`];
    if (!action) return json(404, { code: "NOT_FOUND" });
    return action(request.method === "POST" ? await request.json() : null, url);
  }
  if (path === "/token") {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return json(401, { code: "UNAUTHORIZED" });
    return json(200, {
      token: jwt({
        role: "authenticated",
        sub: session.user.id,
        email: session.user.email,
        email_verified: session.user.emailVerified,
      }),
    });
  }
  if (path === "/sign-in/social") {
    const { provider, callbackURL } = await request.json();
    const target = new URL("https://provider.example/authorize");
    target.searchParams.set("client", provider);
    target.searchParams.set("back", callbackURL);
    return json(
      200,
      { url: target.href, redirect: true },
      {
        "X-AmplifyGen3-Set-Session": JSON.stringify([
          "amplifygen3.state=st4te; Path=/; HttpOnly",
        ]),
      }
    );
  }
  if (path === "/token-mode/resume") return resume(request);
  return auth.handler(request);
}

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let response;
  try {
    response = await handle(
      new Request(base + req.url, {
        method: req.method,
        headers: Object.entries(req.headers).flatMap(([k, v]) =>
          Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]
        ),
        ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
      })
    );
  } catch (error) {
    console.error(error);
    response = json(500, { code: "GATEWAY_ERROR" });
  }
  const cookies = response.headers.getSetCookie();
  const headers = Object.fromEntries(response.headers);
  delete headers["set-cookie"];
  res.writeHead(response.status, {
    ...headers,
    ...(cookies.length ? { "set-cookie": cookies } : {}),
  });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`gateway on ${base}`));
