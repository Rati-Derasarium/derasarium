import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import { authorizationUrl, exchangeIdentity, providerEnabled, type SocialProvider } from "../packages/server/src/auth/socialProviders.ts";

const googleIdentityKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const appleIdentityKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rotatedGoogleKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const appleClientKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const applePem = appleClientKey.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const mockEnv = {
  GOOGLE_CLIENT_ID: "123-google-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "mock-google-secret",
  APPLE_SERVICE_ID: "dev.derasarium.web",
  APPLE_TEAM_ID: "ABCDEF1234",
  APPLE_KEY_ID: "1234ABCDEF",
  APPLE_PRIVATE_KEY: applePem.replace(/\n/g, "\\n"),
};
const tokenUrls = {
  google: "https://oauth2.googleapis.com/token",
  apple: "https://appleid.apple.com/auth/token",
};
const keyUrls = {
  google: "https://www.googleapis.com/oauth2/v3/certs",
  apple: "https://appleid.apple.com/auth/keys",
};
const requestArgs = {
  redirectUri: "https://stage.example.test/auth/callback",
  nonce: "expected-nonce",
  state: "opaque-state",
  // RFC 7636 Appendix B test verifier.
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
};
const keyId = "shared-identity-key";
const rotatedKeyId = "rotated-identity-key";
const keySet = {
  google: [{ ...googleIdentityKey.publicKey.export({ format: "jwk" }), kid: keyId, alg: "RS256", use: "sig" }],
  apple: [{ ...appleIdentityKey.publicKey.export({ format: "jwk" }), kid: keyId, alg: "RS256", use: "sig" }],
};
const rotatedGoogleJwk = {
  ...rotatedGoogleKey.publicKey.export({ format: "jwk" }), kid: rotatedKeyId, alg: "RS256", use: "sig",
};
const tokenResponses = new Map<string, Response>();
const requests: Array<{ url: string; init: RequestInit | undefined }> = [];

function identityToken(provider: SocialProvider, extraClaims: Record<string, unknown> = {}, options?: {
  key?: typeof googleIdentityKey.privateKey;
  keyId?: string;
  algorithm?: "RS256" | "ES256" | "HS256";
  omitIssuedAt?: boolean;
  omitKeyId?: boolean;
}) {
  const isGoogle = provider === "google";
  const now = Math.floor(Date.now() / 1000);
  const payload = Object.fromEntries(Object.entries({
    iss: isGoogle ? "https://accounts.google.com" : "https://appleid.apple.com",
    aud: isGoogle ? mockEnv.GOOGLE_CLIENT_ID : mockEnv.APPLE_SERVICE_ID,
    sub: isGoogle ? "google-subject" : "apple-subject",
    nonce: requestArgs.nonce,
    iat: now,
    exp: now + 300,
    email: isGoogle ? "Player@Gmail.com" : "player@privaterelay.appleid.com",
    email_verified: isGoogle ? true : "true",
    ...extraClaims,
  }).filter(([, value]) => value !== undefined));
  const signingKey = options?.algorithm === "HS256" ? "symmetric-test-key" :
    options?.key ?? (isGoogle ? googleIdentityKey.privateKey : appleIdentityKey.privateKey);
  return jwt.sign(payload, signingKey, {
    algorithm: options?.algorithm ?? "RS256",
    ...(options?.omitKeyId ? {} : { keyid: options?.keyId ?? keyId }),
    noTimestamp: options?.omitIssuedAt === true,
  });
}

function exchange(provider: SocialProvider, code: string, token: string) {
  tokenResponses.set(code, Response.json({ id_token: token, access_token: "discarded-access-token" }));
  return exchangeIdentity({ ...requestArgs, provider, code });
}

function assertRejected(result: Promise<unknown>) {
  return assert.rejects(result, { message: "Social sign-in could not be verified" });
}

const suiteName = "social provider authorization and identity verification";

