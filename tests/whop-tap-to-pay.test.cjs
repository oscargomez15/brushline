// Tap to Pay: link creation (create-tap-to-pay-link), the webhook (invoice_tap / quote_deposit_tap / browser payment of a
// link) and the shared invoice payment code. Blobs, Whop (fetch) and Resend are mocked; local `./_…` helpers run for real.
// Test ids (T1…) match ../test-plan.md, section "Tap to Pay".
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const crypto = require("node:crypto");
const { depositCharge } = require("../src/utils/depositFees");

const FN = path.join(__dirname, "../netlify/functions");
const SECRET = "ws_test_secret_0123456789abcdef";
const ENV = {
  NETLIFY_SITE_ID: "site",
  NETLIFY_AUTH_TOKEN: "token",
  PUBLIC_SITE_URL: "https://brushline.example",
  URL: "https://brushline.example",
  WHOP_API_KEY: "apik_test",
  WHOP_ACCOUNT_ID: "biz_test123",
  WHOP_ENVIRONMENT: "sandbox",
  WHOP_WEBHOOK_SECRET: SECRET,
  RESEND_API_KEY: "re_test",
  QUOTE_NOTIFY_FROM: "Brushline <billing@brushline.example>",
};
const auth = { clientContext: { user: { sub: "oscar", email: "oscar@brushline.example" } } };

const baseInvoice = (over = {}) => ({
  id: "inv1",
  invoiceNumber: "INV-1001",
  clientName: "Jane Customer",
  email: "customer@example.com",
  customerId: "cust1",
  viewToken: "view-secret",
  grandTotal: 1000,
  depositPaid: 0,
  balanceDue: 1000,
  paymentStatus: "unpaid",
  payments: [],
  ...over,
});
const baseQuote = (over = {}) => ({
  id: "q1",
  quoteNumber: "EST-100",
  status: "approved",
  grandTotal: 1000,
  clientName: "Jane Customer",
  email: "customer@example.com",
  ...over,
});

// One shared world (stores + Whop + mail) that several function handlers run against, like one Netlify site.
function world({ env = ENV, invoices = [baseInvoice()], quotes = [baseQuote()], whop = {}, stubs = {} } = {}) {
  const stores = new Map();
  const etags = new Map();
  const calls = [];
  const logs = [];
  const mail = [];
  const payments = new Map();
  let configSeq = 0;
  const failMail = { on: false };
  const hooks = {};
  function rowsOf(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }
  function getStore(nameOrOpts) {
    const name = typeof nameOrOpts === "string" ? nameOrOpts : nameOrOpts.name;
    const rows = rowsOf(name);
    const tag = (id) => etags.get(`${name}/${id}`) || null;
    const bump = (id) => {
      const e = `"${crypto.randomUUID()}"`;
      etags.set(`${name}/${id}`, e);
      return e;
    };
    return {
      get: async (id) => (rows.has(id) ? JSON.parse(JSON.stringify(rows.get(id))) : null),
      getWithMetadata: async (id) => {
        if (!rows.has(id)) return null;
        const out = { data: JSON.parse(JSON.stringify(rows.get(id))), etag: tag(id) || bump(id), metadata: {} };
        // A test can land another write between this read and the caller's write (a race).
        if (hooks.afterRead) await hooks.afterRead(name, id);
        return out;
      },
      // Like @netlify/blobs 10.x: setJSON() drops onlyIfMatch/onlyIfNew (always writes); set() honours them.
      setJSON: async (id, value) => {
        rows.set(id, JSON.parse(JSON.stringify(value)));
        return { modified: true, etag: bump(id) };
      },
      set: async (id, text, opts = {}) => {
        if (opts.onlyIfNew && rows.has(id)) return { modified: false };
        if (opts.onlyIfMatch && opts.onlyIfMatch !== tag(id)) return { modified: false };
        rows.set(id, JSON.parse(text));
        return { modified: true, etag: bump(id) };
      },
      delete: async (id) => {
        rows.delete(id);
      },
    };
  }
  for (const inv of invoices) rowsOf("invoices").set(inv.id, inv);
  for (const inv of invoices) rowsOf("invoices_index").set(inv.id, { id: inv.id, balanceDue: inv.balanceDue, paymentStatus: inv.paymentStatus });
  for (const q of quotes) rowsOf("quotes").set(q.id, q);
  for (const q of quotes) rowsOf("quotes_index").set(q.id, { id: q.id, depositPaid: false });

  const whopHandlers = {
    "POST /checkout_configurations": (call) => {
      configSeq += 1;
      return { body: { id: `ch_${configSeq}`, purchase_url: `https://sandbox.whop.com/checkout/plan_${configSeq}/?session=ch_${configSeq}`, variant: { id: `plan_${configSeq}` } } };
    },
    "GET /payments/:id": (call) => {
      const id = call.path.split("/").pop();
      return payments.has(id) ? { body: payments.get(id) } : { status: 404, body: { error: { message: "Not found" } } };
    },
    ...whop,
  };
  async function fetchMock(url, init = {}) {
    const u = new URL(url);
    const call = { url, method: init.method, path: u.pathname.replace("/api/v1", ""), headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const handler = whopHandlers[`${call.method} ${call.path}`] || whopHandlers[`${call.method} ${call.path.replace(/\/[^/]+$/, "/:id")}`];
    const out = handler ? await handler(call) : { status: 404, body: { error: { message: "Not found" } } };
    const status = out.status || 200;
    return { ok: status < 300, status, text: async () => JSON.stringify(out.body ?? out) };
  }
  class Resend {
    constructor(key) {
      this.emails = {
        send: async (payload) => {
          if (failMail.on) throw new Error("Resend is down");
          if (failMail.slowMs) await new Promise((r) => setTimeout(r, failMail.slowMs));
          mail.push({ key, ...payload });
          return { data: { id: `email_${mail.length}` } };
        },
      };
    }
  }
  const consoleMock = { log: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  const context = { Buffer, URL, URLSearchParams, AbortController, Intl, setTimeout, clearTimeout, fetch: fetchMock, console: consoleMock, process: { env } };
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} };
    cache.set(file, mod);
    const dir = path.dirname(file);
    const req = (id) => {
      if (id === "@netlify/blobs") return { getStore };
      if (id === "resend") return { Resend };
      if (id === "./_quote-number") return { getQuoteNumber: (q) => q.quoteNumber };
      if (stubs[id]) return stubs[id];
      if (id.startsWith(".")) return load(require.resolve(path.join(dir, id)));
      return require(id);
    };
    vm.runInNewContext(fs.readFileSync(file, "utf8"), { ...context, module: mod, exports: mod.exports, require: req });
    return mod.exports;
  }
  const fn = (name) => load(path.join(FN, name)).handler;
  const row = (store, id) => {
    const v = rowsOf(store).get(id);
    return v ? JSON.parse(JSON.stringify(v)) : null;
  };
  const notifications = () => [...rowsOf("crm_notification_events").values()];
  const links = () => [...rowsOf("whop_tap_links").entries()].filter(([k]) => k.startsWith("link/")).map(([, v]) => v);
  return { fn, stores, calls, logs, mail, payments, row, notifications, links, failMail, rowsOf, hooks };
}

const post = (body) => ({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) });
const parse = (res) => JSON.parse(res.body);
const usd = (cents) => ({ amount: (cents / 100).toFixed(2), currency: "usd", decimals: 2, display_decimals: 2 });

function signed(event, { id = `msg_${crypto.randomUUID()}`, ts = Math.floor(Date.now() / 1000) } = {}) {
  const body = JSON.stringify(event);
  const sig = crypto.createHmac("sha256", Buffer.from(SECRET, "utf8")).update(`${id}.${ts}.${body}`).digest("base64");
  return {
    httpMethod: "POST",
    headers: { "Webhook-Id": id, "Webhook-Timestamp": String(ts), "Webhook-Signature": `v1,${sig}`, "Content-Type": "application/json" },
    body,
    isBase64Encoded: false,
  };
}
const whEvent = (type, data) => ({ id: "evt", type, api_version: "v1", api_version_date: "2026-11-25", timestamp: new Date().toISOString(), account_id: "biz_test123", data });

