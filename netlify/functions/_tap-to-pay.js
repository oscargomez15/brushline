// Whop Tap to Pay links for invoices and quote deposits (docs.whop.com/payments-and-billing/tap-to-pay).
//
// A Tap to Pay link is a checkout link with `?ttp=1`: on Oscar's iPhone it opens the Whop app on the Tap to Pay screen.
// `metadata[key]=value` on the link is copied onto a tapped payment, but anyone holding the link can edit it, and a
// browser payment of the same link carries none. So the server keeps its own record of every link (store
// `whop_tap_links`), each link gets its own Whop plan, and a payment only counts when it was made on that plan for
// exactly the stored total. The metadata is only a pointer.

const crypto = require("node:crypto");
const { getStore } = require("@netlify/blobs");
const { moneyCents, getPayment } = require("./_whop");
const { recordNotification } = require("./_crm-notifications");
const { paymentOutcome, applyDepositPayment, saveDepositQuote, DEPOSIT_TYPE } = require("./_quote-deposit");
const { invoiceBalanceCents, withPayment, updateInvoiceIndex } = require("./_invoice-payments");
const { sendPaymentReceipt } = require("./_invoice-receipt");

const TAP_TYPES = { invoice: "invoice_tap", quote: "quote_deposit_tap" };
const TAP_TYPE_SET = new Set(Object.values(TAP_TYPES));
const DOC_KEY = { invoice: "invoiceId", quote: "quoteId" };
const MIN_TAP_CENTS = 50;

// Card in person (card_present) plus card and the card wallets for a browser payment of the same link; no financing,
// no bank. Set on the checkout configuration AND on its inline plan: the Tap to Pay link is the plan's own URL.
const TAP_PAYMENT_METHODS = {
  enabled: ["card", "card_present", "apple_pay", "google_pay"],
  disabled: [],
  include_platform_defaults: false,
};

const LINK_STORE = "whop_tap_links";
const linkKey = (id) => `link/${id}`;
const planKey = (planId) => `plan/${planId}`;
const openKey = (kind, docId, amountCents) => `open/${kind}/${docId}/${amountCents}`;

function linkStore(siteID, token) {
  return getStore({ name: LINK_STORE, siteID, token, consistency: "strong" });
}

const newLinkId = () => "ttp_" + crypto.randomBytes(10).toString("hex");

// Whole cents from "12.34" / 12.34; null when it isn't a positive amount with at most 2 decimals.
function parseAmountCents(value) {
  if (value === undefined || value === null || value === "") return null;
  const text = typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return NaN;
  return Math.round(Number(text) * 100);
}

// The Tap to Pay link: Whop's checkout host (sandbox or production, taken from Whop's own purchase_url) + the plan,
// `ttp=1`, then the metadata (keys as in Whop's docs, values URL-encoded).
function buildTapUrl(purchaseUrl, planId, metadata) {
  let origin = "https://whop.com";
  try {
    origin = new URL(purchaseUrl).origin;
  } catch {
    /* keep the production host */
  }
  const params = ["ttp=1", ...Object.entries(metadata).map(([k, v]) => `metadata[${k}]=${encodeURIComponent(String(v))}`)];
  return `${origin}/checkout/${encodeURIComponent(planId)}?${params.join("&")}`;
}

// The plan (variant) id of a checkout configuration or a payment, in any shape Whop has used.
function planIdOf(obj) {
  const direct = obj?.variant_id || obj?.variant?.id || obj?.plan_id || obj?.plan?.id;
  if (direct) return String(direct);
  const m = /\/checkout\/(plan_[A-Za-z0-9]+)/.exec(String(obj?.purchase_url || ""));
  return m ? m[1] : null;
}

// True for a payment taken in person; a browser payment of the link is an online card payment.
function isInPerson(payment) {
  const surface = payment?.checkout_surface;
  if (surface === "card_present" || payment?.payment_method_type === "card_present") return true;
  if (surface) return false;
  // No surface recorded: only Tap to Pay sales carry the link's metadata (Whop docs).
  return TAP_TYPE_SET.has(payment?.metadata?.type);
}

// What the customer paid in USD cents (Whop's amount_charged = total + buyer fees).
function chargedUsdCents(payment) {
  const charged = payment?.amount_charged;
  const inUsd = !charged || typeof charged !== "object" || !charged.currency || charged.currency === "usd";
  return (inUsd ? moneyCents(charged) : null) ?? moneyCents(payment?.usd_total) ?? moneyCents(payment?.total);
}

const money = (cents) => `$${(cents / 100).toFixed(2)}`;

