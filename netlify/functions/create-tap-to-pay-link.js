// CRM (Oscar only): makes a Whop Tap to Pay link for an invoice balance (or part of it) or an approved quote's deposit.
// The server decides the amount: the invoice's current balance caps the requested amount, a quote always charges its
// deposit. The card fee is passed to the customer with the same gross-up as online deposits (src/utils/depositFees).
const { getStore } = require("@netlify/blobs");
const { getQuoteNumber } = require("./_quote-number");
const { whopConfig, createCheckoutConfiguration, whopTitle } = require("./_whop");
const { isDepositPaid, depositRequiredFor } = require("./_quote-deposit");
const { invoiceBalanceCents } = require("./_invoice-payments");
const {
  TAP_TYPES,
  DOC_KEY,
  MIN_TAP_CENTS,
  TAP_PAYMENT_METHODS,
  linkStore,
  linkKey,
  planKey,
  openKey,
  newLinkId,
  parseAmountCents,
  buildTapUrl,
  planIdOf,
} = require("./_tap-to-pay");
const { depositCharge } = require("../../src/utils/depositFees");

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

const safeStr = (v) => (v || "").toString().trim();
const money = (cents) => (cents / 100).toFixed(2);

// { error, status } or { doc } describing what is owed: { kind, id, number, clientName, amountCents, label }.
async function loadDocument(kind, id, requested, { siteID, token }) {
  if (kind === "invoice") {
    const invoice = await getStore("invoices", { siteID, token }).get(id, { type: "json" });
    if (!invoice) return { status: 404, error: "Invoice not found" };
    const balanceCents = invoiceBalanceCents(invoice);
    if (balanceCents <= 0) return { status: 400, error: "This invoice is already paid in full." };
    const amountCents = requested == null ? balanceCents : requested;
    if (Number.isNaN(amountCents)) return { status: 400, error: "Enter an amount like 250 or 250.50." };
    if (amountCents < MIN_TAP_CENTS) return { status: 400, error: `The amount must be at least $${money(MIN_TAP_CENTS)}.` };
    if (amountCents > balanceCents) return { status: 400, error: `The amount can't be more than the $${money(balanceCents)} balance.` };
    const number = safeStr(invoice.invoiceNumber) || id;
    return {
      doc: {
        kind,
        id,
        number,
        clientName: safeStr(invoice.clientName || invoice.customer?.fullName),
        amountCents,
        balanceCents,
        title: `Tap to Pay ${number}`,
        what: amountCents === balanceCents ? "Invoice balance" : "Invoice payment",
      },
    };
  }

  const quote = await getStore("quotes", { siteID, token }).get(id, { type: "json" });
  if (!quote) return { status: 404, error: "Quote not found" };
  if (quote.status !== "approved") return { status: 400, error: "The customer must approve this quote first." };
  if (quote.documentType === "change_order" || quote.parentQuoteId) {
    return { status: 400, error: "Change orders don't take a deposit." };
  }
  if (isDepositPaid(quote)) return { status: 400, error: "The deposit is already paid." };
  if (quote.depositStatus === "processing") {
    return { status: 409, error: "A deposit payment is already processing (Bank ACH). Wait for it to clear or fail." };
  }
  const amountCents = Math.round(depositRequiredFor(quote) * 100);
  if (amountCents < MIN_TAP_CENTS) return { status: 400, error: "This quote has no deposit to collect." };
  const number = getQuoteNumber(quote);
  return {
    doc: {
      kind,
      id,
      number,
      clientName: safeStr(quote.clientName || quote.customer?.fullName),
      amountCents,
      balanceCents: amountCents,
      title: `Tap deposit ${number}`,
      what: "Deposit",
    },
  };
}