// The metadata a tapped payment carries: the link's own `metadata[...]` query values.
function linkMetadata(url) {
  const out = {};
  for (const [k, v] of new URL(url).searchParams) {
    const m = /^metadata\[(.+)\]$/.exec(k);
    if (m) out[m[1]] = v;
  }
  return out;
}

// A Whop payment made on a link's plan. `tap: true` = in person with the link's metadata; false = browser, no metadata.
function paymentFor(w, link, over = {}, { tap = true } = {}) {
  const id = over.id || `pay_${crypto.randomBytes(5).toString("hex")}`;
  const p = {
    id,
    status: "paid",
    substatus: "succeeded",
    paid_at: "2026-11-28T15:00:00Z",
    created_at: "2026-11-28T14:59:00Z",
    variant_id: link.planId,
    checkout_configuration_id: null,
    checkout_surface: tap ? "card_present" : "hosted_checkout",
    payment_method_type: tap ? "card_present" : "card",
    amount_charged: usd(link.totalCents),
    total: usd(link.totalCents),
    metadata: tap ? linkMetadata(link.url) : null,
    ...over,
  };
  w.payments.set(id, p);
  return p;
}

async function makeLink(w, body) {
  const res = await w.fn("create-tap-to-pay-link.js")(post(body), auth);
  assert.equal(res.statusCode, 200, res.body);
  const out = parse(res);
  return { ...out, link: w.row("whop_tap_links", `link/${out.linkId}`) };
}
const deliver = (w, type, payment, opts) => w.fn("whop-webhook.js")(signed(whEvent(type, payment), opts));

// ======================= link creation =======================

test("T1 not logged in: 401, nothing created, no Whop call", async () => {
  const w = world();
  const res = await w.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1" }), {});
  assert.equal(res.statusCode, 401);
  assert.equal(w.calls.length, 0);
  assert.equal(w.links().length, 0);
});

test("T2 bad requests: 405, bad JSON, unknown kind, missing id", async () => {
  const w = world();
  const h = w.fn("create-tap-to-pay-link.js");
  assert.equal((await h({ httpMethod: "GET" }, auth)).statusCode, 405);
  assert.equal((await h({ httpMethod: "POST", body: "{nope" }, auth)).statusCode, 400);
  assert.equal((await h(post({ kind: "receipt", id: "inv1" }), auth)).statusCode, 400);
  assert.equal((await h(post({ kind: "invoice" }), auth)).statusCode, 400);
  assert.equal(w.calls.length, 0);
});

test("T3 missing env: clear 500 naming the variables, no crash, no Whop call", async () => {
  for (const drop of ["WHOP_API_KEY", "WHOP_ACCOUNT_ID", "WHOP_ENVIRONMENT", "NETLIFY_SITE_ID", "NETLIFY_AUTH_TOKEN"]) {
    const env = { ...ENV };
    delete env[drop];
    const w = world({ env });
    const res = await w.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1" }), auth);
    assert.equal(res.statusCode, 500, drop);
    assert.match(parse(res).error, new RegExp(drop));
    assert.equal(w.calls.length, 0);
  }
  const bad = world({ env: { ...ENV, WHOP_ENVIRONMENT: "staging" } });
  assert.equal((await bad.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1" }), auth)).statusCode, 500);
});

test("T4 invoice amount rules: unknown, paid, < $0.50, > balance, bad formats, default = full balance", async () => {
  const w = world({ invoices: [baseInvoice(), baseInvoice({ id: "paid", balanceDue: 0, depositPaid: 1000, paymentStatus: "paid" })] });
  const h = w.fn("create-tap-to-pay-link.js");
  const call = (body) => h(post({ kind: "invoice", id: "inv1", ...body }), auth);
  assert.equal((await h(post({ kind: "invoice", id: "nope" }), auth)).statusCode, 404);
  assert.equal((await h(post({ kind: "invoice", id: "paid" }), auth)).statusCode, 400);
  for (const amount of [0.49, 0, "0.00", 1000.01, "1000.001", -5, "abc", "1e3", "10,00", "NaN"]) {
    const res = await call({ amount });
    assert.equal(res.statusCode, 400, `amount ${amount}`);
  }
  assert.equal(w.calls.length, 0, "no Whop call for refused amounts");
  const ok = await call({ amount: 0.5 });
  assert.equal(ok.statusCode, 200);
  assert.equal(parse(ok).amount, 0.5);
  const full = await call({});
  assert.equal(parse(full).amount, 1000);
  assert.equal(parse(full).total, depositCharge(1000, "card").total);
  const exact = await call({ amount: "1000.00" });
  assert.equal(exact.statusCode, 200);
});

test("T5 partial $100 of $1,000: charge $103.09, expected 10309, balance unchanged until paid", async () => {
  const w = world();
  const { url, amount, fee, total, balance, link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: "100" });
  assert.deepEqual([amount, fee, total, balance], [100, 3.09, 103.09, 1000]);
  assert.equal(linkMetadata(url).expected, "10309");
  assert.equal(link.amountCents, 10000);
  assert.equal(link.feeCents, 309);
  assert.equal(w.row("invoices", "inv1").balanceDue, 1000);
});

test("T6 fee math: server, preview and Whop price agree with depositFees at many amounts", async () => {
  const amounts = [0.5, 1, 10, 99.99, 100, 328.33, 999.99, 1000, 2500, 12345.67];
  const w = world({ invoices: [baseInvoice({ grandTotal: 20000, balanceDue: 20000 })] });
  const h = w.fn("create-tap-to-pay-link.js");
  for (const a of amounts) {
    const c = depositCharge(a, "card");
    const preview = parse(await h(post({ kind: "invoice", id: "inv1", amount: a, preview: true }), auth));
    assert.deepEqual([preview.amount, preview.fee, preview.total], [c.deposit, c.fee, c.total], `preview ${a}`);
    const before = w.calls.length;
    const res = parse(await h(post({ kind: "invoice", id: "inv1", amount: a }), auth));
    assert.deepEqual([res.amount, res.fee, res.total], [c.deposit, c.fee, c.total], `link ${a}`);
    const body = w.calls[before].body;
    assert.equal(body.variant.initial_price, c.total, `Whop price ${a}`);
    assert.equal(linkMetadata(res.url).expected, String(c.totalCents));
  }
  // Preview never calls Whop or stores a link.
  const p = world();
  await p.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1", preview: true }), auth);
  assert.equal(p.calls.length, 0);
  assert.equal(p.links().length, 0);
});

test("T7 Whop request: inline one-time plan, new plan per link, card + card_present, pinned version, idempotency", async () => {
  const w = world();
  const { linkId } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 250 });
  assert.equal(w.calls.length, 1);
  const { body, headers, method, path: p } = w.calls[0];
  assert.equal(`${method} ${p}`, "POST /checkout_configurations");
  assert.ok(w.calls[0].url.startsWith("https://sandbox-api.whop.com/api/v1/"));
  assert.equal(headers["Api-Version-Date"], "2026-11-25");
  assert.equal(headers.Authorization, "Bearer apik_test");
  assert.match(headers["Idempotency-Key"], new RegExp(`^tap-link:${linkId}:[0-9a-f]{16}$`));
  const methods = { enabled: ["card", "card_present", "apple_pay", "google_pay"], disabled: [], include_platform_defaults: false };
  assert.deepEqual(body, {
    account_id: "biz_test123",
    mode: "payment",
    variant: {
      billing_type: "one_time",
      initial_price: 257.09,
      currency: "usd",
      title: "Tap to Pay INV-1001",
      description: "Invoice INV-1001: invoice payment $250.00 + Card processing fee $7.09",
      visibility: "hidden",
      force_create_new_plan: true,
      payment_method_configuration: methods,
    },
    payment_method_configuration: methods,
  });
});

