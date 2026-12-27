import { createHash, randomBytes } from "node:crypto";
import { Router, urlencoded, type Request, type Response } from "express";
import { getAppEnvironment } from "../config/environment";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { authorizationUrl, exchangeIdentity, providerEnabled, type SocialProvider } from "./socialProviders";
import { isValidEmailAddress, normalizeEmailAddress } from "./emailOtp";

const providers = ["google", "apple"] as const;
const targets = ["web", "mobile", "delete", "native"] as const;
type Target = typeof targets[number];
const random = () => randomBytes(32).toString("base64url");
const valid = (s: unknown): s is string => typeof s === "string" && /^[\w-]{43}$/.test(s);
const digest = (s: string) => createHash("sha256").update(s);
const base = "/api/auth/social";
const lifetime = 10 * 60_000;
type Pending = {
  provider: SocialProvider; target: Target; challenge: string; cookie: string;
  nonce: string; verifier: string; expires: number;
};
export type Identity = { provider: SocialProvider; subjectHash: string; email: string | null };
type Receipt = Identity & { challenge: string; expires: number };

// One staging process. A restart or a request on a different replica fails closed.
// No provider token, browser session or player data travels in either redirect.
const pending = new Map<string, Pending>();
const receipts = new Map<string, Receipt>();
function cleanup() {
  const now = Date.now();
  for (const [key, value] of pending) if (value.expires <= now) pending.delete(key);
  for (const [key, value] of receipts) if (value.expires <= now) receipts.delete(key);
}
function origins() {
  switch (getAppEnvironment()) {
    case "staging": return { api: "https://api-staging.derasarium.com", web: "https://staging.derasarium.com" };
    case "production": return { api: "https://api.derasarium.com", web: "https://derasarium.com" };
    case "test": case "development":
      if (process.env.NODE_ENV !== "production") return { api: "http://127.0.0.1:4000", web: "http://127.0.0.1:5173" };
  }
  return null;
}
const stateCookie = () => origins()?.api.startsWith("https:") ? "__Host-derasarium-social" : "derasarium-social";
function cookieOptions(provider: SocialProvider) {
  const secure = Boolean(origins()?.api.startsWith("https:"));
  return { path: "/", httpOnly: true, secure, sameSite: provider === "apple" && secure ? "none" as const : "lax" as const };
}
function callbackUri(provider: SocialProvider) {
  return origins()!.api + base + "/" + provider + "/callback";
}
function returnUri(target: Target, ticket: string) {
  if (target === "native") return "derasarium-staging://signin/return?ticket=" + ticket;
  const path = { web: "/login", mobile: "/mobile/online?tab=account", delete: "/delete-account" }[target];
  return origins()!.web + path + "#derasarium-social=" + ticket;
}

export function takeReceipt(ticket: unknown, verifier: unknown): Identity | null {
  if (!valid(ticket) || !valid(verifier)) return null;
  const receipt = receipts.get(ticket);
  if (!receipt || receipt.expires <= Date.now() || !providerEnabled(receipt.provider) ||
      digest(verifier).digest("base64url") !== receipt.challenge) return null;
  receipts.delete(ticket);
  return receipt;
}

export const socialRouter = Router();
socialRouter.use((_req, res, next) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  next();
});
socialRouter.get("/providers", (_req, res) => {
  res.json({ providers: origins() ? providers.filter(providerEnabled) : [] });
});
const limit = createRateLimiterMiddleware({ windowMs: 60_000, maxRequests: 24 });
socialRouter.get("/:provider/start", limit, (req, res) => {
  const provider = req.params.provider as SocialProvider;
  const target = req.query.target as Target;
  const { challenge } = req.query;
  if (!origins() || !providers.includes(provider) || !providerEnabled(provider)) {
    res.sendStatus(404); return;
  }
  if (!targets.includes(target) || !valid(challenge) ||
      (target === "native" && !["staging", "test"].includes(getAppEnvironment()))) {
    res.sendStatus(400); return;
  }
  cleanup();
  if (pending.size + receipts.size >= 4096) { res.sendStatus(429); return; }
  const state = random();
  const flow = { provider, target, challenge, nonce: random(), verifier: random(),
    cookie: random(), expires: Date.now() + lifetime };
  const url = authorizationUrl({ provider, redirectUri: callbackUri(provider), state, nonce: flow.nonce, verifier: flow.verifier });
  pending.set(state, flow);
  res.cookie(stateCookie(), flow.cookie, { ...cookieOptions(provider), maxAge: lifetime });
  res.redirect(303, url);
});

async function callback(provider: SocialProvider, req: Request, res: Response) {
  const { state, code, error } = (provider === "google" ? req.query : req.body) ?? {};
  const flow = valid(state) ? pending.get(state) : undefined;
  if (!flow || flow.provider !== provider || flow.expires <= Date.now() ||
      flow.cookie !== req.cookies?.[stateCookie()] || !providerEnabled(provider)) {
    res.status(400).send("This sign-in expired. Return to Derasarium and try again."); return;
  }
  pending.delete(state);
  res.clearCookie(stateCookie(), cookieOptions(provider));
  let ticket = "failed";
  if (error === "access_denied" || error === "user_cancelled_authorize") {
    ticket = "cancelled";
  } else if (!error && typeof code === "string" && code.length > 0 && code.length <= 4096) {
    try {
      const identity = await exchangeIdentity({ provider, code, redirectUri: callbackUri(provider),
        nonce: flow.nonce, verifier: flow.verifier });
      const email = normalizeEmailAddress(identity.email);
      ticket = random();
      receipts.set(ticket, {
        provider, subjectHash: digest(provider + ":" + identity.subject).digest("hex"),
        email: isValidEmailAddress(email) ? email : null, challenge: flow.challenge,
        expires: Date.now() + 90_000,
      });
    } catch { /* Never pass token responses or provider diagnostics to the browser or logs. */ }
  }
  res.redirect(303, returnUri(flow.target, ticket));
}

socialRouter.get("/google/callback", limit, (req, res) => callback("google", req, res));
socialRouter.post("/apple/callback", limit, urlencoded({ extended: false, limit: "16kb", parameterLimit: 10, inflate: false }),
  (req, res) => {
    if (req.header("origin") !== "https://appleid.apple.com" || !req.is("application/x-www-form-urlencoded")) {
      res.sendStatus(403); return;
    }
    return callback("apple", req, res);
  });
