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
// The checkouts create-deposit-checkout stores for the default quote ($1,000 total, 40% = $400 deposit).
const STORED_CHECKOUTS = {
  card: { id: "ch_card", url: "https://sandbox.whop.com/checkout/ch_card/", variantId: "plan_card", depositCents: 40000, feeCents: 1109, totalCents: 41109, environment: "sandbox", accountId: "biz_test123" },
  ach: { id: "ch_ach", url: "https://sandbox.whop.com/checkout/ch_ach/", variantId: "plan_ach", depositCents: 40000, feeCents: 500, totalCents: 40500, environment: "sandbox", accountId: "biz_test123" },
};

function fixture(filename, { quote, env = ENV, whop = {} } = {}) {
  const stores = new Map();
  const calls = [];
  const logs = [];
  // hooks.afterRead(storeName, key, rows): runs after every etag read, so a test can write in between (a race).
  const hooks = {};
  const writes = [];
  let version = 0;
  const etags = new Map();
  function getStore(nameOrOpts) {
    const name = typeof nameOrOpts === "string" ? nameOrOpts : nameOrOpts.name;
    if (!stores.has(name)) stores.set(name, new Map());
    const rows = stores.get(name);
    const etagOf = (id) => etags.get(`${name}/${id}`) || `"init-${name}-${id}-${JSON.stringify(rows.get(id)).length}"`;
    return {
      get: async (id) => (rows.has(id) ? JSON.parse(JSON.stringify(rows.get(id))) : null),
      getWithMetadata: async (id) => {
        if (!rows.has(id)) return null;
        const out = { data: JSON.parse(JSON.stringify(rows.get(id))), etag: etagOf(id), metadata: {} };
        if (hooks.afterRead) await hooks.afterRead(name, id, rows, (key, value) => { rows.set(key, value); etags.set(`${name}/${key}`, `"v${++version}"`); });
        return out;
      },
      // Like @netlify/blobs 10.x (dist/main.cjs Store.setJSON): setJSON() drops onlyIfMatch/onlyIfNew and always
      // writes; set() sends them (if-match / if-none-match) and answers modified:false on a 412.
      setJSON: async (id, value) => {
        rows.set(id, JSON.parse(JSON.stringify(value)));
        etags.set(`${name}/${id}`, `"v${++version}"`);
        return { modified: true };
      },
      set: async (id, text, opts = {}) => {
        writes.push({ store: name, id, opts });
        if (opts.onlyIfNew && rows.has(id)) return { modified: false };
        if (opts.onlyIfMatch && (!rows.has(id) || etagOf(id) !== opts.onlyIfMatch)) return { modified: false };
        rows.set(id, JSON.parse(text));
        etags.set(`${name}/${id}`, `"v${++version}"`);
        return { modified: true };
      },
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
    // Payment-taking functions see a quote whose deposit checkouts exist (the checkout tests start without them).
    ...(filename === "create-deposit-checkout.js" ? {} : { depositCheckouts: STORED_CHECKOUTS }),
    ...quote,
  };
  stores.set("quotes", new Map([["q1", baseQuote]]));
  stores.set("quotes_index", new Map([["q1", { id: "q1", depositPaid: false }]]));

  async function fetchMock(url, init = {}) {
    const u = new URL(url);
    const call = { method: init.method, path: u.pathname.replace("/api/v1", ""), search: u.searchParams, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined, signal: init.signal };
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
  return { handler, stores, calls, logs, quoteNow, hooks, writes };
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
    amount_charged: { amount: "411.09", currency: "usd", decimals: 2, display_decimals: 2 },
    total: { amount: "411.09", currency: "usd", decimals: 2, display_decimals: 2 },
    metadata: { quoteId: "q1", type: "quote_deposit", method: "card", deposit: "400.00", fee: "11.09" },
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

// Whop's fee on a charge, as its fee lines show it (sandbox GET /payments/{id}/fees): card = percentage of the WHOLE
// charge + $0.30 + $0.07 Radar (+ $0.03 when 3D Secure ran); Bank ACH = percentage of the whole charge, capped at $5.
// Each line is rounded to the cent; `round` lets the test try half-up and always-up rounding.
function whopFeeCents(method, chargeCents, { threeDs = true, round = Math.round } = {}) {
  if (method === "ach") return Math.min(500, round(chargeCents * 0.015));
  return round(chargeCents * 0.026) + 30 + 7 + (threeDs ? 3 : 0);
}

test("gross-up: Brushline nets at least the deposit, at most 1 cent over (card with 3DS, Bank ACH)", () => {
  const amounts = [0.5, 1, 1.4, 10, 99.99, 100, 328.33, 328.34, 329, 330, 333.33, 333.34, 400, 999.99, 1000, 2500, 6000, 12345.67, 50000];
  for (const deposit of amounts) {
    for (const method of ["card", "ach"]) {
      const c = depositCharge(deposit, method);
      assert.equal(c.totalCents, c.depositCents + c.feeCents);
      for (const round of [Math.round, Math.ceil]) {
        const net = c.totalCents - whopFeeCents(method, c.totalCents, { round });
        assert.ok(net >= c.depositCents, `${method} ${deposit}: net ${net} < ${c.depositCents}`);
        assert.ok(net - c.depositCents <= 1, `${method} ${deposit}: net ${net} over by more than a cent`);
      }
      // The charge is the smallest that works: one cent less would leave Brushline short (when not at the ACH cap).
      if (!(method === "ach" && c.feeCents === 500)) {
        const less = c.totalCents - 1;
        assert.ok(less - whopFeeCents(method, less, { round: Math.ceil }) < c.depositCents, `${method} ${deposit}: not minimal`);
      }
    }
    // Without 3D Secure Whop takes $0.03 less: Brushline nets the deposit plus at most 4 cents.
    const card = depositCharge(deposit, "card");
    const net = card.totalCents - whopFeeCents("card", card.totalCents, { threeDs: false });
    assert.ok(net - card.depositCents >= 3 && net - card.depositCents <= 4);
  }
});

test("charges at sample amounts", () => {
  const cases = [
    [1, 0.44, 1.44, 0.02, 1.02],
    [10, 0.68, 10.68, 0.16, 10.16],
    [100, 3.09, 103.09, 1.53, 101.53],
    [328.33, 9.18, 337.51, 5, 333.33],
    [400, 11.09, 411.09, 5, 405],
    [2500, 67.15, 2567.15, 5, 2505],
    [12345.67, 329.97, 12675.64, 5, 12350.67],
  ];
  for (const [dep, cardFee, cardTotal, achFee, achTotal] of cases) {
    assert.deepEqual([depositCharge(dep, "card").fee, depositCharge(dep, "card").total], [cardFee, cardTotal], `card ${dep}`);
    assert.deepEqual([depositCharge(dep, "ach").fee, depositCharge(dep, "ach").total], [achFee, achTotal], `ach ${dep}`);
  }
  assert.equal(depositCharge(0, "card").fee, 0);
  assert.equal(depositCharge(0, "ach").total, 0);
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
  assert.match(headers["Idempotency-Key"], /^quote-deposit:q1:card:41109:40000:[0-9a-f]{16}$/);
  assert.equal(body.account_id, "biz_test123");
  assert.deepEqual(body.variant, { billing_type: "one_time", initial_price: 411.09, currency: "usd", title: "Deposit EST-100", description: "Quote EST-100 deposit $400.00 + Card processing fee $11.09", visibility: "hidden" });
  assert.deepEqual(body.metadata, { quoteId: "q1", type: "quote_deposit", method: "card", deposit: "400.00", fee: "11.09" });
  assert.equal(body.redirect_url, "https://brushline.example/quote/q1?deposit=return&t=secret");
  assert.deepEqual(body.payment_method_configuration, { enabled: ["card", "apple_pay", "google_pay"], disabled: [], include_platform_defaults: false });
  const q = f.quoteNow();
  assert.equal(q.depositRequired, 400);
  assert.equal(q.depositCheckoutConfigId, "ch_card");
  assert.deepEqual(q.depositCheckouts.card, { ...q.depositCheckouts.card, id: "ch_card", variantId: "plan_card", totalCents: 41109, depositCents: 40000, feeCents: 1109, environment: "sandbox", accountId: "biz_test123" });
  assert.equal(q.depositPaid, undefined);
});

test("plan title stays within Whop's 30-character limit for real quote numbers; detail stays in the description", async () => {
  // Whop sandbox 2026-11-28: "Title is too long (maximum is 30 characters)" for "Deposit – Quote EST-112826-6722" (31).
  for (const quoteNumber of ["EST-112826-6722", "EST-123199-9999", "EST-QCARD"]) {
    const f = fixture("create-deposit-checkout.js", { quote: { quoteNumber }, whop: { "POST /checkout_configurations": checkoutOk } });
    const res = await f.handler(post({ id: "q1", t: "secret" }));
    assert.equal(res.statusCode, 200);
    const { title, description } = f.calls[0].body.variant;
    assert.ok(title.length <= 30, `${title} is ${title.length} characters`);
    assert.equal(title, `Deposit ${quoteNumber}`);
    assert.equal(description, `Quote ${quoteNumber} deposit $400.00 + Card processing fee $11.09`);
  }
  const { whopTitle, WHOP_TITLE_MAX } = require("../netlify/functions/_whop");
  assert.equal(WHOP_TITLE_MAX, 30);
  assert.equal(whopTitle("Deposit " + "X".repeat(40)).length, 30);
  assert.equal(whopTitle("  Deposit   EST-1  "), "Deposit EST-1");
});

test("Idempotency-Key: same request → same key; changed request → different key", async () => {
  const keyOf = async (quote) => {
    const f = fixture("create-deposit-checkout.js", { quote, whop: { "POST /checkout_configurations": checkoutOk } });
    await f.handler(post({ id: "q1", t: "secret" }));
    return f.calls[0].headers["Idempotency-Key"];
  };
  const a = await keyOf({});
  assert.equal(await keyOf({}), a, "a retry of the same request keeps its key");
  assert.notEqual(await keyOf({ quoteNumber: "EST-112826-6722" }), a, "new wording in the body gets a new key");
  const { idempotencyKeyFor } = require("../netlify/functions/_whop");
  const body = { a: 1 };
  assert.equal(idempotencyKeyFor("k", "POST", "/x", body), idempotencyKeyFor("k", "post", "/x", { a: 1 }));
  assert.notEqual(idempotencyKeyFor("k", "POST", "/x", body), idempotencyKeyFor("k", "POST", "/x", { a: 2 }));
  assert.notEqual(idempotencyKeyFor("k", "POST", "/x", body), idempotencyKeyFor("k", "POST", "/y", body));
  assert.match(idempotencyKeyFor("quote-deposit:q1:card:41109:40000", "POST", "/x", body), /^quote-deposit:q1:card:41109:40000:[0-9a-f]{16}$/);
});

test("ACH checkout: 1.5% capped at $5, ACH-only methods", async () => {
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": checkoutOk } });
  const res = await f.handler(post({ id: "q1", t: "secret", method: "ach" }));
  assert.equal(res.statusCode, 200);
  const { body } = f.calls[0];
  assert.equal(body.variant.initial_price, 405);
  assert.equal(body.variant.description, "Quote EST-100 deposit $400.00 + Bank ACH fee $5.00");
  assert.deepEqual(body.metadata, { quoteId: "q1", type: "quote_deposit", method: "ach", deposit: "400.00", fee: "5.00" });
  assert.deepEqual(body.payment_method_configuration, { enabled: ["us_bank_account"], disabled: [], include_platform_defaults: false });
  const small = fixture("create-deposit-checkout.js", { quote: { grandTotal: 25 }, whop: { "POST /checkout_configurations": checkoutOk } });
  await small.handler(post({ id: "q1", method: "ach" }));
  assert.equal(small.calls[0].body.variant.initial_price, 10.16);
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
  assert.equal(f.calls[2].body.variant.initial_price, 821.77);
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
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": () => ({ status: 401, body: { error: { message: "Invalid API key apik_test for customer@example.com" } } }) } });
  const res = await f.handler(post({ id: "q1" }));
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).message, "We couldn't open the payment page. Please try again.", "Whop's raw error never reaches the customer");
  assert.doesNotMatch(res.body, /apik_test|Invalid API key/);
  const logged = f.logs.find((l) => /create-deposit-checkout failed/.test(String(l[0])));
  assert.equal(logged[1].status, 401);
  assert.equal(logged[1].detail, "Invalid API key [secret] for [email]");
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
  assert.equal(q.depositProcessingFee, 11.09);
  assert.equal(q.depositStripeChargeTotal, 411.09);
  assert.equal(q.depositWhopPaymentId, "pay_abc");
  assert.equal(q.depositCheckoutConfigId, "ch_card");
  assert.equal(q.depositPaidAt, "2026-11-28T12:00:00Z");
  assert.equal(f.stores.get("quotes_index").get("q1").depositPaid, true);
  assert.equal(f.calls[0].path, "/payments/pay_abc");
});

test("confirm: pending → processing, failed → unchanged-payable, another quote's payment refused", async () => {
  const pend = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ status: "pending", substatus: "pending", paid_at: null, payment_method_type: "us_bank_account", checkout_configuration_id: "ch_ach", total: { amount: "405.00", currency: "usd" }, metadata: { ...payment().metadata, method: "ach", fee: "5.00" } }) }) } });
  const p = parse(await pend.handler(post({ id: "q1", paymentId: "pay_abc" })));
  assert.equal(p.depositStatus, "processing");
  assert.equal(p.depositPaid, false);
  assert.equal(pend.quoteNow().depositMethod, "ach");
  assert.equal(pend.quoteNow().depositPendingPaymentId, "pay_abc");

  const fail = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ status: "open", substatus: "failed", paid_at: null }) }) } });
  const r = parse(await fail.handler(post({ id: "q1", paymentId: "pay_abc" })));
  assert.equal(r.depositPaid, false);
  assert.equal(r.depositStatus, "failed");

  // Another quote's payment, a non-deposit payment and an unknown id all read the same (no hint the id exists).
  const other = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ metadata: { quoteId: "q2", type: "quote_deposit" } }) }) } });
  const otherRes = await other.handler(post({ id: "q1", paymentId: "pay_abc" }));
  assert.equal(otherRes.statusCode, 404);
  assert.deepEqual(parse(otherRes), { ok: false, error: "Payment not found" });
  assert.doesNotMatch(otherRes.body, /another quote|q2/);
  assert.equal(other.quoteNow().depositPaid, undefined);

  const notDeposit = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: payment({ metadata: { quoteId: "q1" } }) }) } });
  const nd = await notDeposit.handler(post({ id: "q1", paymentId: "pay_abc" }));
  assert.equal(nd.statusCode, 404);
  assert.equal(nd.body, otherRes.body);

  assert.equal((await fixture("confirm-deposit-payment.js").handler(post({ id: "q1", paymentId: "../x" }))).statusCode, 400);
  assert.equal((await fixture("confirm-deposit-payment.js").handler(post({ id: "q1", paymentId: "pay_missing" }))).statusCode, 404);
});

