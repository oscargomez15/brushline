// Minimal Whop REST client for quote deposits (docs.whop.com, API version pinned below).
// Env: WHOP_API_KEY (Account API key), WHOP_ACCOUNT_ID (biz_…), WHOP_ENVIRONMENT (sandbox | production).

const crypto = require("node:crypto");

const WHOP_API_VERSION = "2026-11-25";
const WHOP_BASES = {
  sandbox: "https://sandbox-api.whop.com/api/v1",
  production: "https://api.whop.com/api/v1",
};
const REQUEST_TIMEOUT_MS = 10000;

class WhopError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "WhopError";
    this.status = status;
  }
}

function clean(v) {
  return (v || "").toString().trim().replace(/^["']|["']$/g, "");
}

// { ok, missing: [env var names], apiKey, accountId, base, environment }
function whopConfig(env = process.env) {
  const apiKey = clean(env.WHOP_API_KEY);
  const accountId = clean(env.WHOP_ACCOUNT_ID);
  const environment = clean(env.WHOP_ENVIRONMENT).toLowerCase();
  const missing = [];
  if (!apiKey) missing.push("WHOP_API_KEY");
  if (!accountId.startsWith("biz_")) missing.push("WHOP_ACCOUNT_ID");
  if (!WHOP_BASES[environment]) missing.push("WHOP_ENVIRONMENT");
  return {
    ok: missing.length === 0,
    missing,
    apiKey,
    accountId,
    environment,
    base: WHOP_BASES[environment] || null,
  };
}

// Whop keeps an Idempotency-Key for 24 hours and answers a reused key with a different request with a 400
// (idempotency_key_mismatch); it also replays a failed request's 4xx for the same key (docs.whop.com/developer/api/idempotency).
// A short hash of the request is added to the caller's key, so a retry of the same request is still deduplicated but a
// changed request (new wording, methods, amount) is a new operation instead of being stuck behind the old key.
function idempotencyKeyFor(key, method, path, body) {
  const request = JSON.stringify([String(method).toUpperCase(), path, WHOP_API_VERSION, body === undefined ? null : body]);
  return `${key}:${crypto.createHash("sha256").update(request).digest("hex").slice(0, 16)}`;
}

async function whopRequest(cfg, method, path, { body, idempotencyKey, fetchImpl } = {}) {
  const doFetch = fetchImpl || fetch;
  const headers = {
    Authorization: `Bearer ${cfg.apiKey}`,
    "Api-Version-Date": WHOP_API_VERSION,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKeyFor(idempotencyKey, method, path, body);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await doFetch(`${cfg.base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    throw new WhopError(0, err?.name === "AbortError" ? "Whop did not respond in time" : "Could not reach Whop");
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const message =
      (data && (data.error?.message || data.message || (typeof data.error === "string" && data.error))) ||
      `Whop request failed (${res.status})`;
    throw new WhopError(res.status, String(message).slice(0, 300));
  }
  return data || {};
}

// A Whop money value (`{ amount: "10.00", … }` on current versions, a number on legacy webhook payloads) in cents.
function moneyCents(value) {
  if (value == null) return null;
  if (typeof value === "object") return moneyCents(value.amount);
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) : null;
  const m = /^\s*(-?)(\d+)(?:\.(\d{1,}))?\s*$/.exec(String(value));
  if (!m) return null;
  const frac = (m[3] || "").padEnd(2, "0");
  const cents = Number(m[2]) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2] || 0) >= 5 ? 1 : 0);
  return m[1] ? -cents : cents;
}

// Whop rejects an inline plan title over 30 characters ("Title is too long (maximum is 30 characters)", sandbox
// 2026-11-28; not in the API reference). Keeps the start of the title, which carries the document number.
const WHOP_TITLE_MAX = 30;
function whopTitle(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length <= WHOP_TITLE_MAX ? t : t.slice(0, WHOP_TITLE_MAX).trim();
}

const createCheckoutConfiguration = (cfg, body, idempotencyKey, fetchImpl) =>
  whopRequest(cfg, "POST", "/checkout_configurations", { body, idempotencyKey, fetchImpl });

const getPayment = (cfg, paymentId, fetchImpl) =>
  whopRequest(cfg, "GET", `/payments/${encodeURIComponent(paymentId)}`, { fetchImpl });

async function listVariantPayments(cfg, variantId, fetchImpl) {
  const q = new URLSearchParams({ account_id: cfg.accountId, variant_id: variantId, first: "20" });
  const data = await whopRequest(cfg, "GET", `/payments?${q}`, { fetchImpl });
  return Array.isArray(data.data) ? data.data : [];
}

module.exports = {
  WHOP_API_VERSION,
  WHOP_BASES,
  WhopError,
  whopConfig,
  whopRequest,
  idempotencyKeyFor,
  moneyCents,
  WHOP_TITLE_MAX,
  whopTitle,
  createCheckoutConfiguration,
  getPayment,
  listVariantPayments,
};