test("T8 URL: Whop's host + plan, ttp=1, metadata keys as documented, values encoded", async () => {
  const odd = "inv 7&x=#?/é";
  const w = world({ invoices: [baseInvoice({ id: odd })] });
  const { url, linkId, link } = await makeLink(w, { kind: "invoice", id: odd, amount: 10 });
  assert.ok(url.startsWith(`https://sandbox.whop.com/checkout/${link.planId}?ttp=1&metadata[type]=invoice_tap&metadata[invoiceId]=`), url);
  assert.equal(url, `https://sandbox.whop.com/checkout/plan_1?ttp=1&metadata[type]=invoice_tap&metadata[invoiceId]=${encodeURIComponent(odd)}&metadata[tap]=${linkId}&metadata[expected]=1068`);
  assert.deepEqual(linkMetadata(url), { type: "invoice_tap", invoiceId: odd, tap: linkId, expected: "1068" });
  assert.equal(new URL(url).searchParams.get("ttp"), "1");
  // Production host comes from a production purchase_url.
  const prod = world({ whop: { "POST /checkout_configurations": () => ({ body: { id: "ch_p", purchase_url: "https://whop.com/checkout/plan_P/?session=ch_p", variant: { id: "plan_P" } } }) } });
  const r = await makeLink(prod, { kind: "quote", id: "q1" });
  assert.ok(r.url.startsWith("https://whop.com/checkout/plan_P?ttp=1&metadata[type]=quote_deposit_tap&metadata[quoteId]=q1&metadata[tap]="));
});

test("T9 reuse: same invoice + amount while unpaid reuses the link; other amount or after payment makes a new one", async () => {
  const w = world();
  const a = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: "100.00" });
  assert.equal(b.reused, true);
  assert.equal(b.url, a.url);
  assert.equal(w.calls.length, 1);
  const c = await makeLink(w, { kind: "invoice", id: "inv1", amount: 200 });
  assert.notEqual(c.url, a.url);
  assert.equal(w.calls.length, 2);
  // Pay the $100 link; asking for $100 again now makes a fresh link.
  await deliver(w, "payment.succeeded", paymentFor(w, a.link));
  const d = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  assert.notEqual(d.reused, true);
  assert.notEqual(d.url, a.url);
  // A link that already saw a (declined) attempt isn't handed out again: a fresh link is made.
  const e = await makeLink(w, { kind: "invoice", id: "inv1", amount: 300 });
  await deliver(w, "payment.failed", paymentFor(w, e.link, { status: "open", substatus: "failed", decline_code: "generic_decline" }));
  const f = await makeLink(w, { kind: "invoice", id: "inv1", amount: 300 });
  assert.notEqual(f.url, e.url);
});

test("T10 Whop error or no plan id: 502 with Whop's message, nothing stored, key never leaked", async () => {
  const w = world({ whop: { "POST /checkout_configurations": () => ({ status: 422, body: { error: { message: "Price is too low" } } }) } });
  const res = await w.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1", amount: 1 }), auth);
  assert.equal(res.statusCode, 502);
  assert.match(parse(res).error, /Price is too low/);
  assert.equal(w.links().length, 0);
  assert.ok(!res.body.includes("apik_test"));
  assert.ok(!JSON.stringify(w.logs).includes("apik_test"));
  const np = world({ whop: { "POST /checkout_configurations": () => ({ body: { id: "ch_x", purchase_url: "https://whop.com/c/odd" } }) } });
  const r2 = await np.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1" }), auth);
  assert.equal(r2.statusCode, 502);
  assert.equal(np.links().length, 0);
  const down = world({ whop: { "POST /checkout_configurations": () => { throw Object.assign(new Error("socket"), { name: "TypeError" }); } } });
  const r3 = await down.fn("create-tap-to-pay-link.js")(post({ kind: "invoice", id: "inv1" }), auth);
  assert.equal(r3.statusCode, 502);
  assert.match(parse(r3).error, /Could not reach Whop/);
});

test("T11 quote deposit: refused when unknown, unapproved, change order, paid, processing; amount = server deposit", async () => {
  const w = world({
    quotes: [
      baseQuote(),
      baseQuote({ id: "draft", status: "awaiting_approval" }),
      baseQuote({ id: "co", documentType: "change_order", parentQuoteId: "q1" }),
      baseQuote({ id: "paid", depositPaid: true, depositStatus: "paid" }),
      baseQuote({ id: "ach", depositStatus: "processing", depositMethod: "ach" }),
      baseQuote({ id: "pct", grandTotal: 999.99, depositPercent: 0.5 }),
    ],
  });
  const h = w.fn("create-tap-to-pay-link.js");
  const status = async (id, extra = {}) => (await h(post({ kind: "quote", id, ...extra }), auth)).statusCode;
  assert.equal(await status("nope"), 404);
  assert.equal(await status("draft"), 400);
  assert.equal(await status("co"), 400);
  assert.equal(await status("paid"), 400);
  assert.equal(await status("ach"), 409);
  assert.equal(w.calls.length, 0);
  const q = parse(await h(post({ kind: "quote", id: "q1", amount: 1 }), auth)); // client amount ignored
  assert.deepEqual([q.amount, q.fee, q.total], [400, 11.09, 411.09]);
  assert.equal(w.calls[0].body.variant.title, "Tap deposit EST-100");
  assert.equal(w.calls[0].body.variant.description, "Quote EST-100: deposit $400.00 + Card processing fee $11.09");
  const p = parse(await h(post({ kind: "quote", id: "pct" }), auth));
  assert.equal(p.amount, 500); // 50% of 999.99 = 499.995 → 500.00 (same rounding as the online deposit)
});

// ======================= webhook: invoice_tap =======================

test("T12 tap $100 of $1,000: payment row, totals, index, receipt email", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  const res = await deliver(w, "payment.succeeded", p);
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).result, "recorded");
  const inv = w.row("invoices", "inv1");
  assert.equal(inv.payments.length, 1);
  assert.deepEqual(inv.payments[0], {
    id: `whop_${p.id}`,
    amount: 100,
    method: "whop_tap",
    note: "",
    paidAt: "2026-11-28T15:00:00Z",
    recordedAt: inv.payments[0].recordedAt,
    recordedBy: { id: "whop", email: null },
    whopPaymentId: p.id,
    tapLinkId: link.id,
    processingFee: 3.09,
    charged: 103.09,
  });
  assert.deepEqual([inv.depositPaid, inv.balanceDue, inv.paymentStatus], [100, 900, "partial"]);
  assert.deepEqual(w.row("invoices_index", "inv1"), { id: "inv1", balanceDue: 900, paymentStatus: "partial", updatedAt: inv.updatedAt });
  assert.equal(w.mail.length, 1);
  const m = w.mail[0];
  assert.equal(m.to, "customer@example.com");
  assert.equal(m.subject, "Payment received — Invoice INV-1001");
  assert.match(m.text, /We received your \$100\.00 payment for invoice INV-1001/);
  assert.match(m.text, /Payment method: Whop \(Tap to Pay\)/);
  assert.match(m.text, /Remaining balance: \$900\.00/);
  assert.match(m.html, /Whop \(Tap to Pay\)/);
  assert.match(m.text, /https:\/\/brushline\.example\/invoice\/inv1\?t=view-secret/);
  assert.equal(w.row("whop_tap_links", `link/${link.id}`).status, "recorded");
  assert.equal(w.notifications().length, 0);
});

test("T13 two partial taps ($400 + $600) pay the invoice in full", async () => {
  const w = world();
  const a = await makeLink(w, { kind: "invoice", id: "inv1", amount: 400 });
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 600 });
  await deliver(w, "payment.succeeded", paymentFor(w, a.link));
  await deliver(w, "payment.succeeded", paymentFor(w, b.link, { paid_at: "2026-11-28T16:00:00Z" }));
  const inv = w.row("invoices", "inv1");
  assert.equal(inv.payments.length, 2);
  assert.deepEqual([inv.depositPaid, inv.balanceDue, inv.paymentStatus, inv.paidAt], [1000, 0, "paid", "2026-11-28T16:00:00Z"]);
  assert.equal(w.mail.at(-1).subject, "Payment received — Invoice INV-1001 paid in full");
});

test("T14 duplicates: same delivery twice, and the same payment under new delivery ids, record once", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  const opts = { id: "msg_same" };
  assert.equal(parse(await deliver(w, "payment.succeeded", p, opts)).result, "recorded");
  assert.equal(parse(await deliver(w, "payment.succeeded", p, opts)).duplicate, true);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "unchanged");
  assert.equal(parse(await deliver(w, "payment.pending", p)).result, "unchanged");
  assert.equal(w.row("invoices", "inv1").payments.length, 1);
  assert.equal(w.mail.length, 1);
  // Saving the invoice in the editor rebuilds it without payments[] (Oscar's save-invoice): a later redelivery is still
  // recognised from the link's own record and doesn't add the tap again.
  const inv = w.row("invoices", "inv1");
  delete inv.payments;
  w.rowsOf("invoices").set("inv1", inv);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "unchanged");
  assert.equal(w.row("invoices", "inv1").payments, undefined);
  assert.equal(w.row("invoices", "inv1").balanceDue, 900);
});