test("confirm without a payment id finds the quote's payment through its checkout variant", async () => {
  const checkouts = { card: { id: "ch_card", variantId: "plan_card", url: "u", totalCents: 41109, depositCents: 40000 } };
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
  tampered.body = tampered.body.replace("411.09", "1.00");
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
  let current = payment({ status: "pending", substatus: "pending", paid_at: null, payment_method_type: "us_bank_account", checkout_configuration_id: "ch_ach", total: { amount: "405.00", currency: "usd" }, metadata: { ...payment().metadata, method: "ach", fee: "5.00" }, amount_charged: { amount: "405.00" } });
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
  assert.equal(q.depositExtraPayments[0].amount, 411.09);
  assert.ok(f.logs.some((l) => /refund/.test(String(l[0]))));
  // Oscar is alerted once (the re-sent pay_2 adds nothing).
  const alerts = notifications(f).filter((n) => n.title === "Second deposit payment — refund it in Whop");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, "payment");
  assert.equal(alerts[0].detail, "Jane Customer · EST-100 · The deposit was already paid · $411.09");
  assert.equal(alerts[0].href, "/crm/estimates/find");
});

test("webhook reads legacy numeric amounts", async () => {
  const legacy = payment({ amount_charged: undefined, total: 411.09 });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ status: 500, body: {} }) } });
  await f.handler(signed(whEvent("payment.succeeded", legacy)));
  assert.equal(f.quoteNow().depositStripeChargeTotal, 411.09);
});

