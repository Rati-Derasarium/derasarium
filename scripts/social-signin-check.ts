import "./require-disposable-test-database.ts";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import jwt from "jsonwebtoken";
import { CURRENT_POLICY_VERSIONS } from "@derasarium/shared";
import { isAppleCallback, httpSecurity } from "../packages/server/src/config/httpSecurity";
import { corsOptions } from "../packages/server/src/config/cors";
import { authRouter } from "../packages/server/src/routes/auth";
import { accountRouter } from "../packages/server/src/routes/account";
import { pool } from "../packages/server/src/db/client";
import { tournamentTestDatabase } from "./tournament-test-database";

function check(label: string, ok: unknown) {
  if (!ok) throw Error("FAIL " + label);
  console.log("PASS " + label);
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(httpSecurity, cors((req: express.Request, done) =>
    done(null, isAppleCallback(req) ? { origin: false } : corsOptions)), cookieParser(), express.json());
  app.use("/api/auth", authRouter);
  app.use("/api/account", accountRouter);
  const server = createServer(app);
  const request = globalThis.fetch;
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const api = origin + "/api/auth/social/";
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "offline", alg: "RS256", use: "sig" };
    const googleId = "fixture.apps.googleusercontent.com";
    const appleId = "com.example.derasarium";
    const email = "player@gmail.com";
    const password = "Example-Backup-Password9!";
    let subject = "one";
    let nonce = "";
    let address = email;
    let client = 1;
    globalThis.fetch = async input => {
      const url = String(input);
      if (url === "https://www.googleapis.com/oauth2/v3/certs" || url === "https://appleid.apple.com/auth/keys")
        return Response.json({ keys: [jwk] });
      const apple = url === "https://appleid.apple.com/auth/token";
      if (!apple && url !== "https://oauth2.googleapis.com/token") throw Error("Unexpected outbound request");
      return Response.json({ id_token: jwt.sign({
        email: address, email_verified: true, nonce, sub: subject,
        iss: apple ? "https://appleid.apple.com" : "https://accounts.google.com",
        aud: apple ? appleId : googleId,
      }, keys.privateKey, { expiresIn: 180, algorithm: "RS256", keyid: "offline" }) });
    };
    const post = (path: string, body: object, cookie = "") => request(origin + "/api/" + path, {
      method: "POST", headers: { cookie, "content-type": "application/json", "x-forwarded-for": "192.0.2." + client },
      body: JSON.stringify(body),
    });
    const cookie = (r: Response) => r.headers.get("set-cookie")?.split(";")[0] ?? "";
    const list = async () => (await (await request(api + "providers")).json()).providers;
    check("providers hidden without server credentials", (await list()).length === 0);
    check("disabled provider cannot initiate", (await request(api + "google/start")).status === 404);
    Object.assign(process.env, {
      GOOGLE_CLIENT_ID: googleId, GOOGLE_CLIENT_SECRET: "offline-test",
      APPLE_SERVICE_ID: appleId, APPLE_TEAM_ID: "ABCDEFGHIJ", APPLE_KEY_ID: "1234567890",
      APPLE_PRIVATE_KEY: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    check("only provider names are public", (await list()).join() === "google,apple");
    check("arbitrary return target rejected", (await request(api + "google/start?target=https://example.com&challenge=" + "a".repeat(43))).status === 400);
    const form = (path: string, body: URLSearchParams, token: string, source = "https://appleid.apple.com") =>
      request(api + path, { method: "POST", body, redirect: "manual", headers: { origin: source, cookie: token } });
    check("Apple cannot POST to player endpoints", (await form("complete", new URLSearchParams(), "")).status === 403);

    async function flow(provider: "google" | "apple", target: string, cancel = false) {
      client++;
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const start = await request(api + provider + "/start?target=" + target + "&challenge=" + challenge, { redirect: "manual" });
      const url = new URL(start.headers.get("location")!);
      nonce = url.searchParams.get("nonce")!;
      const state = url.searchParams.get("state")!;
      const data = new URLSearchParams({ state, ...(cancel ? { error: "access_denied" } : { code: "test-code" }) });
      const callback = (value: string) => provider === "apple"
        ? form("apple/callback", data, value)
        : request(api + "google/callback?" + data, { redirect: "manual", headers: { cookie: value } });
      check("browser cookie binding " + target, (await callback("")).status === 400);
      if (provider === "apple") check("Apple rejects untrusted origins", (await form("apple/callback", data, cookie(start), "https://example.org")).status === 403);
      const returned = await callback(cookie(start));
      const location = returned.headers.get("location") ?? "";
      const destination = target === "native" ? "derasarium-staging://signin/return?ticket=" :
        "http://127.0.0.1:5173" + (target === "web" ? "/login" : "/mobile/online?tab=account") + "#derasarium-social=";
      check("return pinned and no session in callback " + target,
        returned.status === 303 && !returned.headers.has("access-control-allow-origin") && location.startsWith(destination) &&
        !location.includes("test-code") && !cookie(returned).includes("ac_session"));
      check("authorization state cannot replay " + target, (await callback(cookie(start))).status === 400);
      const ticket = location.slice(destination.length);
      if (cancel) { check("cancel returns no sign-in ticket", ticket === "cancelled"); return { ticket, verifier }; }
      check("only opaque ticket returned " + target, /^[\w-]{43}$/.test(ticket));
      return { ticket, verifier };
    }

    const complete = (proof: object) => post("auth/social/complete", proof);
    await flow("apple", "mobile", true);
    const google = await flow("google", "web");
    check("wrong client cannot redeem receipt", (await complete({ ...google, verifier: "a".repeat(43) })).status === 400);
    const registration = await complete(google);
    const result = await registration.json();
    check("new player receives scoped proof only", result.step === "signup" && result.email === email && !cookie(registration));
    check("ticket cannot replay", (await complete(google)).status === 400);
    const signup = { password, email, username: "SocialPlayer", verificationToken: result.verificationToken };
    check("policy consent still mandatory", (await post("auth/signup", signup)).status === 400);
    const acceptedPolicies = { termsVersion: CURRENT_POLICY_VERSIONS.TERMS, privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY };
    const created = await post("auth/signup", { ...signup, acceptedPolicies });
    const user = (await created.json()).user;
    check("signup creates verified account and session", created.status === 201 && user?.isEmailVerified && cookie(created).startsWith("ac_session="));
    check("exactly one binding persisted", (await pool.query("SELECT * FROM social_identities WHERE user_id=$1", [user.id])).rowCount === 1);
    address = "changed@gmail.com";
    const returning = await complete(await flow("google", "native"));
    check("stable subject signs in after email change", (await returning.json()).user?.id === user.id && cookie(returning));
    address = email;
    const candidate = await complete(await flow("apple", "mobile"));
    const proof = await candidate.json();
    check("same email and same sub from another issuer do not grant access", proof.step === "link" && !cookie(candidate));
    const link = (p: string) => post("auth/social/link", { password: p, verificationToken: proof.verificationToken });
    check("password required for first link", (await link("Incorrect-9")).status === 401);
    const linked = await Promise.all([link(password), link(password)]);
    check("one concurrent password link wins", linked.filter(r => r.status === 200 && cookie(r)).length === 1 && linked.some(r => r.status === 409));
    const apple = await complete(await flow("apple", "native"));
    check("linked Apple identity signs in to same account", (await apple.json()).user?.id === user.id);
    await pool.query("UPDATE users SET status='suspended' WHERE id=$1", [user.id]);
    check("suspended player denied", (await complete(await flow("apple", "web"))).status === 403);
    await pool.query("UPDATE users SET status='active', role='admin' WHERE id=$1", [user.id]);
    check("privileged account denied", (await complete(await flow("google", "web"))).status === 403);
    await pool.query("UPDATE users SET role='user' WHERE id=$1", [user.id]);
    const changed = await post("account/change-password", { currentPassword: password, newPassword: password + "2" }, cookie(apple));
    check("password change removes all linked providers", changed.status === 200 && (await pool.query("SELECT * FROM social_identities")).rowCount === 0);
    subject = "two";
    check("unlinked identity still requires password", (await (await complete(await flow("google", "web"))).json()).step === "link");
  } finally {
    globalThis.fetch = request;
    server.close();
    await cleanup();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
