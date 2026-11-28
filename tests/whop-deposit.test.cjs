const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const crypto = require("node:crypto");

const FN = path.join(__dirname, "../netlify/functions");
const SECRET = "ws_test_secret_0123456789abcdef";
const ENV = {
  NETLIFY_SITE_ID: "site",
  NETLIFY_AUTH_TOKEN: "token",
  PUBLIC_SITE_URL: "https://brushline.example",
  WHOP_API_KEY: "apik_test",
  WHOP_ACCOUNT_ID: "biz_test123",
  WHOP_ENVIRONMENT: "sandbox",
  WHOP_WEBHOOK_SECRET: SECRET,
};

// Loads a function with mocked Blobs and a mocked Whop API (fetch). Local `./_…` helpers run for real.
function fixture(filename, { quote, env = ENV, whop = {} } = {}) {
  const stores = new Map();
  const calls = [];
  const logs = [];
  function getStore(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const rows = stores.get(name);
    return {
      get: async (id) => (rows.has(id) ? JSON.parse(JSON.stringify(rows.get(id))) : null),
      setJSON: async (id, value) => rows.set(id, JSON.parse(JSON.stringify(value))),
    };
  }
  const baseQuote = {
    id: "q1",
    quoteNumber: "EST-100",
    status: "approved",
    grandTotal: 1000,
    viewToken: "secret",
    email: "customer@example.com",
    clientName: "Jane Customer",
    ...quote,
  };
  stores.set("quotes", new Map([["q1", baseQuote]]));
  stores.set("quotes_index", new Map([["q1", { id: "q1", depositPaid: false }]]));

  async function fetchMock(url, init = {}) {
    const u = new URL(url);
    const call = { method: init.method, path: u.pathname.replace("/api/v1", ""), search: u.searchParams, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const handler = whop[`${call.method} ${call.path}`] || whop[`${call.method} ${call.path.replace(/\/[^/]+$/, "/:id")}`];
    const out = handler ? await handler(call) : { status: 404, body: { error: { message: "Not found" } } };
    const status = out.status || 200;
    return { ok: status < 300, status, text: async () => JSON.stringify(out.body ?? out) };
  }

  const consoleMock = { log: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  const context = { Buffer, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, fetch: fetchMock, console: consoleMock, process: { env } };
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} };
    cache.set(file, mod);
    const dir = path.dirname(file);
    const req = (id) => {
      if (id === "@netlify/blobs") return { getStore };
      if (id === "./_quote-number") return { getQuoteNumber: (q) => q.quoteNumber };
      if (id.startsWith(".")) return load(require.resolve(path.join(dir, id)));
      return require(id);
    };
    vm.runInNewContext(fs.readFileSync(file, "utf8"), { ...context, module: mod, exports: mod.exports, require: req });
    return mod.exports;
  }
  const handler = load(path.join(FN, filename)).handler;
  const quoteNow = () => stores.get("quotes").get("q1");
  return { handler, stores, calls, logs, quoteNow };
}

const post = (body) => ({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) });
const parse = (res) => JSON.parse(res.body);

function payment(over = {}) {
  return {
    id: "pay_abc",
    status: "paid",
    substatus: "succeeded",
    paid_at: "2026-11-28T12:00:00Z",
    payment_method_type: "card",
    checkout_configuration_id: "ch_card",
    amount_charged: { amount: "410.77", currency: "usd", decimals: 2, display_decimals: 2 },
    total: { amount: "410.77", currency: "usd", decimals: 2, display_decimals: 2 },
    metadata: { quoteId: "q1", type: "quote_deposit", method: "card", deposit: "400.00", fee: "10.77" },
    created_at: "2026-11-28T11:59:00Z",
    ...over,
  };
}

function signed(event, { secret = SECRET, id = `msg_${crypto.randomUUID()}`, ts = Math.floor(Date.now() / 1000), base64 = false } = {}) {
  const body = JSON.stringify(event);
  const sig = crypto.createHmac("sha256", Buffer.from(secret, "utf8")).update(`${id}.${ts}.${body}`).digest("base64");
  return {
    httpMethod: "POST",
    headers: { "Webhook-Id": id, "Webhook-Timestamp": String(ts), "Webhook-Signature": `v1,${sig}`, "Content-Type": "application/json" },
    body: base64 ? Buffer.from(body).toString("base64") : body,
    isBase64Encoded: base64,
  };
}
const whEvent = (type, data) => ({ id: "evt", type, api_version: "v1", api_version_date: "2026-11-25", timestamp: new Date().toISOString(), account_id: "biz_test123", data });