const FLAG_REASONS = {
  link_already_paid: "This Tap to Pay link was already paid: refund this payment in Whop",
  amount_mismatch: "Paid amount doesn't match the link: check it in Whop",
  expected_mismatch: "The link's amount was edited: check this payment in Whop",
  wrong_document: "The link was edited to point at another document: check this payment in Whop",
  invoice_missing: "The invoice was deleted: refund this payment in Whop or record it on another invoice",
  quote_missing: "The quote was deleted: refund this payment in Whop",
  over_balance: "More than the invoice balance: refund this payment in Whop",
  deposit_already_paid: "The deposit was already paid: refund this payment in Whop",
  unmatched: "No Brushline Tap to Pay link matches this payment: check it in Whop",
};

function notificationFor(link, payment, code) {
  const amount = chargedUsdCents(payment);
  const parts = [link?.clientName || "Customer", link?.docNumber || link?.docId || "Unknown document", FLAG_REASONS[code]];
  if (amount != null) parts.push(money(amount));
  return {
    type: "payment",
    title: "Tap to Pay payment needs review",
    detail: parts.join(" · "),
    createdAt: payment?.paid_at || new Date().toISOString(),
    href: link?.kind === "invoice" && link.docId ? `/crm/invoices/edit/${encodeURIComponent(link.docId)}` : "/crm/estimates/find",
  };
}

function withLinkPayment(link, entry, nowIso) {
  const payments = Array.isArray(link.payments) ? link.payments.filter((p) => p.paymentId !== entry.paymentId) : [];
  return { ...link, payments: [...payments, { ...entry, at: nowIso }], updatedAt: nowIso };
}

// Reads a JSON blob with its etag and writes it back only if nobody changed it meanwhile (Oscar recording a payment by
// hand, another webhook). `change(current)` returns the new value, or null to leave it alone.
async function updateWithEtag(store, key, change, attempts = 4) {
  for (let i = 0; i < attempts; i += 1) {
    const found = typeof store.getWithMetadata === "function" ? await store.getWithMetadata(key, { type: "json" }) : null;
    const current = found ? found.data : await store.get(key, { type: "json" });
    const next = await change(current);
    if (!next) return { value: current, changed: false };
    const opts = found?.etag ? { onlyIfMatch: found.etag } : current ? undefined : { onlyIfNew: true };
    const res = await store.setJSON(key, next.value, opts);
    if (!res || res.modified !== false) return { value: next.value, changed: true, extra: next.extra };
  }
  throw new Error("Could not save: the record kept changing");
}

/**
 * Handles a payment webhook for a Tap to Pay link. Returns null when the payment has nothing to do with Tap to Pay
 * (so the webhook ignores it), otherwise a short result: recorded | flagged | not_paid | unchanged | unmatched.
 */
async function handleTapPayment(data, { whop, siteID, token, nowIso = new Date().toISOString(), log = console }) {
  const metaType = data?.metadata?.type;
  const links = linkStore(siteID, token);
  let planId = planIdOf(data);
  let pointer = planId ? await links.get(planKey(planId), { type: "json" }) : null;
  if (!pointer && !TAP_TYPE_SET.has(metaType)) return null;

  // Whop's current view of the payment (falls back to the event's copy if Whop can't be reached).
  let payment = data;
  if (data?.id) {
    try {
      payment = await getPayment(whop, String(data.id));
    } catch (err) {
      log.warn("whop-webhook: tap payment re-read failed, using event data", { status: err?.status || 0 });
    }
  }
  const paymentId = String(payment?.id || "");
  if (!paymentId) return "unchanged";
  const outcome = paymentOutcome(payment);
  const freshPlan = planIdOf(payment);
  if (freshPlan && freshPlan !== planId) {
    planId = freshPlan;
    pointer = await links.get(planKey(planId), { type: "json" });
  }
  const link = pointer?.linkId ? await links.get(linkKey(pointer.linkId), { type: "json" }) : null;

  if (!link) {
    // Tap metadata on a plan we never made (link edited or copied onto another checkout).
    if (outcome === "paid") {
      await recordNotification("tap-unmatched:" + paymentId, notificationFor(null, payment, "unmatched"));
      log.warn("whop-webhook: Tap to Pay payment matches no link", { paymentId });
    }
    return "unmatched";
  }

  const save = (next) => links.setJSON(linkKey(link.id), next);
  const already = (link.payments || []).find((p) => p.paymentId === paymentId);
  if (already && (already.result === "recorded" || already.result === "flagged")) return "unchanged";

  if (outcome !== "paid") {
    // Declined / pending / open: nothing to record. Keep the last status for support.
    if (already && already.status === payment.status && already.substatus === payment.substatus) return "unchanged";
    await save(withLinkPayment(link, { paymentId, result: "not_paid", status: payment.status || null, substatus: payment.substatus || null }, nowIso));
    return "not_paid";
  }

  const flag = async (code) => {
    await save({
      ...withLinkPayment(link, { paymentId, result: "flagged", reason: code, chargedCents: chargedUsdCents(payment) }, nowIso),
      status: link.status === "recorded" ? "recorded" : "flagged",
    });
    await recordNotification(`tap-flag:${paymentId}`, notificationFor(link, payment, code));
    log.warn("whop-webhook: Tap to Pay payment flagged", { paymentId, linkId: link.id, reason: code });
    return "flagged";
  };

  // One payment per link: a second tap (or a tap plus a browser payment) is money to give back.
  if (link.recordedPaymentId && link.recordedPaymentId !== paymentId) return flag("link_already_paid");
  if (chargedUsdCents(payment) !== link.totalCents) return flag("amount_mismatch");

  const meta = payment.metadata || {};
  if (meta.expected !== undefined && meta.expected !== null && String(meta.expected) !== String(link.totalCents)) {
    return flag("expected_mismatch");
  }
  if (meta.type && TAP_TYPE_SET.has(meta.type) && meta.type !== TAP_TYPES[link.kind]) return flag("wrong_document");
  const pointed = meta[DOC_KEY[link.kind]];
  if (pointed !== undefined && pointed !== null && String(pointed) !== String(link.docId)) return flag("wrong_document");

  const inPerson = isInPerson(payment);
  const result = link.kind === "invoice"
    ? await recordOnInvoice(link, payment, { inPerson, siteID, token, nowIso, log })
    : await recordOnQuote(link, payment, { inPerson, siteID, token, nowIso });
  if (result !== "recorded") return flag(result);

  await save({
    ...withLinkPayment(link, { paymentId, result: "recorded", inPerson, chargedCents: link.totalCents }, nowIso),
    status: "recorded",
    recordedPaymentId: paymentId,
  });
  await links.delete?.(openKey(link.kind, link.docId, link.amountCents));
  return "recorded";
}

