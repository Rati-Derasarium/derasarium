import { createHash, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import jwt from "jsonwebtoken";

export type SocialProvider = "google" | "apple";

const PROVIDERS = {
  google: {
    authorization: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    jwks: "https://www.googleapis.com/oauth2/v3/certs",
    issuer: ["https://accounts.google.com", "accounts.google.com"] satisfies [string, ...string[]],
  },
  apple: {
    authorization: "https://appleid.apple.com/auth/authorize",
    token: "https://appleid.apple.com/auth/token",
    jwks: "https://appleid.apple.com/auth/keys",
    issuer: "https://appleid.apple.com",
  },
};

const REQUEST_TIMEOUT_MS = 5_000;
const KEY_CACHE_TTL_MS = 5 * 60_000;
const UNKNOWN_KEY_REFRESH_INTERVAL_MS = 10_000;
const IAT_CLOCK_SKEW_SECONDS = 60;
const MAX_ID_TOKEN_LENGTH = 24 * 1024;
const KEY_ID_PATTERN = /^[A-Za-z0-9._~-]{1,128}$/;

type ProviderConfig =
  | { provider: "google"; clientId: string; clientSecret: string }
  | { provider: "apple"; clientId: string; teamId: string; keyId: string; privateKey: KeyObject };

function providerConfig(provider: SocialProvider): ProviderConfig | null {
  if (provider === "google") {
    const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
    if (!clientId || !/^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
        !clientSecret || !/^[A-Za-z0-9_-]+$/.test(clientSecret)) return null;
    return { provider, clientId, clientSecret };
  }

  const {
    APPLE_SERVICE_ID: clientId, APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId, APPLE_PRIVATE_KEY: pem,
  } = process.env;
  if (!clientId || !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(clientId) ||
      !teamId || !/^[A-Z0-9]{10}$/.test(teamId) ||
      !keyId || !/^[A-Z0-9]{10}$/.test(keyId) || !pem) return null;

  try {
    const privateKey = createPrivateKey(pem.replace(/\\n/g, "\n").replace(/\\r/g, "\r"));
    if (privateKey.asymmetricKeyType !== "ec" ||
        privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    return { provider, clientId, teamId, keyId, privateKey };
  } catch {
    return null;
  }
}

export function providerEnabled(provider: SocialProvider): boolean {
  return providerConfig(provider) !== null;
}

function requireConfig(provider: SocialProvider): ProviderConfig {
  const config = providerConfig(provider);
  if (!config) throw new Error("Social sign-in is unavailable");
  return config;
}

function pkceVerifier(verifier: string): string {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new Error("Invalid PKCE verifier");
  return verifier;
}

export function authorizationUrl(args: {
  provider: SocialProvider;
  redirectUri: string;
  state: string;
  nonce: string;
  verifier: string;
}): string {
  const { provider, redirectUri, state, nonce, verifier } = args;
  const { clientId } = requireConfig(provider);
  if (!redirectUri || !state || !nonce) throw new Error("Invalid social sign-in request");

  const url = new URL(PROVIDERS[provider].authorization);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    nonce,
    scope: provider === "google" ? "openid email" : "email",
  }).toString();

  if (provider === "google") {
    url.searchParams.set("code_challenge", createHash("sha256").update(pkceVerifier(verifier)).digest("base64url"));
    url.searchParams.set("code_challenge_method", "S256");
  } else {
    url.searchParams.set("response_mode", "form_post");
  }

  return url.toString();
}