// ---------- fee math ----------
const { depositCharge } = require("../src/utils/depositFees");

test("card fee is 2.6% + $0.37 and ACH fee is 1.5% capped at $5, in whole cents", () => {
  const cases = [
    [1, 0.4, 1.4, 0.02, 1.02],
    [10, 0.63, 10.63, 0.15, 10.15],
    [333.33, 9.04, 342.37, 5, 338.33],
    [400, 10.77, 410.77, 5, 405],
    [2500, 65.37, 2565.37, 5, 2505],
    [12345.67, 321.36, 12667.03, 5, 12350.67],
    [100, 2.97, 102.97, 1.5, 101.5],
    [333.34, 9.04, 342.38, 5, 338.34],
  ];
  for (const [dep, cardFee, cardTotal, achFee, achTotal] of cases) {
    const card = depositCharge(dep, "card");
    const ach = depositCharge(dep, "ach");
    assert.equal(card.fee, cardFee, `card fee ${dep}`);
    assert.equal(card.total, cardTotal, `card total ${dep}`);
    assert.equal(ach.fee, achFee, `ach fee ${dep}`);
    assert.equal(ach.total, achTotal, `ach total ${dep}`);
    assert.equal(card.totalCents, card.depositCents + card.feeCents);
  }
  assert.equal(depositCharge(0, "card").fee, 0);
});

// ---------- create-deposit-checkout ----------
const checkoutOk = (call) => ({ body: { id: `ch_${call.body.metadata.method}`, purchase_url: `https://sandbox.whop.com/checkout/ch_${call.body.metadata.method}/`, variant: { id: `plan_${call.body.metadata.method}` } } });

test("card checkout: amount + fee, card-only methods, metadata, redirect, pinned version, idempotency key", async () => {
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": checkoutOk } });
  const res = await f.handler(post({ id: "q1", t: "secret" }));
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).url, "https://sandbox.whop.com/checkout/ch_card/");
  assert.equal(f.calls.length, 1);
  const { body, headers } = f.calls[0];
  assert.equal(headers.Authorization, "Bearer apik_test");
  assert.equal(headers["Api-Version-Date"], "2026-11-25");
  assert.match(headers["Idempotency-Key"], /^quote-deposit:q1:card:41077:40000$/);
  assert.equal(body.account_id, "biz_test123");
  assert.deepEqual(body.variant, { billing_type: "one_time", initial_price: 410.77, currency: "usd", title: "Deposit – Quote EST-100", description: "Deposit $400.00 + Card processing fee $10.77", visibility: "hidden" });
  assert.deepEqual(body.metadata, { quoteId: "q1", type: "quote_deposit", method: "card", deposit: "400.00", fee: "10.77" });
  assert.equal(body.redirect_url, "https://brushline.example/quote/q1?deposit=return&t=secret");
  assert.deepEqual(body.payment_method_configuration, { enabled: ["card", "apple_pay", "google_pay"], disabled: [], include_platform_defaults: false });
  const q = f.quoteNow();
  assert.equal(q.depositRequired, 400);
  assert.equal(q.depositCheckoutConfigId, "ch_card");
  assert.deepEqual(q.depositCheckouts.card, { ...q.depositCheckouts.card, id: "ch_card", variantId: "plan_card", totalCents: 41077, depositCents: 40000, feeCents: 1077 });
  assert.equal(q.depositPaid, undefined);
});

test("ACH checkout: 1.5% capped at $5, ACH-only methods", async () => {
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": checkoutOk } });
  const res = await f.handler(post({ id: "q1", t: "secret", method: "ach" }));
  assert.equal(res.statusCode, 200);
  const { body } = f.calls[0];
  assert.equal(body.variant.initial_price, 405);
  assert.equal(body.variant.description, "Deposit $400.00 + Bank transfer fee $5.00");
  assert.deepEqual(body.metadata, { quoteId: "q1", type: "quote_deposit", method: "ach", deposit: "400.00", fee: "5.00" });
  assert.deepEqual(body.payment_method_configuration, { enabled: ["us_bank_account"], disabled: [], include_platform_defaults: false });
  const small = fixture("create-deposit-checkout.js", { quote: { grandTotal: 25 }, whop: { "POST /checkout_configurations": checkoutOk } });
  await small.handler(post({ id: "q1", method: "ach" }));
  assert.equal(small.calls[0].body.variant.initial_price, 10.15);
});