// ---------- invoice from quote ----------
function invoiceFixture(quote) {
  const f = fixture("create-invoice-from-quote.js", { quote: { createdAt: "2026-11-01T00:00:00Z", lineItems: [], customer: { email: "customer@example.com" }, ...quote } });
  return f;
}
const auth = { clientContext: { user: { sub: "admin", email: "admin@example.com" } } };

test("invoice from a Whop-paid quote carries the deposit without the fee as a payment", async () => {
  const f = invoiceFixture({ grandTotal: 1000, depositRequired: 400, depositPaid: true, depositStatus: "paid", depositAmount: 400, depositProcessingFee: 10.77, depositStripeChargeTotal: 411.09, depositMethod: "card", depositWhopPaymentId: "pay_abc", depositPaidAt: "2026-11-28T12:00:00Z" });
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

// ---------- failed Bank ACH (fails days later, after the customer left) ----------
const achPayment = (over = {}) => payment({
  id: "pay_ach1",
  checkout_configuration_id: "ch_ach",
  total: { amount: "405.00", currency: "usd" },
  subtotal: { amount: "405.00", currency: "usd" },
  status: "pending",
  substatus: "pending",
  paid_at: null,
  payment_method_type: "us_bank_account",
  amount_charged: { amount: "405.00", currency: "usd" },
  metadata: { quoteId: "q1", type: "quote_deposit", method: "ach", deposit: "400.00", fee: "5.00" },
  ...over,
});
const notifications = (f) => [...(f.stores.get("crm_notification_events") || new Map()).values()];

test("failed Bank ACH: attempt recorded, deposit back to unpaid, Oscar notified once, customer can pay again", async () => {
  let current = achPayment();
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: current }) } });
  await f.handler(signed(whEvent("payment.pending", current)));
  assert.equal(f.quoteNow().depositStatus, "processing");
  assert.equal(notifications(f).length, 0);

  current = achPayment({ status: "open", substatus: "failed", decline_code: "bank_insufficient_funds", failure_message: "Insufficient funds", last_payment_attempt_at: "2026-12-02T15:00:00Z" });
  await f.handler(signed(whEvent("payment.failed", current)));
  const q = f.quoteNow();
  assert.equal(q.depositStatus, "failed");
  assert.equal(q.depositPaid, false);
  assert.equal(q.depositPendingPaymentId, null);
  assert.deepEqual(q.depositLastFailure, {
    paymentId: "pay_ach1", method: "ach", status: "open", substatus: "failed", declineCode: "bank_insufficient_funds",
    reason: "Insufficient funds", amount: 405, at: "2026-12-02T15:00:00.000Z", notify: true,
  });
  assert.equal(q.depositFailedAttempts.length, 1);
  const [n] = notifications(f);
  assert.equal(n.type, "payment");
  assert.equal(n.title, "Bank ACH deposit failed");
  assert.equal(n.detail, "Jane Customer · EST-100 · Insufficient funds · $405.00");
  assert.equal(n.href, "/crm/estimates/find");
  assert.equal(n.createdAt, "2026-12-02T15:00:00.000Z");
  assert.match(n.id, /^[a-f0-9]{64}$/);

  // Whop re-sends the failure (new delivery id): nothing recorded twice, no second alert.
  await f.handler(signed(whEvent("payment.failed", current)));
  assert.equal(f.quoteNow().depositFailedAttempts.length, 1);
  assert.equal(notifications(f).length, 1);

  // The customer can start a new payment.
  const c = fixture("create-deposit-checkout.js", { quote: f.quoteNow(), whop: { "POST /checkout_configurations": checkoutOk } });
  assert.equal((await c.handler(post({ id: "q1", t: "secret", method: "card" }))).statusCode, 200);
});