async function createLink(event, user, { progress = false } = {}) {
  try {
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });


    const whop = whopConfig();
    const siteID = process.env.NETLIFY_SITE_ID;
    const token = process.env.NETLIFY_AUTH_TOKEN;
    const missing = [...whop.missing];
    if (!siteID) missing.push("NETLIFY_SITE_ID");
    if (!token) missing.push("NETLIFY_AUTH_TOKEN");
    if (missing.length) {
      console.error("create-tap-to-pay-link: missing or invalid env", missing);
      return json(500, { error: `Tap to Pay is not set up yet (check ${missing.join(", ")}).` });
    }

    let input;
    try {
      input = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid JSON body" });
    }
    const kind = safeStr(input.kind);
    const id = safeStr(input.id);
    if (!TAP_TYPES[kind]) return json(400, { error: "Unknown document type" });
    if (!id) return json(400, { error: `Missing ${kind} id` });
    const requested = kind === "invoice" ? parseAmountCents(input.amount) : null;

    const found = await loadDocument(kind, id, requested, { siteID, token });
    if (found.error) return json(found.status, { error: found.error });
    const doc = found.doc;
    if (progress) { doc.title = `Progress Payment ${doc.number}`; doc.what = 'Progress payment'; }

    const charge = depositCharge(doc.amountCents / 100, "card");
    const summary = {
      amount: charge.deposit,
      fee: charge.fee,
      total: charge.total,
      balance: doc.balanceCents / 100,
    };
    if (input.preview === true) return json(200, { ok: true, preview: true, ...summary });

    // Same document and amount with an unpaid link already made (double taps on the button): reuse it, only when it was
    // made in the same Whop environment and account (a sandbox link never reaches a production customer).
    const links = linkStore(siteID, token);
    const open = await links.get(openKey(kind, id, doc.amountCents), { type: "json" });
    const existing = open?.linkId ? await links.get(linkKey(open.linkId), { type: "json" }) : null;
    if (
      existing &&
      existing.status === "open" &&
      existing.totalCents === charge.totalCents &&
      !(existing.payments || []).length &&
      existing.environment === whop.environment &&
      existing.accountId === whop.accountId
    ) {
      return json(200, { ok: true, reused: true, url: existing.url, linkId: existing.id, ...summary });
    }

    const linkId = newLinkId();
    const metadata = {
      type: TAP_TYPES[kind],
      [DOC_KEY[kind]]: id,
      tap: linkId,
      expected: String(charge.totalCents),
    };
    const description = `${doc.kind === "invoice" ? `Invoice ${doc.number}` : `Quote ${doc.number}`}: ${doc.what.toLowerCase()} $${money(charge.depositCents)} + Card processing fee $${money(charge.feeCents)}`;
    const config = await createCheckoutConfiguration(
      whop,
      {
        account_id: whop.accountId,
        mode: "payment",
        variant: {
          billing_type: "one_time",
          initial_price: charge.total,
          currency: "usd",
          title: whopTitle(doc.title),
          description,
          visibility: "hidden",
          force_create_new_plan: true,
          payment_method_configuration: TAP_PAYMENT_METHODS,
        },
        payment_method_configuration: TAP_PAYMENT_METHODS,
      },
      `tap-link:${linkId}`
    );

    const planId = planIdOf(config);
    if (!config?.id || !planId) {
      console.error("create-tap-to-pay-link: Whop returned no plan id", { checkoutId: config?.id || null });
      return json(502, { error: "Whop didn't return a checkout link. Please try again." });
    }

    const url = buildTapUrl(config.purchase_url, planId, metadata);
    const now = new Date().toISOString();
    const link = {
      id: linkId,
      kind,
      docId: id,
      docNumber: doc.number,
      clientName: doc.clientName,
      amountCents: charge.depositCents,
      feeCents: charge.feeCents,
      totalCents: charge.totalCents,
      checkoutConfigId: config.id,
      planId,
      url,
      status: "open",
      payments: [],
      createdAt: now,
      createdBy: { id: user.sub || null },
      environment: whop.environment,
      accountId: whop.accountId,
    };
    await links.setJSON(linkKey(linkId), link);
    await links.setJSON(planKey(planId), { linkId });
    await links.setJSON(openKey(kind, id, doc.amountCents), { linkId });

    return json(200, { ok: true, url, linkId, ...summary });
  } catch (err) {
    console.error("create-tap-to-pay-link failed:", { name: err?.name, status: err?.status, message: err?.message });
    const fromWhop = err?.name === "WhopError";
    return json(fromWhop ? 502 : 500, {
      error: fromWhop ? `Whop couldn't create the link (${err.message}). Please try again.` : "Couldn't create the Tap to Pay link. Please try again.",
    });
  }
};

exports.createLink = createLink;
exports.handler = (event, context) => {
  if (event.httpMethod !== 'POST') return Promise.resolve(json(405, { error: 'Method not allowed' }));
  const user = context?.clientContext?.user;
  if (!user) return Promise.resolve(json(401, { error: 'Please log in again.' }));
  return createLink(event, user);
};