test("reopening checkout with the same method and amount reuses it; a new amount or method creates a new one", async () => {
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": checkoutOk } });
  const a = parse(await f.handler(post({ id: "q1", t: "secret" })));
  const b = parse(await f.handler(post({ id: "q1", t: "secret" })));
  assert.equal(b.url, a.url);
  assert.equal(b.reused, true);
  assert.equal(f.calls.length, 1);
  await f.handler(post({ id: "q1", t: "secret", method: "ach" }));
  assert.equal(f.calls.length, 2);
  assert.deepEqual(Object.keys(f.quoteNow().depositCheckouts).sort(), ["ach", "card"]);
  f.stores.get("quotes").set("q1", { ...f.quoteNow(), grandTotal: 2000 });
  await f.handler(post({ id: "q1", t: "secret" }));
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].body.variant.initial_price, 821.17);
});

test("checkout refused for unapproved, paid, processing, unknown quotes and bad input", async () => {
  const make = (quote) => fixture("create-deposit-checkout.js", { quote, whop: { "POST /checkout_configurations": checkoutOk } });
  assert.equal((await make({ status: "awaiting_approval" }).handler(post({ id: "q1" }))).statusCode, 400);
  assert.equal((await make({ depositPaid: true }).handler(post({ id: "q1" }))).statusCode, 400);
  assert.equal((await make({ depositStatus: "paid" }).handler(post({ id: "q1" }))).statusCode, 400);
  assert.equal((await make({ depositStatus: "processing" }).handler(post({ id: "q1" }))).statusCode, 409);
  assert.equal((await make().handler(post({ id: "nope" }))).statusCode, 404);
  assert.equal((await make().handler(post({ id: "q1", method: "klarna" }))).statusCode, 400);
  assert.equal((await make().handler({ httpMethod: "POST", body: "{bad" })).statusCode, 400);
  assert.equal((await make().handler({ httpMethod: "GET" })).statusCode, 405);
  const f = make({ status: "awaiting_approval" });
  await f.handler(post({ id: "q1" }));
  assert.equal(f.calls.length, 0);
});

test("missing env gives a clear error naming the variables, never the key; Whop errors are reported safely", async () => {
  for (const drop of ["WHOP_API_KEY", "WHOP_ACCOUNT_ID", "WHOP_ENVIRONMENT", "PUBLIC_SITE_URL"]) {
    const env = { ...ENV, [drop]: "" };
    const res = await fixture("create-deposit-checkout.js", { env }).handler(post({ id: "q1" }));
    assert.equal(res.statusCode, 500);
    assert.match(parse(res).message, new RegExp(drop));
  }
  const bad = await fixture("create-deposit-checkout.js", { env: { ...ENV, WHOP_ENVIRONMENT: "prod" } }).handler(post({ id: "q1" }));
  assert.match(parse(bad).message, /WHOP_ENVIRONMENT/);
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": () => ({ status: 401, body: { error: { message: "Invalid API key" } } }) } });
  const res = await f.handler(post({ id: "q1" }));
  assert.equal(res.statusCode, 502);
  assert.doesNotMatch(res.body, /apik_test/);
  assert.doesNotMatch(JSON.stringify(f.logs), /apik_test|customer@example\.com|Jane/);
  assert.equal(f.quoteNow().depositCheckouts, undefined);
});