async function recordOnInvoice(link, payment, { inPerson, siteID, token, nowIso, log }) {
  const invoices = getStore("invoices", { siteID, token });
  const index = getStore("invoices_index", { siteID, token });
  const paymentId = String(payment.id);
  let problem = null;
  let row = null;
  const saved = await updateWithEtag(invoices, link.docId, (invoice) => {
    problem = null;
    if (!invoice) {
      problem = "invoice_missing";
      return null;
    }
    const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
    if (payments.some((p) => p.whopPaymentId === paymentId)) return null; // recorded before a crash: done
    if (link.amountCents > invoiceBalanceCents(invoice)) {
      problem = "over_balance";
      return null;
    }
    row = {
      id: `whop_${paymentId}`,
      amount: link.amountCents / 100,
      method: inPerson ? "whop_tap" : "whop",
      note: inPerson ? "" : "Paid online through the Tap to Pay link",
      paidAt: payment.paid_at || nowIso,
      recordedAt: nowIso,
      recordedBy: { id: "whop", email: null },
      whopPaymentId: paymentId,
      tapLinkId: link.id,
      processingFee: link.feeCents / 100,
      charged: link.totalCents / 100,
    };
    return { value: withPayment(invoice, row, nowIso) };
  });
  if (problem) return problem;
  if (saved.changed) {
    await updateInvoiceIndex(index, saved.value);
    try {
      const receipt = await sendPaymentReceipt(saved.value, row);
      if (!receipt.sent) log.warn("whop-webhook: tap receipt not sent", { paymentId, reason: receipt.reason });
    } catch (err) {
      log.error("whop-webhook: tap recorded, receipt email failed", { paymentId, message: err?.message });
    }
  }
  return "recorded";
}

async function recordOnQuote(link, payment, { inPerson, siteID, token, nowIso }) {
  const quotes = getStore("quotes", { siteID, token });
  const quotesIndex = getStore("quotes_index", { siteID, token });
  const quote = await quotes.get(link.docId, { type: "json" });
  if (!quote) return "quote_missing";
  // The deposit logic reads the amounts from the server's link record, never from the link's editable metadata.
  const asDeposit = {
    ...payment,
    metadata: {
      type: DEPOSIT_TYPE,
      quoteId: link.docId,
      method: inPerson ? "tap" : "card",
      deposit: (link.amountCents / 100).toFixed(2),
      fee: (link.feeCents / 100).toFixed(2),
    },
  };
  const next = applyDepositPayment(quote, asDeposit, nowIso);
  if (!next) return "recorded"; // already this quote's deposit payment
  await saveDepositQuote(quotes, quotesIndex, next);
  const extra = (next.depositExtraPayments || []).length > (quote.depositExtraPayments || []).length;
  return extra ? "deposit_already_paid" : "recorded";
}

module.exports = {
  TAP_TYPES,
  TAP_TYPE_SET,
  DOC_KEY,
  MIN_TAP_CENTS,
  TAP_PAYMENT_METHODS,
  FLAG_REASONS,
  linkStore,
  linkKey,
  planKey,
  openKey,
  newLinkId,
  parseAmountCents,
  buildTapUrl,
  planIdOf,
  isInPerson,
  chargedUsdCents,
  handleTapPayment,
};