test("failed Bank ACH without a pending event first, and other decline codes, read as a plain decline", async () => {
  const failed = achPayment({ status: "void", substatus: "failed", decline_code: "bank_account_closed" });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: failed }) } });
  await f.handler(signed(whEvent("payment.failed", failed)));
  assert.equal(f.quoteNow().depositStatus, "failed");
  assert.equal(f.quoteNow().depositLastFailure.reason, "Payment declined");
  assert.equal(notifications(f)[0].detail, "Jane Customer · EST-100 · Payment declined · $405.00");
});

test("a card decline at checkout is recorded but does not alert Oscar", async () => {
  const declined = payment({ id: "pay_card1", status: "open", substatus: "failed", paid_at: null, decline_code: "generic_decline" });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: declined }) } });
  await f.handler(signed(whEvent("payment.failed", declined)));
  assert.equal(f.quoteNow().depositStatus, "failed");
  assert.equal(f.quoteNow().depositLastFailure.notify, false);
  assert.equal(notifications(f).length, 0);
});

test("an older failure while another payment clears is recorded without touching the deposit or alerting", async () => {
  const old = payment({ id: "pay_old", status: "open", substatus: "failed", paid_at: null, decline_code: "generic_decline" });
  const f = fixture("whop-webhook.js", { quote: { depositStatus: "processing", depositPendingPaymentId: "pay_ach9", depositMethod: "ach" }, whop: { "GET /payments/:id": () => ({ body: old }) } });
  await f.handler(signed(whEvent("payment.failed", old)));
  assert.equal(f.quoteNow().depositStatus, "processing");
  assert.equal(f.quoteNow().depositPendingPaymentId, "pay_ach9");
  assert.equal(f.quoteNow().depositFailedAttempts.length, 1);
  assert.equal(notifications(f).length, 0);
});

test("the return check also records a failed Bank ACH and alerts", async () => {
  const failed = achPayment({ status: "open", substatus: "failed", decline_code: "insufficient_funds" });
  const f = fixture("confirm-deposit-payment.js", { quote: { depositStatus: "processing", depositPendingPaymentId: "pay_ach1", depositMethod: "ach" }, whop: { "GET /payments/:id": () => ({ body: failed }) } });
  const r = parse(await f.handler(post({ id: "q1", paymentId: "pay_ach1" })));
  assert.equal(r.depositStatus, "failed");
  assert.equal(notifications(f)[0].title, "Bank ACH deposit failed");
});

// ---------- concurrent writes (conditional write on the quote's etag) ----------
test("race: a webhook's paid write between the return check's read and write is kept (pending never overwrites paid)", async () => {
  const pending = payment({ status: "pending", substatus: "pending", paid_at: null });
  const f = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: pending }) } });
  let raced = 0;
  f.hooks.afterRead = async (store, key, rows, write) => {
    if (store !== "quotes" || raced++) return;
    // The webhook lands now: the stored quote becomes paid after the return check read its copy.
    write(key, { ...rows.get(key), depositPaid: true, depositStatus: "paid", depositWhopPaymentId: "pay_abc", depositAmount: 400 });
  };
  const r = parse(await f.handler(post({ id: "q1", paymentId: "pay_abc" })));
  assert.equal(raced, 2, "the conflict made it re-read");
  const q = f.quoteNow();
  assert.equal(q.depositStatus, "paid");
  assert.equal(q.depositPaid, true);
  assert.equal(q.depositPendingPaymentId, undefined);
  assert.equal(r.depositPaid, true);
});

test("race: the webhook re-applies its payment on the newer quote when another write lands first", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  let raced = 0;
  f.hooks.afterRead = async (store, key, rows, write) => {
    if (store !== "quotes" || raced++) return;
    write(key, { ...rows.get(key), notes: "edited meanwhile" });
  };
  const res = parse(await f.handler(signed(whEvent("payment.succeeded", payment()))));
  assert.equal(res.result, "updated");
  const q = f.quoteNow();
  assert.equal(q.depositPaid, true);
  assert.equal(q.notes, "edited meanwhile", "the other write is not lost");
  assert.equal(f.stores.get("quotes_index").get("q1").depositPaid, true);
});