// ---------- confirm-deposit-payment ----------
test("confirm with a payment id: paid marks the deposit (amount without fee, fee, charge, method, ids)", async () => {
  const f = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  const res = await f.handler(post({ id: "q1", paymentId: "pay_abc" }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(parse(res), { ok: true, found: true, paymentStatus: "paid", depositPaid: true, depositStatus: "paid", depositMethod: "card" });
  const q = f.quoteNow();
  assert.equal(q.depositPaid, true);
  assert.equal(q.depositStatus, "paid");
  assert.equal(q.depositAmount, 400);
  assert.equal(q.depositProcessingFee, 10.77);
  assert.equal(q.depositStripeChargeTotal, 410.77);
  assert.equal(q.depositWhopPaymentId, "pay_abc");
  assert.equal(q.depositCheckoutConfigId, "ch_card");
  assert.equal(q.depositPaidAt, "2026-11-28T12:00:00Z");
  assert.equal(f.stores.get("quotes_index").get("q1").depositPaid, true);
  assert.equal(f.calls[0].path, "/payments/pay_abc");
});

test("confirm: pending → processing, failed → unchanged-payable, another quote's payment refused", async () => {
  const pend = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ status: "pending", substatus: "pending", paid_at: null, payment_method_type: "us_bank_account", metadata: { ...payment().metadata, method: "ach", fee: "5.00" } }) }) } });
  const p = parse(await pend.handler(post({ id: "q1", paymentId: "pay_abc" })));
  assert.equal(p.depositStatus, "processing");
  assert.equal(p.depositPaid, false);
  assert.equal(pend.quoteNow().depositMethod, "ach");
  assert.equal(pend.quoteNow().depositPendingPaymentId, "pay_abc");

  const fail = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ status: "open", substatus: "failed", paid_at: null }) }) } });
  const r = parse(await fail.handler(post({ id: "q1", paymentId: "pay_abc" })));
  assert.equal(r.depositPaid, false);
  assert.equal(r.depositStatus, "failed");

  const other = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ metadata: { quoteId: "q2", type: "quote_deposit" } }) }) } });
  assert.equal((await other.handler(post({ id: "q1", paymentId: "pay_abc" }))).statusCode, 400);
  assert.equal(other.quoteNow().depositPaid, undefined);

  const notDeposit = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ metadata: { quoteId: "q1" } }) }) } });
  assert.equal((await notDeposit.handler(post({ id: "q1", paymentId: "pay_abc" }))).statusCode, 400);

  assert.equal((await fixture("confirm-deposit-payment.js").handler(post({ id: "q1", paymentId: "../x" }))).statusCode, 400);
  assert.equal((await fixture("confirm-deposit-payment.js").handler(post({ id: "q1", paymentId: "pay_missing" }))).statusCode, 404);
});

test("confirm without a payment id finds the quote's payment through its checkout variant", async () => {
  const checkouts = { card: { id: "ch_card", variantId: "plan_card", url: "u", totalCents: 41077, depositCents: 40000 } };
  const f = fixture("confirm-deposit-payment.js", {
    quote: { depositCheckouts: checkouts },
    whop: {
      "GET /payments": (call) => {
        assert.equal(call.search.get("variant_id"), "plan_card");
        assert.equal(call.search.get("account_id"), "biz_test123");
        return { body: { data: [payment({ id: "pay_other", metadata: { quoteId: "q9", type: "quote_deposit" } }), payment({ id: "pay_old", status: "open", substatus: "failed", created_at: "2026-11-28T11:00:00Z" }), payment()] } };
      },
    },
  });
  const r = parse(await f.handler(post({ id: "q1" })));
  assert.equal(r.depositPaid, true);
  assert.equal(f.quoteNow().depositWhopPaymentId, "pay_abc");

  const none = fixture("confirm-deposit-payment.js", { quote: { depositCheckouts: checkouts }, whop: { "GET /payments": () => ({ body: { data: [] } }) } });
  const n = parse(await none.handler(post({ id: "q1" })));
  assert.deepEqual([n.ok, n.found, n.depositPaid], [false, false, false]);
});

test("confirm env and Whop outages fail cleanly", async () => {
  const res = await fixture("confirm-deposit-payment.js", { env: { ...ENV, WHOP_API_KEY: "" } }).handler(post({ id: "q1" }));
  assert.equal(res.statusCode, 500);
  const down = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ status: 503, body: {} }) } });
  const r = await down.handler(post({ id: "q1", paymentId: "pay_abc" }));
  assert.equal(r.statusCode, 502);
  assert.equal(down.quoteNow().depositPaid, undefined);
});

// ---------- whop-webhook ----------
test("webhook rejects bad, missing and stale signatures without writing", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  const ev = whEvent("payment.succeeded", payment());
  assert.equal((await f.handler(signed(ev, { secret: "ws_wrong" }))).statusCode, 401);
  assert.equal((await f.handler({ ...signed(ev), headers: {} })).statusCode, 401);
  assert.equal((await f.handler(signed(ev, { ts: Math.floor(Date.now() / 1000) - 3600 }))).statusCode, 401);
  const tampered = signed(ev);
  tampered.body = tampered.body.replace("410.77", "1.00");
  assert.equal((await f.handler(tampered)).statusCode, 401);
  assert.equal(f.quoteNow().depositPaid, undefined);
  assert.equal(f.calls.length, 0);
  const noSecret = fixture("whop-webhook.js", { env: { ...ENV, WHOP_WEBHOOK_SECRET: "" } });
  assert.equal((await noSecret.handler(signed(ev))).statusCode, 500);
});

