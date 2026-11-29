// Whop Tap to Pay links for invoices and quote deposits (docs.whop.com/payments-and-billing/tap-to-pay).
//
// A Tap to Pay link is a checkout link with `?ttp=1`: on Oscar's iPhone it opens the Whop app on the Tap to Pay screen.
// `metadata[key]=value` on the link is copied onto a tapped payment, but anyone holding the link can edit it, and a
// browser payment of the same link carries none. So the server keeps its own record of every link (store
// `whop_tap_links`), each link gets its own Whop plan, and a payment only counts when it was made on that plan for
// exactly the stored total. The metadata is only a pointer.

const crypto = require("node:crypto");
const { getStore } = require("@netlify/blobs");
const { getPayment, planIdOf, chargedUsdCents, paymentAmounts, moneyCents, WEBHOOK_REQUEST_TIMEOUT_MS } = require("./_whop");
const { updateWithEtag, strongStore } = require("./_blob-update");
const { recordNotification } = require("./_crm-notifications");
const { paymentOutcome, applyDepositPayment, updateDepositQuote, notifyDepositChange, isDepositPaid, DEPOSIT_TYPE } = require("./_quote-deposit");
const { invoiceBalanceCents, withPayment, updateInvoiceIndex } = require("./_invoice-payments");
const { sendPaymentReceipt } = require("./_invoice-receipt");

const TAP_TYPES = { invoice: "invoice_tap", quote: "quote_deposit_tap" };
const TAP_TYPE_SET = new Set(Object.values(TAP_TYPES));
const DOC_KEY = { invoice: "invoiceId", quote: "quoteId" };
const MIN_TAP_CENTS = 50;
// Time the webhook gives the Tap to Pay receipt email (Whop retries a webhook that hasn't answered in 5 s; its own
// Whop read is capped at 3 s).
const RECEIPT_BUDGET_MS = 1200;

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

// True for a payment taken in person; a browser payment of the link is an online card payment.
function isInPerson(payment) {
  const surface = payment?.checkout_surface;
  if (surface === "card_present" || payment?.payment_method_type === "card_present") return true;
  if (surface) return false;
  // No surface recorded: only Tap to Pay sales carry the link's metadata (Whop docs).
  return TAP_TYPE_SET.has(payment?.metadata?.type);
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

/**
 * Did this payment pay the link? A tap can carry a tip (Whop's "Ask for a tip") or tax on top, so the link total is
 * compared with Whop's pre-tax/tip base (`subtotal`, else `total` less exclusive tax); when Whop gives no base, a
 * charge of at least the link total counts. Anything less (or a discount) is not. Returns
 * { ok, chargedCents, tipCents, taxCents }: the link amount is what gets recorded, the extra is kept apart.
 */
function tapAmountCheck(link, payment) {
  const a = paymentAmounts(payment);
  const charged = a.chargedCents;
  // Less than the link was charged (or a discount): under-payment, never recorded.
  if (a.discounted || (charged != null && charged < link.totalCents)) return { ok: false, chargedCents: charged };
  if (a.baseCents != null) {
    if (a.baseCents !== link.totalCents) return { ok: false, chargedCents: charged };
  } else {
    // No base from Whop: only a USD charge of at least the link total counts (in another currency a tip can't be told
    // apart from the exchange rate).
    const ac = payment?.amount_charged;
    const chargedInUsd = ac != null && (typeof ac !== "object" || !ac.currency || ac.currency === "usd");
    if (!chargedInUsd || charged == null || charged < link.totalCents) return { ok: false, chargedCents: charged };
  }
  const extra = charged != null && charged > link.totalCents ? charged - link.totalCents : 0;
  const taxCents = Math.min(extra, a.taxCents || 0);
  return { ok: true, chargedCents: charged ?? link.totalCents, tipCents: extra - taxCents, taxCents };
}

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
      payment = await getPayment(whop, String(data.id), undefined, { timeoutMs: WEBHOOK_REQUEST_TIMEOUT_MS });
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

  // Link record writes go onto the latest stored record with a conditional write (re-read on a conflict), so two
  // events for the same link (a declined then a paid attempt, a refund note) never drop each other's entries.
  const save = (change) => updateWithEtag(links, linkKey(link.id), (current) => (current ? { value: change(current) } : null));
  const already = (link.payments || []).find((p) => p.paymentId === paymentId);
  if (already && (already.result === "recorded" || already.result === "flagged")) return "unchanged";

  if (outcome !== "paid") {
    // Declined / pending / open: nothing to record. Keep the last status for support.
    if (already && already.status === payment.status && already.substatus === payment.substatus) return "unchanged";
    await save((cur) => withLinkPayment(cur, { paymentId, result: "not_paid", status: payment.status || null, substatus: payment.substatus || null }, nowIso));
    return "not_paid";
  }

  const flag = async (code) => {
    await save((cur) => ({
      ...withLinkPayment(cur, { paymentId, result: "flagged", reason: code, chargedCents: chargedUsdCents(payment) }, nowIso),
      status: cur.status === "recorded" ? "recorded" : "flagged",
    }));
    await recordNotification(`tap-flag:${paymentId}`, notificationFor(link, payment, code));
    log.warn("whop-webhook: Tap to Pay payment flagged", { paymentId, linkId: link.id, reason: code });
    return "flagged";
  };

  // One payment per link: a second tap (or a tap plus a browser payment) is money to give back.
  if (link.recordedPaymentId && link.recordedPaymentId !== paymentId) return flag("link_already_paid");
  const amountCheck = tapAmountCheck(link, payment);
  if (!amountCheck.ok) return flag("amount_mismatch");

  const meta = payment.metadata || {};
  if (meta.expected !== undefined && meta.expected !== null && String(meta.expected) !== String(link.totalCents)) {
    return flag("expected_mismatch");
  }
  if (meta.type && TAP_TYPE_SET.has(meta.type) && meta.type !== TAP_TYPES[link.kind]) return flag("wrong_document");
  const pointed = meta[DOC_KEY[link.kind]];
  if (pointed !== undefined && pointed !== null && String(pointed) !== String(link.docId)) return flag("wrong_document");

  const inPerson = isInPerson(payment);
  const result = link.kind === "invoice"
    ? await recordOnInvoice(link, payment, { inPerson, amountCheck, siteID, token, nowIso, log })
    : await recordOnQuote(link, payment, { inPerson, amountCheck, siteID, token, nowIso });
  if (result !== "recorded") return flag(result);

  await save((cur) => ({
    ...withLinkPayment(cur, { paymentId, result: "recorded", inPerson, chargedCents: amountCheck.chargedCents, tipCents: amountCheck.tipCents, taxCents: amountCheck.taxCents }, nowIso),
    status: "recorded",
    recordedPaymentId: paymentId,
  }));
  await links.delete?.(openKey(link.kind, link.docId, link.amountCents));
  return "recorded";
}