test("race: saving a new checkout link never erases a deposit paid meanwhile", async () => {
  const f = fixture("create-deposit-checkout.js", { whop: { "POST /checkout_configurations": checkoutOk } });
  let raced = 0;
  f.hooks.afterRead = async (store, key, rows, write) => {
    if (store !== "quotes" || raced++) return;
    write(key, { ...rows.get(key), depositPaid: true, depositStatus: "paid" });
  };
  assert.equal((await f.handler(post({ id: "q1", t: "secret" }))).statusCode, 200);
  const q = f.quoteNow();
  assert.equal(q.depositStatus, "paid");
  assert.equal(q.depositCheckouts.card.id, "ch_card");
});

// ---------- only a payment on the quote's own checkout, for its stored total, pays the deposit ----------
test("a $1 payment carrying deposit metadata is not the deposit: needs review, Oscar alerted once, deposit unpaid", async () => {
  const cheap = payment({ id: "pay_cheap", checkout_configuration_id: "ch_other", variant_id: "plan_other", amount_charged: { amount: "1.00", currency: "usd" }, total: { amount: "1.00", currency: "usd" }, subtotal: { amount: "1.00", currency: "usd" } });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: cheap }) } });
  await f.handler(signed(whEvent("payment.succeeded", cheap)));
  await f.handler(signed(whEvent("payment.succeeded", cheap)));
  const q = f.quoteNow();
  assert.notEqual(q.depositPaid, true);
  assert.notEqual(q.depositStatus, "paid");
  assert.equal(q.depositReviewPayments.length, 1);
  assert.deepEqual({ ...q.depositReviewPayments[0], flaggedAt: null }, { paymentId: "pay_cheap", method: "card", code: "unknown_checkout", reason: "Not paid through this quote's deposit checkout: check it in Whop", amount: 1, paidAt: "2026-11-28T12:00:00Z", flaggedAt: null });
  const ns = notifications(f);
  assert.equal(ns.length, 1);
  assert.equal(ns[0].title, "Deposit payment needs review");
  assert.equal(ns[0].detail, "Jane Customer · EST-100 · Not paid through this quote's deposit checkout: check it in Whop · $1.00");

  // Same $1 on the quote's real checkout (its price edited or a different plan amount): amount mismatch, not paid.
  const onOurs = payment({ id: "pay_one", amount_charged: { amount: "1.00", currency: "usd" }, total: { amount: "1.00", currency: "usd" }, subtotal: { amount: "1.00", currency: "usd" } });
  const g = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: onOurs }) } });
  const r = parse(await g.handler(post({ id: "q1", paymentId: "pay_one" })));
  assert.equal(r.depositPaid, false);
  assert.equal(g.quoteNow().depositReviewPayments[0].code, "amount_mismatch");
});

test("a promo-discounted payment on the right checkout needs review (never paid)", async () => {
  const promo = payment({ promo_code_id: "promo_abc", subtotal: { amount: "411.09", currency: "usd" }, total: { amount: "205.55", currency: "usd" }, amount_charged: { amount: "205.55", currency: "usd" } });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: promo }) } });
  await f.handler(signed(whEvent("payment.succeeded", promo)));
  assert.notEqual(f.quoteNow().depositPaid, true);
  assert.equal(f.quoteNow().depositReviewPayments[0].code, "discounted");
  assert.equal(notifications(f)[0].title, "Deposit payment needs review");
  // A discount recorded only on the line item, without a promo code id.
  const line = payment({ subtotal: { amount: "411.09", currency: "usd" }, line_items: [{ discount_amount: { amount: "10.00", currency: "usd" } }], total: { amount: "401.09", currency: "usd" } });
  const g = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: line }) } });
  await g.handler(signed(whEvent("payment.succeeded", line)));
  assert.equal(g.quoteNow().depositReviewPayments[0].code, "discounted");
});

test("the deposit matches on the plan id when Whop gives no checkout id; tax added on top still counts the base", async () => {
  const byPlan = payment({ checkout_configuration_id: null, variant_id: "plan_card" });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: byPlan }) } });
  await f.handler(signed(whEvent("payment.succeeded", byPlan)));
  assert.equal(f.quoteNow().depositPaid, true);
  assert.equal(f.quoteNow().depositAmount, 400);
  const taxed = payment({ subtotal: { amount: "411.09", currency: "usd" }, tax_behavior: "exclusive", tax_amount: { amount: "32.89", currency: "usd" }, total: { amount: "443.98", currency: "usd" }, amount_charged: { amount: "443.98", currency: "usd" } });
  const g = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: taxed }) } });
  await g.handler(signed(whEvent("payment.succeeded", taxed)));
  assert.equal(g.quoteNow().depositPaid, true);
  assert.equal(g.quoteNow().depositStripeChargeTotal, 411.09);
});

test("amounts come from the stored checkout, not the payment's metadata; a mismatched pending payment never holds the deposit", async () => {
  const lying = payment({ metadata: { quoteId: "q1", type: "quote_deposit", method: "card", deposit: "9999.00", fee: "0.01" } });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: lying }) } });
  await f.handler(signed(whEvent("payment.succeeded", lying)));
  assert.equal(f.quoteNow().depositAmount, 400);
  assert.equal(f.quoteNow().depositProcessingFee, 11.09);
  const pend = payment({ status: "pending", substatus: "pending", paid_at: null, total: { amount: "1.00", currency: "usd" }, subtotal: { amount: "1.00", currency: "usd" } });
  const g = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: pend }) } });
  await g.handler(signed(whEvent("payment.pending", pend)));
  assert.notEqual(g.quoteNow().depositStatus, "processing");
});