test(suiteName, async (suite) => {
  let subtestFailed = false;
  const check = (name: string, run: () => void | Promise<void>) =>
    suite.test(name, async () => {
      try {
        await run();
      } catch (error) {
        subtestFailed = true;
        console.log("FAIL " + name);
        throw error;
      }
      console.log("PASS " + name);
    });

  const previousEnv = Object.fromEntries(Object.keys(mockEnv).map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, mockEnv);
  let failGoogleJwks = false;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === keyUrls.google) return Response.json(
      failGoogleJwks ? { error: "mock-jwks-unavailable" } : { keys: keySet.google },
      { status: failGoogleJwks ? 503 : 200 },
    );
    if (url === keyUrls.apple) return Response.json({ keys: keySet.apple });
    if (url === tokenUrls.google || url === tokenUrls.apple) {
      assert.ok(init?.body instanceof URLSearchParams);
      const code = init.body.get("code") ?? "";
      if (code === "network-failure") throw new Error("upstream contents that must remain private");
      const response = tokenResponses.get(code);
      return response ?? Response.json({ error: "invalid_grant", detail: "private detail" }, { status: 400 });
    }
    assert.fail("request outside fixed provider endpoints");
  };

  try {
    await check("both configured providers are enabled", () => {
      assert.equal(providerEnabled("google"), true);
      assert.equal(providerEnabled("apple"), true);
      process.env.APPLE_PRIVATE_KEY = applePem;
      assert.equal(providerEnabled("apple"), true);
      process.env.APPLE_PRIVATE_KEY = mockEnv.APPLE_PRIVATE_KEY;
    });

    await check("missing and malformed credentials disable providers", () => {
      for (const [key, provider, malformed] of [
        ["GOOGLE_CLIENT_ID", "google", "https://example.test"],
        ["GOOGLE_CLIENT_SECRET", "google", "invalid secret value"],
        ["APPLE_SERVICE_ID", "apple", "https://example.test"],
        ["APPLE_TEAM_ID", "apple", "BAD"],
        ["APPLE_KEY_ID", "apple", "BAD"],
        ["APPLE_PRIVATE_KEY", "apple", googleIdentityKey.privateKey.export({ type: "pkcs8", format: "pem" }).toString()],
      ] as const) {
        try {
          delete process.env[key];
          assert.equal(providerEnabled(provider), false);
          assert.throws(() => authorizationUrl({ ...requestArgs, provider }), { message: "Social sign-in is unavailable" });
          process.env[key] = malformed;
          assert.equal(providerEnabled(provider), false);
        } finally {
          process.env[key] = mockEnv[key];
        }
      }
    });

    await check("Google authorize requests only email identity with PKCE S256", () => {
      const url = new URL(authorizationUrl({ ...requestArgs, provider: "google" }));
      assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        client_id: mockEnv.GOOGLE_CLIENT_ID,
        redirect_uri: requestArgs.redirectUri,
        response_type: "code",
        state: requestArgs.state,
        nonce: requestArgs.nonce,
        scope: "openid email",
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
      });
    });

    await check("Apple authorize requests code and email with form_post", () => {
      const url = new URL(authorizationUrl({ ...requestArgs, provider: "apple" }));
      assert.equal(url.origin + url.pathname, "https://appleid.apple.com/auth/authorize");
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        client_id: mockEnv.APPLE_SERVICE_ID,
        redirect_uri: requestArgs.redirectUri,
        response_type: "code",
        state: requestArgs.state,
        nonce: requestArgs.nonce,
        scope: "email",
        response_mode: "form_post",
      });
    });

    await check("short PKCE verifier and missing state or nonce are rejected", async () => {
      assert.throws(() => authorizationUrl({ ...requestArgs, provider: "google", verifier: "short" }));
      assert.throws(() => authorizationUrl({ ...requestArgs, provider: "google", nonce: "" }));
      assert.throws(() => authorizationUrl({ ...requestArgs, provider: "apple", state: "" }));
      const before = requests.length;
      await assertRejected(exchangeIdentity({ ...requestArgs, provider: "google", code: "unused", verifier: "short" }));
      await assertRejected(exchangeIdentity({ ...requestArgs, provider: "apple", code: "unused", nonce: "" }));
      assert.equal(requests.length, before);
    });

    await check("Google exchanges a code and returns only verified subject and Gmail address", async () => {
      const code = "google-code";
      assert.deepEqual(await exchange("google", code, identityToken("google")), {
        subject: "google-subject",
        email: "player@gmail.com",
      });
      const request = requests.find(({ url }) => url === tokenUrls.google)?.init;
      assert.equal(request?.method, "POST");
      assert.ok(request.body instanceof URLSearchParams);
      assert.deepEqual(Object.fromEntries(request.body), {
        grant_type: "authorization_code",
        client_id: mockEnv.GOOGLE_CLIENT_ID,
        client_secret: mockEnv.GOOGLE_CLIENT_SECRET,
        redirect_uri: requestArgs.redirectUri,
        code,
        code_verifier: requestArgs.verifier,
      });
    });

    await check("Apple exchanges a code using an ES256 short-lived client secret", async () => {
      const code = "apple-code";
      assert.deepEqual(await exchange("apple", code, identityToken("apple")), {
        subject: "apple-subject",
        email: "player@privaterelay.appleid.com",
      });
      const request = requests.find(({ url }) => url === tokenUrls.apple)?.init;
      assert.equal(request?.method, "POST");
      assert.ok(request.body instanceof URLSearchParams);
      const { client_secret: secret, ...form } = Object.fromEntries(request.body);
      assert.deepEqual(form, {
        grant_type: "authorization_code",
        client_id: mockEnv.APPLE_SERVICE_ID,
        redirect_uri: requestArgs.redirectUri,
        code,
      });
      const verified = jwt.verify(secret, appleClientKey.publicKey, {
        algorithms: ["ES256"],
        audience: "https://appleid.apple.com",
        issuer: mockEnv.APPLE_TEAM_ID,
        subject: mockEnv.APPLE_SERVICE_ID,
        complete: true,
      });
      assert.equal(verified.header.kid, mockEnv.APPLE_KEY_ID);
      assert.ok(typeof verified.payload !== "string" && verified.payload.iat && verified.payload.exp);
      assert.equal(verified.payload.exp - verified.payload.iat, 300);
    });

    await check("Google accepts a signed Workspace email and alternate documented issuer", async () => {
      const token = identityToken("google", {
        iss: "accounts.google.com",
        azp: mockEnv.GOOGLE_CLIENT_ID,
        aud: [mockEnv.GOOGLE_CLIENT_ID],
        email: "Worker@workspace.example",
        email_verified: "true",
        hd: "workspace.example",
      });
      assert.deepEqual(await exchange("google", "workspace-code", token), {
        subject: "google-subject",
        email: "worker@workspace.example",
      });
    });

    for (const [label, provider, claims] of [
      ["Google external email", "google", { email: "player@external.example" }],
      ["Google empty hosted-domain claim", "google", { email: "player@external.example", hd: "" }],
      ["Google malformed hosted-domain claim", "google", { email: "player@external.example", hd: true }],
      ["Google unverified email", "google", { email_verified: false }],
      ["Apple explicitly unverified email", "apple", { email_verified: "false" }],
      ["Apple unknown verification state", "apple", { email_verified: "yes" }],
      ["Apple missing email", "apple", { email: undefined }],
      ["Apple malformed email", "apple", { email: "invalid" }],
    ] as const) {
      await check(label + " is withheld while subject remains usable", async () => {
        const code = "unavailable-email-" + label;
        const result = await exchange(provider, code, identityToken(provider, claims));
        assert.deepEqual(result, { subject: provider + "-subject", email: null });
      });
    }

    for (const [label, claims] of [
      ["wrong issuer", { iss: "https://untrusted.example" }],
      ["missing issuer", { iss: undefined }],
      ["wrong audience", { aud: "different-client" }],
      ["missing audience", { aud: undefined }],
      ["additional audience", { aud: [mockEnv.GOOGLE_CLIENT_ID, "extra-client"], azp: mockEnv.GOOGLE_CLIENT_ID }],
      ["wrong authorized party", { azp: "different-client" }],
      ["missing nonce", { nonce: undefined }],
      ["wrong nonce", { nonce: "wrong-state-nonce" }],
      ["missing subject", { sub: undefined }],
      ["empty subject", { sub: "" }],
      ["non-ASCII subject", { sub: "café" }],
      ["expired token", { exp: Math.floor(Date.now() / 1000) - 1 }],
      ["missing expiration", { exp: undefined }],
      ["future issue time", { iat: Math.floor(Date.now() / 1000) + 120 }],
      ["expiration precedes issue time", { iat: Math.floor(Date.now() / 1000) + 30, exp: Math.floor(Date.now() / 1000) + 25 }],
    ] as const) {
      await check("rejects " + label, () =>
        assertRejected(exchange("google", "invalid-" + label, identityToken("google", claims))));
    }

    await check("rejects a token missing issued-at", () =>
      assertRejected(exchange("google", "missing-iat", identityToken("google", {}, { omitIssuedAt: true }))));

    await check("rejects a token missing a key ID", () =>
      assertRejected(exchange("google", "missing-kid", identityToken("google", {}, { omitKeyId: true }))));

    await check("rejects wrong signing key even when its ID matches the other provider", () =>
      assertRejected(exchange("google", "wrong-signature", identityToken("google", {}, { key: appleIdentityKey.privateKey }))));

    await check("rejects HS256 and ES256 ID tokens", async () => {
      await assertRejected(exchange("google", "hs256-token", identityToken("google", {}, { algorithm: "HS256" })));
      await assertRejected(exchange("apple", "es256-token", identityToken("apple", {}, {
        algorithm: "ES256",
        key: appleClientKey.privateKey,
      })));
    });

    await check("Apple also rejects a mismatched nonce, audience and authorized party", async () => {
      for (const [code, claims] of [
        ["apple-wrong-nonce", { nonce: "wrong" }],
        ["apple-wrong-audience", { aud: mockEnv.GOOGLE_CLIENT_ID }],
        ["apple-wrong-azp", { azp: mockEnv.GOOGLE_CLIENT_ID }],
      ] as const) {
        await assertRejected(exchange("apple", code, identityToken("apple", claims)));
      }
    });

    await check("token response errors and network errors expose one generic failure", async () => {
      for (const code of ["invalid-grant", "network-failure", "missing-token", "invalid-json", "error-with-token"]) {
        if (code === "missing-token") tokenResponses.set(code, Response.json({ access_token: "private-token" }));
        if (code === "invalid-json") tokenResponses.set(code, new Response("invalid JSON"));
        if (code === "error-with-token") tokenResponses.set(code, Response.json({
          id_token: identityToken("google"), error: "invalid_grant",
        }));
        await assertRejected(exchangeIdentity({ ...requestArgs, provider: "google", code }));
      }
    });

    await check("fixed provider endpoints use timeouts and reject redirects", () => {
      for (const { url, init } of requests) {
        assert.ok([...Object.values(tokenUrls), ...Object.values(keyUrls)].some((fixedUrl) => fixedUrl === url));
        assert.ok(init?.signal instanceof AbortSignal);

        assert.equal(init.redirect, "error");
      }
    });

    await check("provider key cache is reused and isolated by provider", () => {
      assert.equal(requests.filter(({ url }) => url === keyUrls.google).length, 1);
      assert.equal(requests.filter(({ url }) => url === keyUrls.apple).length, 1);
    });

    await check("a rotated key is refreshed once for concurrent exchanges", async () => {
      keySet.google.push(rotatedGoogleJwk);
      const token = identityToken("google", {}, { key: rotatedGoogleKey.privateKey, keyId: rotatedKeyId });
      const [first, second] = await Promise.all([
        exchange("google", "rotated-first-code", token),
        exchange("google", "rotated-second-code", token),
      ]);
      assert.equal(first.subject, "google-subject");
      assert.deepEqual(second, first);
      assert.equal(requests.filter(({ url }) => url === keyUrls.google).length, 2);
    });

    await check("an unknown key fails closed without repeated refreshes", async () => {
      const token = identityToken("google", {}, { keyId: "unknown-key" });
      await assertRejected(exchange("google", "unknown-key-first-code", token));
      await assertRejected(exchange("google", "unknown-key-second-code", token));
      assert.equal(requests.filter(({ url }) => url === keyUrls.google).length, 2);
    });

    await check("an expired key cache fails closed during outage and reloads after recovery", async () => {
      const originalNow = Date.now;
      const afterCacheExpiry = originalNow() + 6 * 60_000;
      try {
        Date.now = () => afterCacheExpiry;
        failGoogleJwks = true;
        const token = identityToken("google", {}, { key: rotatedGoogleKey.privateKey, keyId: rotatedKeyId });
        await assertRejected(exchange("google", "expired-key-cache-code", token));
        assert.equal(requests.filter(({ url }) => url === keyUrls.google).length, 3);
        failGoogleJwks = false;
        assert.equal((await exchange("google", "recovered-key-cache-code", token)).subject, "google-subject");
        assert.equal(requests.filter(({ url }) => url === keyUrls.google).length, 4);
      } finally {
        Date.now = originalNow;
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  if (!subtestFailed) console.log("PASS " + suiteName);
});