test("webhook payment.succeeded marks paid (base64 body too); a duplicate delivery is ignored", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  const req = signed(whEvent("payment.succeeded", payment()), { id: "msg_1", base64: true });
  const res = await f.handler(req);
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).result, "updated");
  assert.equal(f.quoteNow().depositPaid, true);
  assert.equal(f.quoteNow().depositAmount, 400);
  const before = JSON.stringify(f.quoteNow());
  const again = await f.handler(req);
  assert.equal(parse(again).duplicate, true);
  assert.equal(JSON.stringify(f.quoteNow()), before);
  assert.equal(f.calls.length, 1);
});

test("webhook ignores unrelated events, non-deposit payments and unknown quotes", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  assert.equal(parse(await f.handler(signed(whEvent("membership.activated", { id: "mem_1" })))).ignored, true);
  assert.equal(parse(await f.handler(signed(whEvent("payment.succeeded", payment({ metadata: {} }))))).ignored, true);
  assert.equal(parse(await f.handler(signed(whEvent("payment.succeeded", payment({ metadata: { type: "other", quoteId: "q1" } }))))).ignored, true);
  const unknown = await f.handler(signed(whEvent("payment.succeeded", payment({ metadata: { ...payment().metadata, quoteId: "q404" } }))));
  assert.equal(unknown.statusCode, 200);
  assert.equal(parse(unknown).result, "unknown_quote");
  assert.equal(f.quoteNow().depositPaid, undefined);
});

test("webhook pending → processing → succeeded; late pending/failed never downgrade a paid deposit", async () => {
  let current = payment({ status: "pending", substatus: "pending", paid_at: null, payment_method_type: "us_bank_account", metadata: { ...payment().metadata, method: "ach", fee: "5.00" }, amount_charged: { amount: "405.00" } });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: current }) } });
  await f.handler(signed(whEvent("payment.pending", current)));
  assert.equal(f.quoteNow().depositStatus, "processing");
  current = { ...current, status: "paid", substatus: "succeeded", paid_at: "2026-12-02T12:00:00Z" };
  await f.handler(signed(whEvent("payment.succeeded", current)));
  const paid = f.quoteNow();
  assert.equal(paid.depositStatus, "paid");
  assert.equal(paid.depositMethod, "ach");
  assert.equal(paid.depositProcessingFee, 5);
  assert.equal(paid.depositStripeChargeTotal, 405);
  // Out of order: a stale pending/failed (and Whop's re-read unreachable, so the event data is used).
  const stale = fixture("whop-webhook.js", { quote: paid, whop: { "GET /payments/:id": () => ({ status: 500, body: {} }) } });
  await stale.handler(signed(whEvent("payment.pending", { ...current, status: "pending", substatus: "pending" })));
  await stale.handler(signed(whEvent("payment.failed", { ...current, status: "open", substatus: "failed" })));
  assert.equal(stale.quoteNow().depositStatus, "paid");
  assert.equal(stale.quoteNow().depositPaid, true);
});

test("webhook payment.failed clears only the payment we were waiting on", async () => {
  const waiting = { depositStatus: "processing", depositPendingPaymentId: "pay_ach" };
  const failedAch = payment({ id: "pay_ach", status: "open", substatus: "failed", paid_at: null });
  const f = fixture("whop-webhook.js", { quote: waiting, whop: { "GET /payments/:id": (c) => ({ body: c.path.endsWith("pay_ach") ? failedAch : payment({ id: "pay_old", status: "open", substatus: "failed", paid_at: null }) }) } });
  await f.handler(signed(whEvent("payment.failed", { ...failedAch, id: "pay_old" })));
  assert.equal(f.quoteNow().depositStatus, "processing");
  await f.handler(signed(whEvent("payment.failed", failedAch)));
  assert.equal(f.quoteNow().depositStatus, "failed");
  assert.equal(f.quoteNow().depositPendingPaymentId, null);
  assert.notEqual(f.quoteNow().depositPaid, true);
});