// ---------- refunds (payment stays `paid`; substatus refunded / auto_refunded / partially_refunded) ----------
const refundEvent = (type, pay, shape = "legacy") =>
  whEvent(type, shape === "legacy"
    ? { id: "rf_1", amount: 411.09, currency: "usd", status: "succeeded", payment: { id: pay.id, metadata: pay.metadata, total: 411.09 } }
    : { id: "rf_1", payment_id: pay.id, status: "succeeded", metadata: null });

test("refund of the deposit payment un-marks the deposit and alerts Oscar (refund.created, either payload shape)", async () => {
  for (const [substatus, shape] of [["refunded", "legacy"], ["auto_refunded", "current"]]) {
    let current = payment();
    const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: current }) } });
    await f.handler(signed(whEvent("payment.succeeded", current)));
    assert.equal(f.quoteNow().depositPaid, true);
    current = payment({ substatus, refunded_at: "2026-11-29T10:00:00Z", refunded_amount: { amount: "411.09", currency: "usd" } });
    const res = parse(await f.handler(signed(refundEvent("refund.created", current, shape))));
    assert.equal(res.result, "updated", substatus);
    const q = f.quoteNow();
    assert.equal(q.depositPaid, false);
    assert.equal(q.depositStatus, "refunded");
    assert.equal(q.depositRefundedAt, "2026-11-29T10:00:00.000Z");
    assert.equal(f.stores.get("quotes_index").get("q1").depositPaid, false);
    const ns = notifications(f).filter((n) => n.title === "Deposit refunded");
    assert.equal(ns.length, 1);
    assert.equal(ns[0].detail, "Jane Customer · EST-100 · Refunded in Whop: the deposit is unpaid again · $411.09");
    // refund.updated / a re-sent payment.succeeded for the refunded payment: nothing changes, no second alert.
    await f.handler(signed(refundEvent("refund.updated", current, shape)));
    await f.handler(signed(whEvent("payment.succeeded", current)));
    assert.equal(f.quoteNow().depositPaid, false);
    assert.equal(notifications(f).filter((n) => n.title === "Deposit refunded").length, 1);
  }
});

test("status paid + substatus refunded never counts as paid; the customer can pay again", async () => {
  const refunded = payment({ substatus: "refunded" });
  const f = fixture("confirm-deposit-payment.js", { whop: { "GET /payments/:id": () => ({ body: refunded }) } });
  const r = parse(await f.handler(post({ id: "q1", paymentId: "pay_abc" })));
  assert.equal(r.depositPaid, false);
  assert.notEqual(f.quoteNow().depositPaid, true);
  const c = fixture("create-deposit-checkout.js", { quote: { ...f.quoteNow(), depositStatus: "refunded", depositPaid: false }, whop: { "POST /checkout_configurations": checkoutOk } });
  assert.equal((await c.handler(post({ id: "q1", t: "secret" }))).statusCode, 200);
});

test("partially refunded: the deposit stays paid and is flagged for review once; a new partly refunded payment isn't counted", async () => {
  let current = payment();
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: current }) } });
  await f.handler(signed(whEvent("payment.succeeded", current)));
  current = payment({ substatus: "partially_refunded", refunded_amount: { amount: "50.00", currency: "usd" } });
  await f.handler(signed(refundEvent("refund.created", current)));
  await f.handler(signed(refundEvent("refund.updated", current)));
  const q = f.quoteNow();
  assert.equal(q.depositPaid, true);
  assert.equal(q.depositReviewPayments.length, 1);
  assert.equal(q.depositReviewPayments[0].code, "partially_refunded");
  const ns = notifications(f).filter((n) => n.title === "Deposit payment needs review");
  assert.equal(ns.length, 1);
  assert.match(ns[0].detail, /Partly refunded in Whop/);
  // refunded_amount alone (no substatus) is read the same way.
  const g = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment({ refunded_amount: { amount: "10.00", currency: "usd" } }) }) } });
  await g.handler(signed(whEvent("payment.succeeded", payment())));
  assert.notEqual(g.quoteNow().depositPaid, true);
  assert.equal(g.quoteNow().depositReviewPayments[0].code, "partially_refunded");
});

test("refunding the flagged second payment marks it refunded; refund events for other payments are ignored", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": (c) => {
    const id = c.path.split("/").pop();
    return { body: id === "pay_2r" ? payment({ id: "pay_2", substatus: "refunded" }) : payment({ id }) };
  } } });
  await f.handler(signed(whEvent("payment.succeeded", payment({ id: "pay_1" }))));
  await f.handler(signed(whEvent("payment.succeeded", payment({ id: "pay_2" }))));
  // Whop now reads pay_2 as refunded (the mock serves it under pay_2r to switch state).
  f.calls.length = 0;
  const ev = refundEvent("refund.created", { id: "pay_2r", metadata: payment().metadata });
  await f.handler(signed(ev));
  const q = f.quoteNow();
  assert.equal(q.depositPaid, true);
  assert.equal(q.depositWhopPaymentId, "pay_1");
  assert.ok(q.depositExtraPayments[0].refundedAt);
  assert.equal(notifications(f).filter((n) => n.title === "Deposit refunded").length, 0);

  const other = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment({ metadata: { type: "other" } }) }) } });
  assert.equal(parse(await other.handler(signed(refundEvent("refund.created", payment(), "current")))).ignored, true);
  assert.equal(parse(await other.handler(signed(refundEvent("refund.created", payment({ metadata: { type: "other" } }))))).ignored, true);
});

test("a refund event whose payment can't be read is left for Whop to retry (not marked handled)", async () => {
  let up = false;
  const f = fixture("whop-webhook.js", { quote: { depositPaid: true, depositStatus: "paid", depositWhopPaymentId: "pay_abc" }, whop: { "GET /payments/:id": () => (up ? { body: payment({ substatus: "refunded" }) } : { status: 503, body: {} }) } });
  const req = signed(refundEvent("refund.created", payment()), { id: "msg_refund" });
  assert.equal((await f.handler(req)).statusCode, 503);
  assert.equal(f.quoteNow().depositPaid, true);
  up = true;
  assert.equal(parse(await f.handler(req)).result, "updated");
  assert.equal(f.quoteNow().depositStatus, "refunded");
});