test("T14b crash after the invoice was saved: the retry doesn't add the payment twice", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  await deliver(w, "payment.succeeded", p);
  // Simulate the link record not having been updated (crash between the two writes).
  w.rowsOf("whop_tap_links").set(`link/${link.id}`, link);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  assert.equal(w.row("invoices", "inv1").payments.length, 1);
  assert.equal(w.mail.length, 1);
});

test("T15 out of order: pending/failed events after paid don't undo it; a pending event alone records nothing", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link, { status: "pending", substatus: "pending" });
  assert.equal(parse(await deliver(w, "payment.pending", p)).result, "not_paid");
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  // Whop now says paid; an old "failed" delivery arrives first: the re-read wins.
  w.payments.set(p.id, { ...p, status: "paid", substatus: "succeeded" });
  assert.equal(parse(await deliver(w, "payment.failed", { ...p, status: "open", substatus: "failed" })).result, "recorded");
  assert.equal(parse(await deliver(w, "payment.pending", p)).result, "unchanged");
  assert.equal(w.row("invoices", "inv1").balanceDue, 900);
});

test("T16 paid amount ≠ link total, or edited expected: not recorded, flagged, Oscar notified", async () => {
  const w = world();
  const a = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, a.link, { amount_charged: usd(10200) });
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "flagged");
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 200 });
  const q = paymentFor(w, b.link);
  q.metadata = { ...q.metadata, expected: "100" };
  w.payments.set(q.id, q);
  assert.equal(parse(await deliver(w, "payment.succeeded", q)).result, "flagged");
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  const notes = w.notifications();
  assert.equal(notes.length, 2);
  assert.equal(notes[0].type, "payment");
  assert.equal(notes[0].title, "Tap to Pay payment needs review");
  assert.match(notes[0].detail, /^Jane Customer · INV-1001 · Paid amount doesn't match the link: check it in Whop · \$102\.00$/);
  assert.equal(notes[0].href, "/crm/invoices/edit/inv1");
  assert.match(notes[1].detail, /The link's amount was edited/);
  assert.equal(w.row("whop_tap_links", `link/${a.link.id}`).status, "flagged");
  assert.equal(w.mail.length, 0);
  // Payment in another currency never matches.
  const c = await makeLink(w, { kind: "invoice", id: "inv1", amount: 300 });
  const eur = paymentFor(w, c.link, { amount_charged: { amount: (c.link.totalCents / 100).toFixed(2), currency: "eur" }, usd_total: usd(c.link.totalCents + 1000), total: null });
  assert.equal(parse(await deliver(w, "payment.succeeded", eur)).result, "flagged");
});

test("T17 balance went down after the link was made: over-balance tap flagged for refund", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 1000 });
  // Oscar records a $50 check by hand meanwhile.
  const rec = await w.fn("record-invoice-payment.js")(post({ invoiceId: "inv1", amount: 50, method: "check" }), auth);
  assert.equal(rec.statusCode, 200);
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "flagged");
  const inv = w.row("invoices", "inv1");
  assert.equal(inv.payments.length, 1);
  assert.equal(inv.balanceDue, 950);
  assert.equal(w.notifications()[0].detail, "Jane Customer · INV-1001 · More than the invoice balance: refund this payment in Whop · $1027.11");
});

test("T18 invoice already paid in full (edited total or other payment): flagged", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const inv = w.row("invoices", "inv1");
  w.rowsOf("invoices").set("inv1", { ...inv, depositPaid: 1000, balanceDue: 0, paymentStatus: "paid" });
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "flagged");
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  assert.match(w.notifications()[0].detail, /More than the invoice balance/);
});

test("T18b invoice edited to a smaller total that still covers the tap: recorded against the new balance", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const inv = w.row("invoices", "inv1");
  w.rowsOf("invoices").set("inv1", { ...inv, grandTotal: 500, balanceDue: 500 });
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "recorded");
  assert.deepEqual([w.row("invoices", "inv1").balanceDue, w.row("invoices", "inv1").paymentStatus], [400, "partial"]);
});

test("T19 invoice deleted between link and tap: 200, flagged, Oscar notified", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  w.rowsOf("invoices").delete("inv1");
  const res = await deliver(w, "payment.succeeded", paymentFor(w, link));
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).result, "flagged");
  assert.match(w.notifications()[0].detail, /The invoice was deleted/);
  assert.equal(w.row("invoices", "inv1"), null);
});

test("T20 metadata edited to point at another invoice: neither invoice changes, flagged", async () => {
  const w = world({ invoices: [baseInvoice(), baseInvoice({ id: "inv2", invoiceNumber: "INV-1002" })] });
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  p.metadata = { ...p.metadata, invoiceId: "inv2" };
  w.payments.set(p.id, p);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "flagged");
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  assert.equal(w.row("invoices", "inv2").payments.length, 0);
  assert.match(w.notifications()[0].detail, /edited to point at another document/);
  // Type swapped to the quote type on an invoice link: flagged too.
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 200 });
  const q = paymentFor(w, b.link);
  q.metadata = { ...q.metadata, type: "quote_deposit_tap" };
  w.payments.set(q.id, q);
  assert.equal(parse(await deliver(w, "payment.succeeded", q)).result, "flagged");
});

test("T21/T22 tap metadata on a plan we never made: unmatched, alert, nothing recorded; unrelated sales ignored", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link, { variant_id: "plan_someone_else" });
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "unmatched");
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  assert.equal(w.notifications().length, 1);
  assert.match(w.notifications()[0].detail, /No Brushline Tap to Pay link matches this payment/);
  // Unknown tap id but the right plan: the plan decides, recorded.
  const q = paymentFor(w, link);
  q.metadata = { ...q.metadata, tap: "ttp_forged" };
  w.payments.set(q.id, q);
  assert.equal(parse(await deliver(w, "payment.succeeded", q)).result, "recorded");
  // An ordinary Whop sale (no metadata, plan we don't know) is ignored without a Whop call or a stored delivery.
  const before = w.calls.length;
  const other = { id: "pay_other", status: "paid", variant_id: "plan_course", metadata: null };
  const res = await deliver(w, "payment.succeeded", other, { id: "msg_other" });
  assert.equal(parse(res).ignored, true);
  assert.equal(w.calls.length, before);
  assert.equal(w.row("whop_webhook_events", "msg_other"), null);
});

test("T23 non-paid statuses record nothing and keep the last status on the link", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const cases = [
    ["payment.pending", { status: "open", substatus: "incomplete" }],
    ["payment.pending", { status: "pending", substatus: "pending" }],
    ["payment.failed", { status: "open", substatus: "failed", decline_code: "card_declined" }],
    ["payment.canceled", { status: "void", substatus: "canceled" }],
    ["payment.failed", { status: "uncollectible", substatus: "uncollectible" }],
    ["payment.pending", { status: "authorized", substatus: "requires_capture" }],
  ];
  for (const [type, over] of cases) {
    const p = paymentFor(w, link, over);
    assert.equal(parse(await deliver(w, type, p)).result, "not_paid", JSON.stringify(over));
  }
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  const stored = w.row("whop_tap_links", `link/${link.id}`);
  assert.equal(stored.payments.length, cases.length);
  assert.equal(stored.status, "open");
  assert.equal(w.notifications().length, 0);
  // A declined attempt then a successful tap on the same link: recorded.
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "recorded");
  // A payment.succeeded event whose re-read says it isn't paid yet is not trusted.
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 200 });
  const p = paymentFor(w, b.link, { status: "open", substatus: "incomplete" });
  assert.equal(parse(await deliver(w, "payment.succeeded", { ...p, status: "paid", substatus: "succeeded" })).result, "not_paid");
});