function appleClientSecret(config: Extract<ProviderConfig, { provider: "apple" }>): string {
  return jwt.sign({}, config.privateKey, {
    algorithm: "ES256",
    keyid: config.keyId,
    issuer: config.teamId,
    subject: config.clientId,
    audience: PROVIDERS.apple.issuer,
    expiresIn: "5m",
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function fetchJson(url: string, body?: URLSearchParams): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    ...(body ? { method: "POST", body } : {}),
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Provider request failed");
  const result: unknown = await response.json();
  if (!isRecord(result)) throw new Error("Invalid provider response");
  return result;
}

type CachedKeys = { keys: Map<string, KeyObject>; expiresAt: number };
const keyCache = new Map<SocialProvider, CachedKeys>();
const pendingKeyRefresh = new Map<SocialProvider, Promise<CachedKeys>>();
const lastUnknownKeyRefresh = new Map<SocialProvider, number>();

async function fetchProviderKeys(provider: SocialProvider): Promise<CachedKeys> {
  const { keys: entries } = await fetchJson(PROVIDERS[provider].jwks);
  if (!Array.isArray(entries) || entries.length > 64) throw new Error("Invalid provider keys");

  const keys = new Map<string, KeyObject>();
  for (const entry of entries) {
    if (!isRecord(entry) || entry.kty !== "RSA" ||
        (entry.alg !== undefined && entry.alg !== "RS256") ||
        (entry.use !== undefined && entry.use !== "sig") ||
        (entry.key_ops !== undefined && (!Array.isArray(entry.key_ops) || !entry.key_ops.includes("verify"))) ||
        typeof entry.kid !== "string" || !KEY_ID_PATTERN.test(entry.kid) ||
        typeof entry.n !== "string" || typeof entry.e !== "string") continue;

    let key: KeyObject;
    try {
      key = createPublicKey({ format: "jwk", key: { kty: "RSA", n: entry.n, e: entry.e } });
    } catch {
      continue;
    }
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) continue;
    if (keys.has(entry.kid)) throw new Error("Duplicate provider key");
    keys.set(entry.kid, key);
  }

  if (keys.size === 0) throw new Error("Missing provider keys");
  const cached = { keys, expiresAt: Date.now() + KEY_CACHE_TTL_MS };
  keyCache.set(provider, cached);
  return cached;
}

function refreshProviderKeys(provider: SocialProvider): Promise<CachedKeys> {
  const pending = pendingKeyRefresh.get(provider);
  if (pending) return pending;

  const refresh = fetchProviderKeys(provider).finally(() => pendingKeyRefresh.delete(provider));
  pendingKeyRefresh.set(provider, refresh);
  return refresh;
}

async function providerKey(provider: SocialProvider, keyId: string): Promise<KeyObject | undefined> {
  const cached = keyCache.get(provider);
  const now = Date.now();
  if (!cached || cached.expiresAt <= now) return (await refreshProviderKeys(provider)).keys.get(keyId);

  const key = cached.keys.get(keyId);
  if (key) return key;

  const pending = pendingKeyRefresh.get(provider);
  if (pending) return (await pending).keys.get(keyId);
  const lastRefresh = lastUnknownKeyRefresh.get(provider);
  if (lastRefresh !== undefined && now - lastRefresh < UNKNOWN_KEY_REFRESH_INTERVAL_MS) return undefined;

  lastUnknownKeyRefresh.set(provider, now);
  return (await refreshProviderKeys(provider)).keys.get(keyId);
}

async function verifyIdentityToken(provider: SocialProvider, token: string, clientId: string, nonce: string) {
  const header = jwt.decode(token, { complete: true })?.header;
  if (header?.alg !== "RS256" || header.crit !== undefined ||
      typeof header.kid !== "string" || !KEY_ID_PATTERN.test(header.kid)) {
    throw new Error("Invalid identity token header");
  }
  const key = await providerKey(provider, header.kid);
  if (!key) throw new Error("Unknown identity token key");

  const now = Math.floor(Date.now() / 1000);
  const claims = jwt.verify(token, key, {
    algorithms: ["RS256"],
    issuer: PROVIDERS[provider].issuer,
    audience: clientId,
    clockTimestamp: now,
  });
  if (typeof claims === "string") throw new Error("Invalid identity token claims");

  const { aud, azp, sub, iat, exp } = claims;
  const validAudience = aud === clientId || (Array.isArray(aud) && aud.length === 1 && aud[0] === clientId);
  if (!validAudience || (azp !== undefined && azp !== clientId) || claims.nonce !== nonce ||
      typeof sub !== "string" || !/^[\x21-\x7E]{1,255}$/.test(sub) ||
      typeof iat !== "number" || !Number.isSafeInteger(iat) || iat <= 0 || iat > now + IAT_CLOCK_SKEW_SECONDS ||
      typeof exp !== "number" || !Number.isSafeInteger(exp) || exp <= iat) {
    throw new Error("Invalid identity token claims");
  }

  return { subject: sub, email: authoritativeEmail(provider, claims) };
}

function authoritativeEmail(provider: SocialProvider, claims: jwt.JwtPayload): string | null {
  if (claims.email_verified !== true && claims.email_verified !== "true") return null;
  if (typeof claims.email !== "string") return null;

  const email = claims.email.trim().toLowerCase();
  if (email.length > 255 || !/^[^\s@\x00-\x1F\x7F]+@[^\s@\x00-\x1F\x7F]+\.[^\s@\x00-\x1F\x7F]+$/.test(email)) return null;
  if (provider === "google" && !email.endsWith("@gmail.com") &&
      !(typeof claims.hd === "string" && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(claims.hd))) return null;
  return email;
}

type ExchangeRequest = {
  provider: SocialProvider;
  redirectUri: string;
  code: string;
  nonce: string;
  verifier: string;
};

async function exchangeCode(args: ExchangeRequest) {
  const { provider, redirectUri, code, nonce, verifier } = args;
  const config = requireConfig(provider);

  try {
    if (!redirectUri || !code || !nonce) throw new Error("Invalid social sign-in request");
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      client_secret: config.provider === "apple" ? appleClientSecret(config) : config.clientSecret,
      redirect_uri: redirectUri,
      code,
    });
    if (config.provider === "google") body.set("code_verifier", pkceVerifier(verifier));

    const result = await fetchJson(PROVIDERS[provider].token, body);
    if ("error" in result || typeof result.id_token !== "string" || result.id_token.length > MAX_ID_TOKEN_LENGTH) {
      throw new Error("Missing provider identity token");
    }
    const identity = await verifyIdentityToken(provider, result.id_token, config.clientId, nonce);
    return { identity, result, config };
  } catch {
    throw new Error("Social sign-in could not be verified");
  }
}

export async function exchangeIdentity(args: ExchangeRequest) {
  return (await exchangeCode(args)).identity;
}

// This is never part of sign-in. Only the offline deletion rehearsal calls it,
// with a simulated provider. No provider grant leaves this module.
export async function revokeAppleGrant(
  grant: Pick<ExchangeRequest, "code" | "nonce" | "redirectUri">,
  expectedSubjectHash: string,
): Promise<boolean> {
  try {
    const { identity, result, config } = await exchangeCode({ ...grant, provider: "apple", verifier: "" });
    if (config.provider !== "apple" ||
        createHash("sha256").update("apple:" + identity.subject).digest("hex") !== expectedSubjectHash) return false;
    const hint = typeof result.refresh_token === "string" && result.refresh_token.trim()
      ? "refresh_token" : "access_token";
    const token = result[hint];
    if (typeof token !== "string" || !token.trim()) return false;
    const response = await fetch("https://appleid.apple.com/auth/revoke", {
      method: "POST",
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: appleClientSecret(config),
        token,
        token_type_hint: hint,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: "error",
    });
    return response.status === 200 && (await response.text()).trim() === "";
  } catch {
    return false;
  }
}