test("a stored checkout is reused only in the same Whop environment and account (a sandbox link never reaches production)", async () => {
  const sandboxLink = { ...STORED_CHECKOUTS.card };
  const prodEnv = { ...ENV, WHOP_ENVIRONMENT: "production", WHOP_ACCOUNT_ID: "biz_live999" };
  const prod = fixture("create-deposit-checkout.js", { env: prodEnv, quote: { depositCheckouts: { card: sandboxLink } }, whop: { "POST /checkout_configurations": (call) => ({ body: { id: "ch_live", purchase_url: "https://whop.com/checkout/ch_live/", variant: { id: "plan_live" } } }) } });
  const r = parse(await prod.handler(post({ id: "q1", t: "secret" })));
  assert.equal(r.url, "https://whop.com/checkout/ch_live/");
  assert.equal(r.reused, undefined);
  assert.equal(prod.calls.length, 1);
  assert.equal(prod.calls[0].body.account_id, "biz_live999");
  assert.deepEqual([prod.quoteNow().depositCheckouts.card.environment, prod.quoteNow().depositCheckouts.card.accountId], ["production", "biz_live999"]);
  // Same environment, other account: new checkout too. Old links without environment/account: new checkout.
  const otherAcct = fixture("create-deposit-checkout.js", { env: { ...ENV, WHOP_ACCOUNT_ID: "biz_other" }, quote: { depositCheckouts: { card: sandboxLink } }, whop: { "POST /checkout_configurations": checkoutOk } });
  await otherAcct.handler(post({ id: "q1" }));
  assert.equal(otherAcct.calls.length, 1);
  const legacy = { ...sandboxLink };
  delete legacy.environment;
  delete legacy.accountId;
  const old = fixture("create-deposit-checkout.js", { quote: { depositCheckouts: { card: legacy } }, whop: { "POST /checkout_configurations": checkoutOk } });
  await old.handler(post({ id: "q1" }));
  assert.equal(old.calls.length, 1);
  // Same environment and account: reused, no Whop call.
  const same = fixture("create-deposit-checkout.js", { quote: { depositCheckouts: { card: sandboxLink } }, whop: { "POST /checkout_configurations": checkoutOk } });
  assert.equal(parse(await same.handler(post({ id: "q1" }))).reused, true);
  assert.equal(same.calls.length, 0);
});

test("webhook: a slow Whop read gives up after 3 s and the handler still answers well inside Whop's 5 s", async () => {
  const hang = (call) => new Promise((resolve, reject) => {
    call.signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); });
  });
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": hang } });
  const started = Date.now();
  const res = await f.handler(signed(whEvent("payment.succeeded", payment())));
  const took = Date.now() - started;
  assert.equal(res.statusCode, 200);
  assert.ok(took >= 2900 && took < 4000, `took ${took} ms`);
  assert.equal(f.quoteNow().depositPaid, true, "falls back to the signed event's copy");
  const { WEBHOOK_REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS } = require("../netlify/functions/_whop");
  assert.equal(WEBHOOK_REQUEST_TIMEOUT_MS, 3000);
  assert.equal(REQUEST_TIMEOUT_MS, 10000);
});

// ---------- conditional writes really are conditional (Netlify Blobs 10.x setJSON drops the conditions) ----------
test("quote writes go through set() with if-match on the etag read, never through setJSON", async () => {
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  await f.handler(signed(whEvent("payment.succeeded", payment())));
  const quoteWrites = f.writes.filter((w) => w.store === "quotes");
  assert.equal(quoteWrites.length, 1);
  assert.match(quoteWrites[0].opts.onlyIfMatch, /^"/, "written only if the quote is unchanged since the read");
  assert.ok(f.writes.filter((w) => w.store === "quotes_index").every((w) => w.opts.onlyIfMatch));
  // A new record is written only if it doesn't exist yet.
  const { updateWithEtag } = require("../netlify/functions/_blob-update");
  const calls = [];
  const store = { getWithMetadata: async () => null, get: async () => null, set: async (k, text, opts) => { calls.push(opts); return { modified: true }; }, setJSON: async () => { throw new Error("setJSON drops conditions: never used"); } };
  await updateWithEtag(store, "new", () => ({ value: { a: 1 } }));
  assert.deepEqual(calls, [{ onlyIfNew: true }]);
});

test("the real @netlify/blobs client sends if-match / if-none-match for updateWithEtag writes (stub fetch)", async () => {
  const { getStore } = require("@netlify/blobs");
  const { updateWithEtag } = require("../netlify/functions/_blob-update");
  const requests = [];
  let stored = { status: "approved" };
  const stubFetch = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || "get").toLowerCase();
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (u.startsWith("https://api.netlify.com/api/v1/blobs/")) {
      // The API answers with a signed URL for the actual read/write.
      return new Response(JSON.stringify({ url: "https://signed.example/" + method + u.split("/blobs/")[1] }), { status: 200, headers: { "content-type": "application/json" } });
    }
    // Only the actual read/write (to the signed URL) is recorded.
    requests.push({ url: u, method, headers });
    if (method === "get") {
      if (!stored) return new Response(null, { status: 404 });
      return new Response(JSON.stringify(stored), { status: 200, headers: { etag: '"etag-1"' } });
    }
    if (method === "put") {
      if (headers["if-match"] && headers["if-match"] !== '"etag-1"') return new Response(null, { status: 412 });
      if (headers["if-none-match"] === "*" && stored) return new Response(null, { status: 412 });
      stored = JSON.parse(typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"));
      return new Response(null, { status: 200, headers: { etag: '"etag-2"' } });
    }
    return new Response(null, { status: 500 });
  };
  const store = getStore({ name: "quotes", siteID: "site", token: "token", consistency: "strong", fetch: stubFetch });
  const res = await updateWithEtag(store, "q1", (cur) => ({ value: { ...cur, depositPaid: true } }));
  assert.equal(res.changed, true);
  const put = requests.find((r) => r.method === "put");
  assert.equal(put.headers["if-match"], '"etag-1"', "the etag read is sent as if-match");
  assert.deepEqual(stored, { status: "approved", depositPaid: true });

  // A changed record (412) makes it re-read and retry, never a blind write.
  requests.length = 0;
  let conflicts = 1;
  const conflicted = async (url, init = {}) => {
    const method = String(init.method || "get").toLowerCase();
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (method === "put" && !String(url).includes("api.netlify.com") && h["if-match"] && conflicts-- > 0) {
      requests.push({ method, headers: h, conflict: true });
      return new Response(null, { status: 412 });
    }
    return stubFetch(url, init);
  };
  const store2 = getStore({ name: "quotes", siteID: "site", token: "token", consistency: "strong", fetch: conflicted });
  const r2 = await updateWithEtag(store2, "q1", (cur) => ({ value: { ...cur, n: (cur.n || 0) + 1 } }));
  assert.equal(r2.changed, true);
  assert.equal(requests.filter((r) => r.conflict).length, 1);
  assert.equal(requests.filter((r) => r.method === "put" && !r.conflict).every((r) => r.headers["if-match"]), true);

  // New record: if-none-match: *.
  stored = null;
  requests.length = 0;
  const store3 = getStore({ name: "quotes", siteID: "site", token: "token", consistency: "strong", fetch: stubFetch });
  await updateWithEtag(store3, "q2", () => ({ value: { id: "q2" } }));
  assert.equal(requests.find((r) => r.method === "put").headers["if-none-match"], "*");

  // And the library bug this guards against: setJSON() sends no if-match even when asked.
  requests.length = 0;
  stored = { a: 1 };
  await store.setJSON("q1", { a: 2 }, { onlyIfMatch: '"etag-1"' });
  assert.equal(requests.find((r) => r.method === "put").headers["if-match"], undefined, "if this fails, @netlify/blobs fixed setJSON");
});