test("T24 browser payment of a tap link (no metadata): recorded by plan id, labelled Whop, same checks", async () => {
  const w = world();
  const a = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, a.link, {}, { tap: false });
  assert.equal(p.metadata, null);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  const row = w.row("invoices", "inv1").payments[0];
  assert.equal(row.method, "whop");
  assert.equal(row.note, "Paid online through the Tap to Pay link");
  assert.match(w.mail[0].text, /Payment method: Whop\n/);
  // Same checks: a browser payment over the balance is flagged.
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 900 });
  const inv = w.row("invoices", "inv1");
  w.rowsOf("invoices").set("inv1", { ...inv, balanceDue: 100, depositPaid: 900 });
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, b.link, {}, { tap: false }))).result, "flagged");
});

test("T24b same link paid twice (tap twice, or tap + browser): second one flagged for refund", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "recorded");
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "flagged");
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link, {}, { tap: false }))).result, "flagged");
  assert.equal(w.row("invoices", "inv1").payments.length, 1);
  assert.equal(w.row("invoices", "inv1").balanceDue, 900);
  assert.equal(w.notifications().length, 2);
  assert.match(w.notifications()[0].detail, /This Tap to Pay link was already paid/);
  assert.equal(w.row("whop_tap_links", `link/${link.id}`).status, "recorded");
});

test("T26 Whop re-read fails: event data used; Resend down: still recorded, no customer data in logs", async () => {
  const w = world({ whop: { "GET /payments/:id": () => ({ status: 503, body: { error: { message: "down" } } }) } });
  w.failMail.on = true;
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  const res = await deliver(w, "payment.succeeded", p);
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).result, "recorded");
  assert.equal(w.row("invoices", "inv1").payments.length, 1);
  const logged = JSON.stringify(w.logs);
  for (const secret of ["customer@example.com", "Jane Customer", "apik_test", SECRET, "view-secret"]) assert.ok(!logged.includes(secret), secret);
});

test("T26b bad signature: 401, nothing written", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const ev = signed(whEvent("payment.succeeded", paymentFor(w, link)));
  ev.headers["Webhook-Signature"] = "v1,AAAA";
  assert.equal((await w.fn("whop-webhook.js")(ev)).statusCode, 401);
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
});

// ======================= webhook: quote_deposit_tap =======================

test("T27 deposit tap: quote paid by tap, amounts from the server link; invoice from it shows Whop (Tap to Pay)", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  const p = paymentFor(w, link);
  p.metadata = { ...p.metadata, deposit: "1.00", fee: "0.01" }; // editable values never used
  w.payments.set(p.id, p);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  const q = w.row("quotes", "q1");
  assert.deepEqual(
    [q.depositPaid, q.depositStatus, q.depositMethod, q.depositAmount, q.depositProcessingFee, q.depositStripeChargeTotal, q.depositWhopPaymentId],
    [true, "paid", "tap", 400, 11.09, 411.09, p.id]
  );
  assert.equal(w.row("quotes_index", "q1").depositPaid, true);
  const inv = await w.fn("create-invoice-from-quote.js")(post({ quoteId: "q1" }), auth);
  assert.equal(inv.statusCode, 200, inv.body);
  const created = w.row("invoices", parse(inv).id);
  assert.equal(created.payments[0].method, "whop_tap");
  assert.equal(created.payments[0].amount, 400);
  // A browser payment of a deposit tap link is a card deposit.
  const w2 = world();
  const r2 = await makeLink(w2, { kind: "quote", id: "q1" });
  await deliver(w2, "payment.succeeded", paymentFor(w2, r2.link, {}, { tap: false }));
  assert.equal(w2.row("quotes", "q1").depositMethod, "card");
});

test("T28 deposit already paid online when the tap lands: kept for refund, not double counted, Oscar notified", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  const q = w.row("quotes", "q1");
  w.rowsOf("quotes").set("q1", { ...q, depositPaid: true, depositStatus: "paid", depositMethod: "card", depositWhopPaymentId: "pay_online", depositAmount: 400 });
  const p = paymentFor(w, link);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "flagged");
  const after = w.row("quotes", "q1");
  assert.equal(after.depositWhopPaymentId, "pay_online");
  assert.equal(after.depositExtraPayments.length, 1);
  assert.equal(after.depositExtraPayments[0].paymentId, p.id);
  assert.equal(after.depositExtraPayments[0].method, "tap");
  assert.match(w.notifications()[0].detail, /^Jane Customer · EST-100 · The deposit was already paid: refund this payment in Whop · \$411\.09$/);
  assert.equal(w.notifications()[0].href, "/crm/estimates/find");
  assert.equal(w.notifications().length, 1, "one alert for the extra tap, not two");
});

test("T29 Bank ACH clearing, then tap: tap pays the deposit; the ACH succeeding later is flagged as extra", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  const q = w.row("quotes", "q1");
  w.rowsOf("quotes").set("q1", { ...q, depositStatus: "processing", depositMethod: "ach", depositPendingPaymentId: "pay_ach" });
  await deliver(w, "payment.succeeded", paymentFor(w, link));
  assert.deepEqual([w.row("quotes", "q1").depositStatus, w.row("quotes", "q1").depositMethod], ["paid", "tap"]);
  const ach = { id: "pay_ach", status: "paid", substatus: "succeeded", payment_method_type: "us_bank_account", amount_charged: usd(40500), metadata: { quoteId: "q1", type: "quote_deposit", method: "ach", deposit: "400.00", fee: "5.00" } };
  w.payments.set("pay_ach", ach);
  await deliver(w, "payment.succeeded", ach);
  const after = w.row("quotes", "q1");
  assert.equal(after.depositMethod, "tap");
  assert.equal(after.depositExtraPayments[0].paymentId, "pay_ach");
});

test("T30 deposit tap: wrong amount or quote deleted → flagged, quote unchanged", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link, { amount_charged: usd(100) }))).result, "flagged");
  assert.equal(w.row("quotes", "q1").depositPaid, undefined);
  w.rowsOf("quotes").delete("q1");
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "flagged");
  assert.match(w.notifications()[1].detail, /The quote was deleted/);
});

test("T25 online deposit payments still go through the deposit path untouched", async () => {
  // The quote's own card checkout, as create-deposit-checkout stores it.
  const card = { id: "ch_card", variantId: "plan_card", depositCents: 40000, feeCents: 1109, totalCents: 41109, environment: "sandbox", accountId: "biz_test123" };
  const w = world({ quotes: [baseQuote({ depositCheckouts: { card } })] });
  const p = { id: "pay_dep", status: "paid", substatus: "succeeded", payment_method_type: "card", variant_id: "plan_card", amount_charged: usd(41109), total: usd(41109), metadata: { quoteId: "q1", type: "quote_deposit", method: "card", deposit: "400.00", fee: "11.09" } };
  w.payments.set(p.id, p);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "updated");
  assert.equal(w.row("quotes", "q1").depositMethod, "card");
  assert.equal(w.row("quotes", "q1").depositPaid, true);
  assert.equal(w.links().length, 0);
  // Deposit metadata on a plan the quote never had: not the deposit (review), and not a Tap to Pay link either.
  const w2 = world();
  w2.payments.set(p.id, p);
  assert.equal(parse(await deliver(w2, "payment.succeeded", p)).result, "updated");
  assert.notEqual(w2.row("quotes", "q1").depositPaid, true);
  assert.equal(w2.row("quotes", "q1").depositReviewPayments[0].code, "unknown_checkout");
});

// ======================= shared invoice payment code (record-invoice-payment after the refactor) =======================

test("record-invoice-payment: unchanged behaviour on the shared code, balances in whole cents", async () => {
  const w = world({ invoices: [baseInvoice({ grandTotal: 0.3, balanceDue: 0.3 })] });
  const h = w.fn("record-invoice-payment.js");
  assert.equal((await h(post({ invoiceId: "inv1", amount: 0.1, method: "zelle" }), {})).statusCode, 401);
  assert.equal((await h(post({ invoiceId: "inv1", amount: 0.31, method: "zelle" }), auth)).statusCode, 400);
  assert.equal((await h(post({ invoiceId: "inv1", amount: 0.1, method: "whop_tap" }), auth)).statusCode, 400, "whop_tap is webhook-only");
  const a = parse(await h(post({ invoiceId: "inv1", amount: 0.1, method: "zelle" }), auth));
  assert.equal(a.balanceDue, 0.2);
  const b = parse(await h(post({ invoiceId: "inv1", amount: 0.2, method: "cash" }), auth));
  assert.deepEqual([b.depositPaid, b.balanceDue, b.paymentStatus, b.emailSent], [0.3, 0, "paid", true]);
  assert.equal(w.row("invoices_index", "inv1").paymentStatus, "paid");
  assert.match(w.mail[1].text, /Payment method: Cash/);
});