// The extra a tap carried above the link (tip, tax) in dollars, as separate fields; nothing when there was none.
const extrasOf = (check, prefix = "") => ({
  ...(check?.tipCents ? { [prefix ? `${prefix}Tip` : "tip"]: check.tipCents / 100 } : {}),
  ...(check?.taxCents ? { [prefix ? `${prefix}Tax` : "tax"]: check.taxCents / 100 } : {}),
});

async function recordOnInvoice(link, payment, { inPerson, amountCheck, siteID, token, nowIso, log }) {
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
      // What the card was charged; the invoice is credited the link amount only, a tip/tax is kept apart.
      charged: (amountCheck?.chargedCents ?? link.totalCents) / 100,
      ...extrasOf(amountCheck),
    };
    return { value: withPayment(invoice, row, nowIso) };
  });
  if (problem) return problem;
  if (saved.changed) {
    await updateInvoiceIndex(index, saved.value);
    try {
      // The webhook answers Whop within 5 s: the receipt gets RECEIPT_BUDGET_MS, the payment is already recorded.
      let timer;
      const receipt = await Promise.race([
        sendPaymentReceipt(saved.value, row),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve({ sent: false, reason: "receipt email took too long" }), RECEIPT_BUDGET_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      if (!receipt.sent) log.warn("whop-webhook: tap receipt not sent", { paymentId, reason: receipt.reason });
    } catch (err) {
      log.error("whop-webhook: tap recorded, receipt email failed", { paymentId, message: err?.message });
    }
  }
  return "recorded";
}

async function recordOnQuote(link, payment, { inPerson, amountCheck, siteID, token, nowIso }) {
  const quotes = strongStore("quotes", siteID, token);
  const quotesIndex = strongStore("quotes_index", siteID, token);
  // The deposit amounts come from the server's link record (already matched on plan and amount), never from the
  // link's editable metadata.
  const asDeposit = {
    ...payment,
    metadata: { type: DEPOSIT_TYPE, quoteId: link.docId, method: inPerson ? "tap" : "card" },
  };
  const verified = { variantId: link.planId || null, depositCents: link.amountCents, feeCents: link.feeCents, totalCents: link.totalCents };
  // Conditional write on the latest quote (a concurrent online payment or return check is never overwritten).
  const saved = await updateDepositQuote(quotes, quotesIndex, link.docId, (current) => {
    const next = applyDepositPayment(current, asDeposit, nowIso, { verified });
    // Paid by this tap: the deposit is the link amount; a tip/tax on top is stored apart.
    if (next && !isDepositPaid(current) && next.depositWhopPaymentId === String(payment.id)) {
      return { ...next, ...extrasOf(amountCheck, "deposit"), ...(amountCheck ? { depositChargedTotal: amountCheck.chargedCents / 100 } : {}) };
    }
    return next;
  });
  if (!saved.previous) return "quote_missing";
  if (!saved.changed) return "recorded"; // already this quote's deposit payment
  const extra = (saved.value.depositExtraPayments || []).length > (saved.previous.depositExtraPayments || []).length;
  // A tap on an already-paid deposit gets the Tap to Pay "needs review" alert (flag below), not a second one.
  if (extra) return "deposit_already_paid";
  await notifyDepositChange(saved.previous, saved.value);
  return "recorded";
}

/**
 * A refund (full or partial) of a payment made on a Tap to Pay link. Returns null when the payment isn't on one of our
 * links, else refund_deposit | refund_invoice | refund_noted | unchanged | retry (refund succeeded, not on the payment yet).
 * - Deposit tap that paid the deposit: un-marked like an online deposit (status "refunded", "Deposit refunded" alert);
 *   a partial refund keeps it and flags it for review.
 * - Invoice tap: the invoice is Oscar's to edit (manual payments), so the payment row stays and Oscar gets one alert,
 *   "Tap to Pay payment refunded — update the invoice", per payment and kind of refund.
 * - A payment that was only flagged (second tap, wrong amount…): its refund is the fix; noted on the link, no alert.
 */
async function handleTapRefund(payment, { siteID, token, refundStatus = null, nowIso = new Date().toISOString() }) {
  const paymentId = String(payment?.id || "");
  const planId = planIdOf(payment);
  if (!paymentId || !planId) return null;
  const links = linkStore(siteID, token);
  const pointer = await links.get(planKey(planId), { type: "json" });
  const link = pointer?.linkId ? await links.get(linkKey(pointer.linkId), { type: "json" }) : null;
  if (!link) return null;

  const outcome = paymentOutcome(payment);
  if (outcome !== "refunded" && outcome !== "partially_refunded") {
    // The refund says it succeeded but Whop doesn't show it on the payment yet: retry later (never lose it).
    return refundStatus === "succeeded" ? "retry" : "unchanged";
  }
  const refundedCents = moneyCents(payment.refunded_amount) ?? (outcome === "refunded" ? chargedUsdCents(payment) : null);

  // Note it on the link (once per payment and kind of refund).
  const noted = await updateWithEtag(links, linkKey(link.id), (current) => {
    if (!current) return null;
    const entries = Array.isArray(current.payments) ? current.payments : [];
    const entry = entries.find((p) => p.paymentId === paymentId);
    if (entry?.refund === outcome) return null;
    const next = entry
      ? entries.map((p) => (p.paymentId === paymentId ? { ...p, refund: outcome, refundedCents, refundedAt: nowIso } : p))
      : [...entries, { paymentId, result: "not_recorded", refund: outcome, refundedCents, refundedAt: nowIso, at: nowIso }];
    return { value: { ...current, payments: next, updatedAt: nowIso } };
  });
  const entry = (noted.value?.payments || []).find((p) => p.paymentId === paymentId);
  const wasRecorded = link.recordedPaymentId === paymentId || entry?.result === "recorded";
  if (!wasRecorded) return "refund_noted";

  if (link.kind === "quote") {
    const quotes = strongStore("quotes", siteID, token);
    const quotesIndex = strongStore("quotes_index", siteID, token);
    const asDeposit = { ...payment, metadata: { type: DEPOSIT_TYPE, quoteId: link.docId, method: isInPerson(payment) ? "tap" : "card" } };
    const saved = await updateDepositQuote(quotes, quotesIndex, link.docId, (current) => applyDepositPayment(current, asDeposit, nowIso));
    if (saved.changed) await notifyDepositChange(saved.previous, saved.value);
    return "refund_deposit";
  }

  // One alert per payment and kind of refund: only when this event changed the link's note (a refund.updated for the
  // same refund raises nothing), so it doesn't lean on the notification store's own dedupe.
  if (!noted.changed) return "refund_invoice";
  const partly = outcome === "partially_refunded";
  await recordNotification(`tap-refund:${paymentId}:${outcome}`, {
    type: "payment",
    title: "Tap to Pay payment refunded — update the invoice",
    detail: [
      link.clientName || "Customer",
      link.docNumber || link.docId,
      `${partly ? "Partly refunded" : "Refunded"} in Whop${refundedCents != null ? ` ${money(refundedCents)}` : ""}`,
      `recorded ${money(link.amountCents)}`,
    ].join(" · "),
    createdAt: payment.refunded_at || nowIso,
    href: `/crm/invoices/edit/${encodeURIComponent(link.docId)}`,
  });
  return "refund_invoice";
}

module.exports = {
  handleTapRefund,
  TAP_TYPES,
  TAP_TYPE_SET,
  DOC_KEY,
  MIN_TAP_CENTS,
  RECEIPT_BUDGET_MS,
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
  tapAmountCheck,
  handleTapPayment,
};