test("refund event says succeeded but Whop still reads the payment as paid: 503, not marked handled, applied on retry", async () => {
  let current = payment();
  const f = fixture("whop-webhook.js", { whop: { "GET /payments/:id": () => ({ body: current }) } });
  await f.handler(signed(whEvent("payment.succeeded", current)));
  const req = signed(refundEvent("refund.created", current), { id: "msg_early_refund" });
  const early = await f.handler(req);
  assert.equal(early.statusCode, 503);
  assert.equal(f.quoteNow().depositPaid, true);
  assert.equal(f.stores.get("whop_webhook_events").has("msg_early_refund"), false, "delivery not marked handled");
  current = payment({ substatus: "refunded", refunded_amount: { amount: "411.09", currency: "usd" } });
  assert.equal(parse(await f.handler(req)).result, "updated");
  assert.equal(f.quoteNow().depositStatus, "refunded");
  // A refund that isn't succeeded yet (pending) is handled normally: nothing to un-mark, no retry storm.
  const g = fixture("whop-webhook.js", { quote: { depositPaid: true, depositStatus: "paid", depositWhopPaymentId: "pay_abc" }, whop: { "GET /payments/:id": () => ({ body: payment() }) } });
  const pending = { ...refundEvent("refund.created", payment()), data: { ...refundEvent("refund.created", payment()).data, status: "pending" } };
  assert.equal((await g.handler(signed(pending))).statusCode, 200);
  assert.equal(g.quoteNow().depositPaid, true);
});

test("race: the customer's page view at the return from checkout never erases a deposit the webhook just marked paid", async () => {
  const f = fixture("track-quote-view.js");
  let raced = 0;
  f.hooks.afterRead = async (store, key, rows, write) => {
    if (raced++) return;
    // The webhook marks the deposit paid between the view's read and its write (quote and list row).
    if (store === "quotes") write(key, { ...rows.get(key), depositPaid: true, depositStatus: "paid", depositWhopPaymentId: "pay_abc" });
  };
  f.stores.get("quotes_index").set("q1", { id: "q1", depositPaid: false });
  const res = await f.handler({ httpMethod: "POST", headers: { "user-agent": "test" }, body: JSON.stringify({ id: "q1", t: "secret" }) });
  assert.equal(res.statusCode, 200);
  const q = f.quoteNow();
  assert.equal(q.depositPaid, true, "the paid deposit survives the view");
  assert.equal(q.depositStatus, "paid");
  assert.equal(q.viewCount, 1, "and the view is still counted");
  assert.ok(q.viewedAt);
  // The list row: a deposit mirrored meanwhile is kept too.
  let rowRaced = 0;
  f.hooks.afterRead = async (store, key, rows, write) => {
    if (store !== "quotes_index" || rowRaced++) return;
    write(key, { ...rows.get(key), depositPaid: true, depositStatus: "paid" });
  };
  await f.handler({ httpMethod: "POST", headers: { "user-agent": "other" }, body: JSON.stringify({ id: "q1", t: "secret" }) });
  const row = f.stores.get("quotes_index").get("q1");
  assert.equal(row.depositPaid, true);
  assert.equal(row.viewCount, 2);
  assert.equal((await f.handler({ httpMethod: "POST", headers: {}, body: JSON.stringify({ id: "q1", t: "wrong" }) })).statusCode, 403);
});

test("race: creating the invoice never erases a deposit change the webhook writes meanwhile (quote back-link)", async () => {
  const f = invoiceFixture({ grandTotal: 1000, depositRequired: 400 });
  let raced = 0;
  f.hooks.afterRead = async (store, key, rows, write) => {
    if (store !== "quotes" || raced++) return;
    // The webhook marks the deposit paid between the back-link's read and its write.
    write(key, { ...rows.get(key), depositPaid: true, depositStatus: "paid", depositWhopPaymentId: "pay_late" });
  };
  const res = await f.handler(post({ quoteId: "q1" }), auth);
  assert.equal(res.statusCode, 200);
  assert.ok(raced >= 1);
  const q = f.quoteNow();
  assert.equal(q.linkedInvoiceId, parse(res).id, "back-link written");
  assert.equal(q.depositPaid, true, "the webhook's paid deposit survives");
  assert.equal(q.depositWhopPaymentId, "pay_late");
  assert.equal(f.stores.get("quotes_index").get("q1").linkedInvoiceId, parse(res).id);
});