test("Whop plan titles stay within 30 characters for real invoice and quote numbers", async () => {
  const w = world({
    invoices: [baseInvoice({ id: "real", invoiceNumber: "INV-20261128-4821" })],
    quotes: [baseQuote({ id: "realq", quoteNumber: "EST-112826-6722" })],
  });
  await makeLink(w, { kind: "invoice", id: "real", amount: 10 });
  await makeLink(w, { kind: "quote", id: "realq" });
  const [inv, dep] = w.calls.map((c) => c.body.variant);
  assert.equal(inv.title, "Tap to Pay INV-20261128-4821");
  assert.equal(dep.title, "Tap deposit EST-112826-6722");
  for (const t of [inv.title, dep.title]) assert.ok(t.length <= 30, `${t} (${t.length})`);
  assert.match(inv.description, /^Invoice INV-20261128-4821: invoice payment \$10\.00 \+ Card processing fee \$0\.68$/);
  assert.match(dep.description, /^Quote EST-112826-6722: deposit \$400\.00/);
});

// ======================= tipped / taxed taps (Whop "Ask for a tip", tax on top) =======================
test("tipped tap: recorded at the link amount, the tip stored apart (base = Whop subtotal)", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  // $103.09 link + $15.00 tip: subtotal is the plan price, total/amount_charged include the tip.
  const p = paymentFor(w, link, { subtotal: usd(10309), total: usd(11809), amount_charged: usd(11809) });
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  const inv = w.row("invoices", "inv1");
  assert.equal(inv.payments.length, 1);
  const row = inv.payments[0];
  assert.equal(row.amount, 100);
  assert.equal(row.method, "whop_tap");
  assert.equal(row.processingFee, 3.09);
  assert.equal(row.charged, 118.09);
  assert.equal(row.tip, 15);
  assert.equal(row.tax, undefined);
  assert.equal(inv.balanceDue, 900);
  const stored = w.row("whop_tap_links", `link/${link.id}`).payments.find((x) => x.paymentId === p.id);
  assert.deepEqual([stored.chargedCents, stored.tipCents, stored.taxCents], [11809, 1500, 0]);
});

test("taxed tap: exclusive tax stored as tax; no base from Whop: a charge above the link counts, the extra is the tip", async () => {
  const w = world();
  const a = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const taxed = paymentFor(w, a.link, { subtotal: usd(10309), tax_behavior: "exclusive", tax_amount: usd(722), total: usd(11031), amount_charged: usd(11031) });
  assert.equal(parse(await deliver(w, "payment.succeeded", taxed)).result, "recorded");
  const r1 = w.row("invoices", "inv1").payments[0];
  assert.deepEqual([r1.amount, r1.tax, r1.tip, r1.charged], [100, 7.22, undefined, 110.31]);
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 200 });
  const noBase = paymentFor(w, b.link, { subtotal: undefined, total: undefined, amount_charged: usd(b.link.totalCents + 500) });
  assert.equal(parse(await deliver(w, "payment.succeeded", noBase)).result, "recorded");
  const r2 = w.row("invoices", "inv1").payments[1];
  assert.deepEqual([r2.amount, r2.tip], [200, 5]);
});

test("under-paid or discounted tap is never recorded (review), even when Whop's base matches", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const under = paymentFor(w, link, { subtotal: usd(10309), total: usd(10309), amount_charged: usd(9000) });
  assert.equal(parse(await deliver(w, "payment.succeeded", under)).result, "flagged");
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 200 });
  const promo = paymentFor(w, b.link, { promo_code_id: "promo_x", subtotal: usd(b.link.totalCents), total: usd(b.link.totalCents - 1000), amount_charged: usd(b.link.totalCents - 1000) });
  assert.equal(parse(await deliver(w, "payment.succeeded", promo)).result, "flagged");
  const c = await makeLink(w, { kind: "invoice", id: "inv1", amount: 300 });
  const lessNoBase = paymentFor(w, c.link, { subtotal: undefined, total: undefined, amount_charged: usd(c.link.totalCents - 1) });
  assert.equal(parse(await deliver(w, "payment.succeeded", lessNoBase)).result, "flagged");
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
});

test("tipped deposit tap: deposit = link amount, tip and charged total stored on the quote", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  const p = paymentFor(w, link, { subtotal: usd(link.totalCents), total: usd(link.totalCents + 2000), amount_charged: usd(link.totalCents + 2000) });
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  const q = w.row("quotes", "q1");
  assert.equal(q.depositPaid, true);
  assert.equal(q.depositAmount, link.amountCents / 100);
  assert.equal(q.depositStripeChargeTotal, link.totalCents / 100);
  assert.equal(q.depositTip, 20);
  assert.equal(q.depositChargedTotal, (link.totalCents + 2000) / 100);
});

test("race: a tap recorded while Oscar's Record Payment is saving is kept (conditional write, re-applied)", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const tap = paymentFor(w, link);
  let raced = false;
  w.hooks.afterRead = async (store, id) => {
    if (store !== "invoices" || raced) return;
    raced = true;
    // The tap's webhook lands right after Record Payment read the invoice.
    assert.equal(parse(await deliver(w, "payment.succeeded", tap)).result, "recorded");
  };
  const res = await w.fn("record-invoice-payment.js")(post({ invoiceId: "inv1", amount: 50, method: "check" }), auth);
  assert.equal(res.statusCode, 200);
  assert.ok(raced);
  const inv = w.row("invoices", "inv1");
  assert.deepEqual(inv.payments.map((p) => [p.method, p.amount]).sort(), [["check", 50], ["whop_tap", 100]]);
  assert.equal(inv.balanceDue, 850);
  assert.equal(parse(res).balanceDue, 850);
  assert.equal(w.row("invoices_index", "inv1").balanceDue, 850);
});

test("race: when the tap uses up the balance meanwhile, Record Payment is refused instead of over-paying", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1" });
  const tap = paymentFor(w, link);
  let raced = false;
  w.hooks.afterRead = async (store) => {
    if (store !== "invoices" || raced) return;
    raced = true;
    await deliver(w, "payment.succeeded", tap);
  };
  const res = await w.fn("record-invoice-payment.js")(post({ invoiceId: "inv1", amount: 50, method: "check" }), auth);
  assert.equal(res.statusCode, 400);
  assert.match(parse(res).error, /exceeds remaining balance of 0\.00/);
  assert.deepEqual(w.row("invoices", "inv1").payments.map((p) => p.method), ["whop_tap"]);
});