test("a second paid payment on a paid quote is flagged for refund, never double counted", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": (c) => ({ body: payment({ id: c.path.split("/").pop() }) }) } });
  await f.handler(signed(whEvent("payment.succeeded", payment({ id: "pay_1" }))));
  await f.handler(signed(whEvent("payment.succeeded", payment({ id: "pay_2" }))));
  await f.handler(signed(whEvent("payment.succeeded", payment({ id: "pay_2" }))));
  const q = f.quoteNow();
  assert.equal(q.depositWhopPaymentId, "pay_1");
  assert.equal(q.depositAmount, 400);
  assert.equal(q.depositExtraPayments.length, 1);
  assert.equal(q.depositExtraPayments[0].paymentId, "pay_2");
  assert.equal(q.depositExtraPayments[0].amount, 410.77);
  assert.ok(f.logs.some((l) => /refund/.test(String(l[0]))));
});

test("webhook reads legacy numeric amounts", async () => {
  const legacy = payment({ amount_charged: undefined, total: 410.77 });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ status: 500, body: {} }) } });
  await f.handler(signed(whEvent("payment.succeeded", legacy)));
  assert.equal(f.quoteNow().depositStripeChargeTotal, 410.77);
});

// ---------- invoice from quote ----------
function invoiceFixture(quote) {
  const f = fixture("create-invoice-from-quote.js", { quote: { createdAt: "2026-11-01T00:00:00Z", lineItems: [], customer: { email: "customer@example.com" }, ...quote } });
  return f;
}
const auth = { clientContext: { user: { sub: "admin", email: "admin@example.com" } } };

test("invoice from a Whop-paid quote carries the deposit without the fee as a payment", async () => {
  const f = invoiceFixture({ grandTotal: 1000, depositRequired: 400, depositPaid: true, depositStatus: "paid", depositAmount: 400, depositProcessingFee: 10.77, depositStripeChargeTotal: 410.77, depositMethod: "card", depositWhopPaymentId: "pay_abc", depositPaidAt: "2026-11-28T12:00:00Z" });
  const res = await f.handler(post({ quoteId: "q1" }), auth);
  assert.equal(res.statusCode, 200);
  const inv = f.stores.get("invoices").get(parse(res).id);
  assert.equal(inv.depositPaid, 400);
  assert.equal(inv.balanceDue, 600);
  assert.equal(inv.paymentStatus, "partial");
  assert.equal(inv.payments.length, 1);
  assert.deepEqual({ ...inv.payments[0], recordedAt: null }, { id: "whop_pay_abc", amount: 400, method: "whop", note: "Deposit", paidAt: "2026-11-28T12:00:00Z", recordedAt: null, recordedBy: { id: "deposit", email: null } });

  const ach = invoiceFixture({ grandTotal: 1000, depositRequired: 400, depositPaid: true, depositStatus: "paid", depositMethod: "ach", depositWhopPaymentId: "pay_ach" });
  const inv2Id = parse(await ach.handler(post({ quoteId: "q1" }), auth)).id;
  const inv2 = ach.stores.get("invoices").get(inv2Id);
  assert.equal(inv2.payments[0].method, "whop_ach");
});

test("invoice from an unpaid or processing quote has no deposit; an old Stripe-paid quote shows the deposit, not $1", async () => {
  for (const q of [{}, { depositStatus: "processing" }]) {
    const f = invoiceFixture({ grandTotal: 1000, depositRequired: 400, ...q });
    const invId = parse(await f.handler(post({ quoteId: "q1" }), auth)).id;
  const inv = f.stores.get("invoices").get(invId);
    assert.equal(inv.depositPaid, 0);
    assert.equal(inv.balanceDue, 1000);
    assert.deepEqual(inv.payments, []);
    assert.equal(inv.paymentStatus, "unpaid");
  }
  const old = invoiceFixture({ grandTotal: 1000, depositRequired: 400, depositPaid: true, depositCheckoutSessionId: "cs_1", depositAmount: 414 });
  const invId = parse(await old.handler(post({ quoteId: "q1" }), auth)).id;
  const inv = old.stores.get("invoices").get(invId);
  assert.equal(inv.depositPaid, 400);
  assert.equal(inv.balanceDue, 600);
  assert.equal(inv.payments[0].method, "stripe");
});