// ======================= invoice editor: re-read after a tap / on focus =======================
test("editor refresh: a paid invoice replaces a clean form; with unsaved edits it only shows the note", () => {
  const { refreshDecision, paymentSignature, PAID_WHILE_OPEN_NOTE } = require("../src/utils/invoiceRefresh");
  const open = { id: "inv1", balanceDue: 1000, paymentStatus: "unpaid", payments: [], notes: "typed" };
  const sameAgain = { ...open, notes: "server copy" };
  const tapped = { ...open, balanceDue: 900, paymentStatus: "partial", payments: [{ id: "whop_pay_1", amount: 100, method: "whop_tap" }] };
  assert.equal(refreshDecision(open, sameAgain, false), "keep", "nothing paid: the form is left alone");
  assert.equal(refreshDecision(open, sameAgain, true), "keep");
  assert.equal(refreshDecision(open, tapped, false), "replace");
  assert.equal(refreshDecision(open, tapped, true), "note");
  assert.equal(refreshDecision(open, null, false), "keep");
  assert.notEqual(paymentSignature(open), paymentSignature({ ...open, balanceDue: 999 }));
  assert.equal(PAID_WHILE_OPEN_NOTE, "This invoice was paid while open — reload to see it.");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/Pages/Invoices/InvoiceEditor.jsx"), "utf8");
  assert.match(src, /addEventListener\("focus"/);
  assert.match(src, /addEventListener\("visibilitychange"/);
  assert.match(src, /setTapOpen\(false\);\s*refreshInvoice\(\);/, "closing the Tap to Pay modal re-reads the invoice");
});

test("deposit method is 'tap' everywhere a tapped deposit payment is stored", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  assert.equal(parse(await deliver(w, "payment.succeeded", paymentFor(w, link))).result, "recorded");
  assert.equal(w.row("quotes", "q1").depositMethod, "tap");
  // The shared reader: a card_present payment without our metadata still reads as tap.
  const { applyDepositPayment } = require("../netlify/functions/_quote-deposit");
  const quote = { id: "q9", depositCheckouts: { card: { id: "ch_x", variantId: "plan_x", depositCents: 10000, feeCents: 309, totalCents: 10309 } } };
  const pay = { id: "pay_x", status: "paid", substatus: "succeeded", variant_id: "plan_x", checkout_surface: "card_present", payment_method_type: "card_present", subtotal: { amount: "103.09", currency: "usd" }, total: { amount: "103.09", currency: "usd" }, amount_charged: { amount: "103.09", currency: "usd" }, metadata: { type: "quote_deposit", quoteId: "q9" } };
  const paid = applyDepositPayment(quote, pay, "2026-11-28T00:00:00Z");
  assert.equal(paid.depositMethod, "tap");
  const extra = applyDepositPayment(paid, { ...pay, id: "pay_y" }, "2026-11-28T00:00:00Z");
  assert.equal(extra.depositExtraPayments[0].method, "tap");
  const refunded = applyDepositPayment(paid, { ...pay, substatus: "refunded" }, "2026-11-28T00:00:00Z");
  assert.equal(refunded.depositRefunds[0].method, "tap");
  const reviewed = applyDepositPayment(quote, { ...pay, id: "pay_z", subtotal: { amount: "1.00", currency: "usd" } }, "2026-11-28T00:00:00Z");
  assert.equal(reviewed.depositReviewPayments[0].method, "tap");
  // Invoices keep their own label for it.
  const inv = w.fn("create-invoice-from-quote.js");
  const res = parse(await inv(post({ quoteId: "q1" }), auth));
  assert.equal(w.row("invoices", res.id).payments[0].method, "whop_tap");
});

test("webhook: a slow receipt email doesn't hold the reply (tap recorded, answered inside Whop's 5 s)", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  w.failMail.slowMs = 3000;
  const started = Date.now();
  const res = parse(await deliver(w, "payment.succeeded", paymentFor(w, link)));
  const took = Date.now() - started;
  assert.equal(res.result, "recorded");
  assert.ok(took < 2000, `took ${took} ms`);
  assert.equal(w.row("invoices", "inv1").payments.length, 1);
  assert.ok(w.logs.some((l) => /tap receipt not sent/.test(String(l[0])) && /took too long/.test(JSON.stringify(l[1]))));
  await new Promise((r) => setTimeout(r, 3100)); // let the slow send finish before the next test
});

// ======================= refunds of Tap to Pay payments =======================
// refund.created / refund.updated, in the legacy shape (payment with metadata) or the current one (payment_id only).
const refundOf = (p, shape = "legacy") => (shape === "legacy"
  ? { id: "rf_" + p.id, amount: 1, currency: "usd", status: "succeeded", payment: { id: p.id, metadata: p.metadata || {}, plan: { id: p.variant_id } } }
  : { id: "rf_" + p.id, payment_id: p.id, status: "succeeded", metadata: null });
const refunded = (w, p, over) => {
  const r = { ...p, ...over };
  w.payments.set(p.id, r);
  return r;
};

test("invoice tap refunded: payment row stays, Oscar alerted once with invoice number + amount (either payload shape)", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  refunded(w, p, { substatus: "refunded", refunded_amount: usd(10309), refunded_at: "2026-11-29T09:00:00Z" });
  assert.equal(parse(await deliver(w, "refund.created", refundOf(p))).result, "refund_invoice");
  assert.equal(parse(await deliver(w, "refund.updated", refundOf(p, "current"))).result, "refund_invoice");
  const inv = w.row("invoices", "inv1");
  assert.equal(inv.payments.length, 1, "invoices are manual: the row stays");
  assert.equal(inv.balanceDue, 900);
  const alerts = w.notifications().filter((n) => n.title === "Tap to Pay payment refunded — update the invoice");
  assert.equal(alerts.length, 1, "idempotent");
  // A re-sent refund writes no alert at all (no reliance on the notification store's dedupe).
  w.rowsOf("crm_notification_events").clear();
  assert.equal(parse(await deliver(w, "refund.updated", refundOf(p))).result, "refund_invoice");
  assert.equal(w.notifications().length, 0, "no alert written for an already-noted refund");
  assert.equal(alerts[0].detail, "Jane Customer · INV-1001 · Refunded in Whop $103.09 · recorded $100.00");
  assert.equal(alerts[0].href, "/crm/invoices/edit/inv1");
  assert.equal(alerts[0].type, "payment");
  const entry = w.row("whop_tap_links", `link/${link.id}`).payments.find((x) => x.paymentId === p.id);
  assert.deepEqual([entry.refund, entry.refundedCents], ["refunded", 10309]);
});

test("browser payment of a tap link refunded (no metadata), partial then full: one alert each", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link, {}, { tap: false });
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  refunded(w, p, { substatus: "partially_refunded", refunded_amount: usd(5000) });
  assert.equal(parse(await deliver(w, "refund.created", refundOf(p, "current"))).result, "refund_invoice");
  refunded(w, p, { substatus: "refunded", refunded_amount: usd(10309) });
  assert.equal(parse(await deliver(w, "refund.created", refundOf(p))).result, "refund_invoice");
  const details = w.notifications().filter((n) => /Tap to Pay payment refunded/.test(n.title)).map((n) => n.detail).sort();
  assert.deepEqual(details, ["Jane Customer · INV-1001 · Partly refunded in Whop $50.00 · recorded $100.00", "Jane Customer · INV-1001 · Refunded in Whop $103.09 · recorded $100.00"]);
});

test("deposit tap refunded: the deposit is un-marked like an online deposit, Oscar alerted once", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "quote", id: "q1" });
  const p = paymentFor(w, link);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  assert.equal(w.row("quotes", "q1").depositPaid, true);
  refunded(w, p, { substatus: "refunded", refunded_amount: usd(link.totalCents) });
  assert.equal(parse(await deliver(w, "refund.created", refundOf(p))).result, "refund_deposit");
  await deliver(w, "refund.updated", refundOf(p));
  const q = w.row("quotes", "q1");
  assert.equal(q.depositPaid, false);
  assert.equal(q.depositStatus, "refunded");
  assert.equal(q.depositRefunds[0].method, "tap");
  assert.equal(w.row("quotes_index", "q1").depositStatus, "refunded");
  assert.equal(w.notifications().filter((n) => n.title === "Deposit refunded").length, 1);
});

test("refund of a flagged tap is only noted; refunds of payments on no link are ignored", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const wrong = paymentFor(w, link, { amount_charged: usd(500), total: usd(500) });
  assert.equal(parse(await deliver(w, "payment.succeeded", wrong)).result, "flagged");
  const before = w.notifications().length;
  refunded(w, wrong, { substatus: "refunded", refunded_amount: usd(500) });
  assert.equal(parse(await deliver(w, "refund.created", refundOf(wrong))).result, "refund_noted");
  assert.equal(w.notifications().length, before);
  assert.equal(w.row("invoices", "inv1").payments.length, 0);
  const stranger = { id: "pay_stranger", status: "paid", substatus: "refunded", variant_id: "plan_nobody", metadata: {} };
  w.payments.set(stranger.id, stranger);
  assert.equal(parse(await deliver(w, "refund.created", refundOf(stranger))).ignored, true);
  const other = { id: "pay_other", metadata: { type: "something_else" } };
  assert.equal(parse(await deliver(w, "refund.created", { id: "rf_o", payment: other })).ignored, true);
});

// ======================= other invoice writes never erase a tap =======================
test("race: the customer viewing the invoice while a tap lands keeps the tap (viewedAt still saved)", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const tap = paymentFor(w, link);
  let raced = false;
  w.hooks.afterRead = async (store) => {
    if (store !== "invoices" || raced) return;
    raced = true;
    assert.equal(parse(await deliver(w, "payment.succeeded", tap)).result, "recorded");
  };
  const res = await w.fn("get-public-invoice.js")({ httpMethod: "GET", queryStringParameters: { id: "inv1", t: "view-secret" } });
  assert.equal(res.statusCode, 200);
  assert.ok(raced);
  const inv = w.row("invoices", "inv1");
  assert.deepEqual(inv.payments.map((p) => p.method), ["whop_tap"]);
  assert.equal(inv.balanceDue, 900);
  assert.equal(inv.viewedBy, "customer");
  assert.ok(inv.viewedAt);
});

test("race: sending the invoice while a tap lands keeps the tap; status follows the latest copy", async () => {
  // The PDF library can't run inside this sandbox; the PDF itself isn't what's tested here.
  const w = world({ stubs: { "./_invoice-pdf": { buildInvoicePdfBase64: async () => "cGRm" } } });
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const tap = paymentFor(w, link);
  let raced = false;
  w.hooks.afterRead = async (store) => {
    if (store !== "invoices" || raced) return;
    raced = true;
    assert.equal(parse(await deliver(w, "payment.succeeded", tap)).result, "recorded");
  };
  const res = await w.fn("send-invoice-email.js")(post({ invoiceId: "inv1" }), auth);
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(raced);
  const inv = w.row("invoices", "inv1");
  assert.deepEqual(inv.payments.map((p) => p.method), ["whop_tap"]);
  assert.equal(inv.paymentStatus, "partial");
  assert.ok(inv.sentAt);
  assert.equal(w.row("invoices_index", "inv1").paymentStatus, "partial");
});

test("tap refund says succeeded but Whop still reads the payment as paid: 503, not marked handled, recorded on retry", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const p = paymentFor(w, link);
  assert.equal(parse(await deliver(w, "payment.succeeded", p)).result, "recorded");
  const req = signed(whEvent("refund.created", refundOf(p)), { id: "msg_tap_early" });
  const early = await w.fn("whop-webhook.js")(req);
  assert.equal(early.statusCode, 503);
  assert.equal(w.rowsOf("whop_webhook_events").has("msg_tap_early"), false, "delivery not marked handled");
  assert.equal(w.notifications().filter((n) => /Tap to Pay payment refunded/.test(n.title)).length, 0);
  refunded(w, p, { substatus: "refunded", refunded_amount: usd(10309) });
  assert.equal(parse(await w.fn("whop-webhook.js")(req)).result, "refund_invoice");
  assert.equal(w.notifications().filter((n) => /Tap to Pay payment refunded/.test(n.title)).length, 1);
});

test("a stored Tap to Pay link is reused only in the same Whop environment and account", async () => {
  const w = world();
  const a = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  assert.deepEqual([a.link.environment, a.link.accountId], ["sandbox", "biz_test123"]);
  assert.equal((await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 })).reused, true);
  // The same open link recorded under another environment / account (or before accountId was stored): a fresh link.
  for (const change of [{ environment: "production" }, { accountId: "biz_other" }, { accountId: undefined }]) {
    const key = `link/${a.link.id}`;
    w.rowsOf("whop_tap_links").set(key, { ...a.link, ...change });
    const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
    assert.notEqual(b.reused, true, JSON.stringify(change));
    assert.notEqual(b.url, a.url);
    w.rowsOf("whop_tap_links").set(key, a.link);
    w.rowsOf("whop_tap_links").set(`open/invoice/inv1/10000`, { linkId: a.link.id });
  }
});

test("editor save: blocked while the 'paid while open' note shows, and stopped when the invoice was paid since load", () => {
  const { paidSinceLoaded } = require("../src/utils/invoiceRefresh");
  const loaded = { balanceDue: 1000, paymentStatus: "unpaid", payments: [] };
  assert.equal(paidSinceLoaded(loaded, { ...loaded, notes: "server" }), false, "nothing paid: save goes ahead");
  assert.equal(paidSinceLoaded(loaded, { ...loaded, balanceDue: 900, paymentStatus: "partial", payments: [{ id: "whop_pay_1" }] }), true);
  assert.equal(paidSinceLoaded(loaded, null), false);
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/Pages/Invoices/InvoiceEditor.jsx"), "utf8");
  assert.match(src, /onClick=\{handleSave\} disabled=\{saving \|\| paidWhileOpen\}/, "Save is disabled while the note shows");
  const save = src.slice(src.indexOf("const handleSave = async"), src.indexOf("const payload = {", src.indexOf("const handleSave = async")));
  assert.match(save, /if \(paidWhileOpen\) return;/);
  assert.match(save, /paidSinceLoaded\(baselineRef\.current, await fetchInvoice\(\)\)/, "re-fetches right before saving");
  assert.match(save, /setPaidWhileOpen\(true\);\s*return;/);
});

test("editor: save twice in a row on an invoice with payments, the second save is allowed (no false 'paid while open')", async () => {
  const { paidSinceLoaded, refreshDecision } = require("../src/utils/invoiceRefresh");
  // An invoice with a tap and a check on it, as the editor loads it.
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  await deliver(w, "payment.succeeded", paymentFor(w, link));
  await w.fn("record-invoice-payment.js")(post({ invoiceId: "inv1", amount: 50, method: "check" }), auth);
  const getInvoice = async () => parse(await w.fn("get-invoice.js")({ httpMethod: "GET", queryStringParameters: { id: "inv1" }, headers: {} }, auth));
  let baseline = await getInvoice();
  assert.equal(baseline.payments.length, 2);
  // Save 1 (Oscar edits notes): the editor re-reads right before saving, then saves, then re-reads its baseline.
  assert.equal(paidSinceLoaded(baseline, await getInvoice()), false, "first save allowed");
  const form = { ...baseline, notes: "first edit" };
  assert.equal((await w.fn("save-invoice.js")(post(form), auth)).statusCode, 200);
  baseline = await getInvoice();
  // Save 2 right after: allowed, although save-invoice rebuilt the invoice without its payment rows.
  assert.equal(paidSinceLoaded(baseline, await getInvoice()), false, "second save allowed");
  assert.equal((await w.fn("save-invoice.js")(post({ ...form, notes: "second edit" }), auth)).statusCode, 200);
  assert.equal(refreshDecision(baseline, await getInvoice(), true), "keep", "no note on focus either");
  // Even comparing against the editor's pre-save copy (payment rows present), only money counts.
  assert.equal(paidSinceLoaded({ ...form, payments: [{ id: "a" }, { id: "b" }] }, await getInvoice()), false);
  // Money that really changed (a tap landing) still stops the save.
  const b = await makeLink(w, { kind: "invoice", id: "inv1", amount: 50 });
  await deliver(w, "payment.succeeded", paymentFor(w, b.link));
  assert.equal(paidSinceLoaded(baseline, await getInvoice()), true);
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/Pages/Invoices/InvoiceEditor.jsx"), "utf8");
  const save = src.slice(src.indexOf("const handleSave = async"), src.indexOf("if (loading) {"));
  const afterSave = save.slice(save.indexOf("setDirty(false);"));
  assert.ok(afterSave.includes("baselineRef.current = await fetchInvoice();"), "baseline re-read from the server after a save");
});

test("race: link record writes are conditional; an entry written meanwhile (declined attempt) is kept when the tap records", async () => {
  const w = world();
  const { link } = await makeLink(w, { kind: "invoice", id: "inv1", amount: 100 });
  const key = `link/${link.id}`;
  let raced = false;
  w.hooks.afterRead = async (store, id) => {
    if (store !== "whop_tap_links" || id !== key || raced) return;
    raced = true;
    // Another delivery for the same link (a declined attempt) lands between the tap's read and its write.
    const declined = paymentFor(w, link, { id: "pay_declined", status: "open", substatus: "failed", decline_code: "generic_decline" });
    assert.equal(parse(await deliver(w, "payment.failed", declined)).result, "not_paid");
  };
  const tap = paymentFor(w, link);
  assert.equal(parse(await deliver(w, "payment.succeeded", tap)).result, "recorded");
  assert.ok(raced);
  const stored = w.row("whop_tap_links", key);
  assert.deepEqual(stored.payments.map((p) => [p.paymentId, p.result]).sort(), [["pay_declined", "not_paid"], [tap.id, "recorded"]].sort());
  assert.equal(stored.status, "recorded");
  assert.equal(stored.recordedPaymentId, tap.id);
});
