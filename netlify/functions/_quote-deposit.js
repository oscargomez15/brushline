// Quote deposit state from Whop payments (shared by confirm-deposit-payment and whop-webhook).
// Whop is the source of truth: every change here comes from a payment read from Whop's API or a verified webhook.
// A payment only counts as the deposit when it was made on one of the checkouts the server created for this quote AND
// its pre-tax/tip base equals that checkout's stored total; the payment's metadata is only a pointer.
const { moneyCents, paymentAmounts, planIdOf } = require("./_whop");
const { recordNotification } = require("./_crm-notifications");
const { updateWithEtag } = require("./_blob-update");

const DEPOSIT_TYPE = "quote_deposit";

// The deposit the customer owes on an approved quote (grand total × deposit percent, 40% by default), in dollars.
function depositRequiredFor(quote) {
  const total = Number(quote?.grandTotal || 0);
  const depositPercent = Number(quote?.depositPercent || 0.4);
  return Math.round(total * depositPercent * 100) / 100;
}

function isDepositPaid(quote) {
  return quote?.depositPaid === true || quote?.depositStatus === "paid";
}

// paid | refunded | partially_refunded | processing | failed | open (still in checkout, or nothing to act on).
// A refund keeps the payment's status `paid`; the substatus (and refunded_amount) says it was given back.
function paymentOutcome(payment) {
  const status = String(payment?.status || "");
  const substatus = String(payment?.substatus || "");
  if (status === "paid") {
    if (substatus === "refunded" || substatus === "auto_refunded") return "refunded";
    if (substatus === "partially_refunded") return "partially_refunded";
    const refunded = moneyCents(payment?.refunded_amount) || 0;
    if (refunded > 0) {
      const total = moneyCents(payment?.total);
      return total != null && refunded >= total ? "refunded" : "partially_refunded";
    }
    return "paid";
  }
  if (["void", "uncollectible"].includes(status)) return "failed";
  if (["failed", "blocked", "canceled", "uncollectible", "price_too_low"].includes(substatus)) return "failed";
  if (status === "pending" || status === "authorized") return "processing";
  return "open";
}

function paymentMethod(payment) {
  const fromMeta = payment?.metadata?.method;
  if (fromMeta === "ach" || fromMeta === "card" || fromMeta === "tap") return fromMeta;
  const type = payment?.payment_method_type || payment?.payment_instrument?.payment_method_type;
  if (type === "us_bank_account") return "ach";
  // An in-person card (Tap to Pay) is "tap" in every deposit field (depositMethod, extra/review/refund entries).
  if (type === "card_present" || payment?.checkout_surface === "card_present") return "tap";
  return "card";
}

// Why a payment does not belong to this quote's deposit, or null when it does.
function foreignReason(quote, payment) {
  const meta = payment?.metadata || {};
  if (meta.type !== DEPOSIT_TYPE) return "not a quote deposit";
  if (!quote || String(meta.quoteId || "") !== String(quote.id || "")) return "belongs to another quote";
  return null;
}

const dollars = (cents) => (cents == null ? null : Math.round(cents) / 100);

const REVIEW_REASONS = {
  unknown_checkout: "Not paid through this quote's deposit checkout: check it in Whop",
  discounted: "Paid with a discount or promo code: check it in Whop",
  amount_mismatch: "Paid amount doesn't match the deposit checkout: check it in Whop",
  partially_refunded: "Partly refunded in Whop: check the deposit",
};

// The quote's own checkout this payment was made on, or null (matched on the checkout id, else the plan id).
function storedCheckoutFor(quote, payment) {
  const checkouts = Object.values(quote?.depositCheckouts || {}).filter((c) => c && (c.id || c.variantId));
  const chId = payment?.checkout_configuration_id || null;
  const plan = planIdOf(payment);
  return checkouts.find((c) => (chId && c.id === chId) || (plan && c.variantId === plan)) || null;
}

/**
 * Checks a payment against what the server asked for. `verified` (the server's own record of a Tap to Pay link that
 * already matched plan and amount) stands in for the stored checkout. Returns { checkout } or { code }.
 */
function verifyDepositPayment(quote, payment, verified) {
  if (verified) return { checkout: verified };
  const checkout = storedCheckoutFor(quote, payment);
  if (!checkout) return { code: "unknown_checkout" };
  const amounts = paymentAmounts(payment);
  if (amounts.discounted) return { code: "discounted", checkout };
  if (amounts.baseCents == null || amounts.baseCents !== checkout.totalCents) return { code: "amount_mismatch", checkout };
  return { checkout };
}

function withReview(quote, payment, code, method, nowIso) {
  const paymentId = String(payment.id);
  const reviews = Array.isArray(quote.depositReviewPayments) ? quote.depositReviewPayments : [];
  if (reviews.some((r) => r.paymentId === paymentId && r.code === code)) return null;
  const amounts = paymentAmounts(payment);
  return {
    ...quote,
    depositReviewPayments: [
      ...reviews,
      {
        paymentId,
        method,
        code,
        reason: REVIEW_REASONS[code],
        amount: dollars(amounts.chargedCents),
        paidAt: payment.paid_at || null,
        flaggedAt: nowIso,
      },
    ],
    updatedAt: nowIso,
  };
}

// Marks a refunded payment on the list it sits in (extra payment / review), or null when it isn't on one.
function markRefundedIn(quote, field, paymentId, nowIso) {
  const list = Array.isArray(quote[field]) ? quote[field] : [];
  if (!list.some((p) => p.paymentId === paymentId && !p.refundedAt)) return null;
  return { ...quote, [field]: list.map((p) => (p.paymentId === paymentId && !p.refundedAt ? { ...p, refundedAt: nowIso } : p)), updatedAt: nowIso };
}

/**
 * The quote after this payment, or null when nothing changes. Never downgrades a paid deposit to processing/failed; a
 * second paid payment on a paid quote is recorded in `depositExtraPayments` (to refund), never added to the deposit; a
 * payment that doesn't match a stored checkout and its total goes to `depositReviewPayments` (Oscar alerted), never
 * paid; a refund of the deposit payment un-marks the deposit (Oscar alerted).
 * `options.verified` = { depositCents, feeCents, totalCents } the server already checked (Tap to Pay links).
 */
function applyDepositPayment(quote, payment, nowIso = new Date().toISOString(), options = {}) {
  if (foreignReason(quote, payment)) return null;
  const outcome = paymentOutcome(payment);
  const paymentId = String(payment.id || "");
  if (!paymentId) return null;
  const method = paymentMethod(payment);

  if (outcome === "refunded") {
    if (isDepositPaid(quote) && quote.depositWhopPaymentId === paymentId) {
      const refunds = Array.isArray(quote.depositRefunds) ? quote.depositRefunds : [];
      const at = validIso(payment.refunded_at) || nowIso;
      return {
        ...quote,
        depositPaid: false,
        depositStatus: "refunded",
        depositRefundedAt: at,
        depositRefunds: [...refunds, { paymentId, method, amount: quote.depositStripeChargeTotal ?? null, at, notify: true }],
        updatedAt: nowIso,
      };
    }
    let next = markRefundedIn(quote, "depositExtraPayments", paymentId, nowIso) || quote;
    next = markRefundedIn(next, "depositReviewPayments", paymentId, nowIso) || next;
    return next === quote ? null : next;
  }

  if (outcome === "partially_refunded") {
    // The deposit stays as recorded; Oscar checks what was given back. A payment never recorded isn't counted.
    return withReview(quote, payment, "partially_refunded", method, nowIso);
  }

  if (outcome === "paid") {
    const amounts = paymentAmounts(payment);
    if (isDepositPaid(quote)) {
      if (quote.depositWhopPaymentId === paymentId) return null;
      const extras = Array.isArray(quote.depositExtraPayments) ? quote.depositExtraPayments : [];
      if (extras.some((p) => p.paymentId === paymentId)) return null;
      return {
        ...quote,
        depositExtraPayments: [
          ...extras,
          {
            paymentId,
            method,
            amount: dollars(amounts.chargedCents),
            paidAt: payment.paid_at || nowIso,
            flaggedAt: nowIso,
            reason: "Deposit was already paid: refund this payment in Whop",
          },
        ],
        updatedAt: nowIso,
      };
    }
    const check = verifyDepositPayment(quote, payment, options.verified);
    if (check.code) {
      const reviewed = withReview(quote, payment, check.code, method, nowIso);
      if (!reviewed) return null;
      // A clearing payment we were waiting on that turns out wrong: no longer "processing".
      const waitedOn = quote.depositStatus === "processing" && quote.depositPendingPaymentId === paymentId;
      return waitedOn ? { ...reviewed, depositStatus: null, depositPendingPaymentId: null } : reviewed;
    }
    const { checkout } = check;
    const deposit = dollars(checkout.depositCents);
    return {
      ...quote,
      depositPaid: true,
      depositStatus: "paid",
      depositPaidAt: payment.paid_at || nowIso,
      depositMethod: method,
      depositWhopPaymentId: paymentId,
      depositCheckoutConfigId: payment.checkout_configuration_id || checkout.id || quote.depositCheckoutConfigId || null,
      depositRequired: deposit ?? quote.depositRequired,
      depositAmount: deposit,
      depositProcessingFee: dollars(checkout.feeCents),
      depositStripeChargeTotal: dollars(checkout.totalCents),
      depositPendingPaymentId: null,
      updatedAt: nowIso,
    };
  }

  if (isDepositPaid(quote)) return null;

  if (outcome === "processing") {
    if (quote.depositStatus === "processing" && quote.depositPendingPaymentId === paymentId) return null;
    // Only a payment on this quote's own checkout for the right amount holds the deposit as "processing".
    if (verifyDepositPayment(quote, payment, options.verified).code) return null;
    return {
      ...quote,
      depositStatus: "processing",
      depositMethod: method,
      depositPendingPaymentId: paymentId,
      depositProcessingAt: nowIso,
      updatedAt: nowIso,
    };
  }

  if (outcome === "failed") {
    // Every failed attempt is kept (payment id, status, Whop's decline code, reason, time), once per payment.
    const attempts = Array.isArray(quote.depositFailedAttempts) ? quote.depositFailedAttempts : [];
    if (attempts.some((a) => a.paymentId === paymentId)) return null;
    if (quote.depositStatus === "failed" && quote.depositLastFailedPaymentId === paymentId) return null;
    const waitedOn = quote.depositStatus === "processing" && quote.depositPendingPaymentId === paymentId;
    const charged = moneyCents(payment.amount_charged) ?? moneyCents(payment.total);
    const attempt = {
      paymentId,
      method,
      status: payment.status || null,
      substatus: payment.substatus || null,
      declineCode: payment.decline_code || null,
      reason: failureReason(payment.decline_code),
      amount: dollars(charged),
      at: validIso(payment.last_payment_attempt_at) || validIso(payment.updated_at) || nowIso,
      // A bank payment fails days later, after the customer has left: Oscar is told (CRM notification).
      notify: method === "ach" || waitedOn,
    };
    const next = { ...quote, depositFailedAttempts: [...attempts, attempt], updatedAt: nowIso };
    // An older failure never undoes a newer payment that is still clearing.
    if (quote.depositStatus === "processing" && !waitedOn) return next;
    return {
      ...next,
      depositPaid: false,
      depositStatus: "failed",
      depositPendingPaymentId: null,
      depositLastFailedPaymentId: paymentId,
      depositFailedAt: attempt.at,
      depositLastFailure: attempt,
    };
  }

  return null;
}

// Whop's decline code in plain words (as Pactframe words a bank decline): insufficient funds, else declined.
function failureReason(code) {
  return code === "insufficient_funds" || code === "bank_insufficient_funds" ? "Insufficient funds" : "Payment declined";
}

function validIso(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

// The CRM notification for a failed deposit payment Oscar must know about (same feed as "Quote approved"), or null.
function depositFailureNotification(prev, next) {
  const failure = next?.depositLastFailure;
  if (!failure || !failure.notify) return null;
  if ((prev?.depositFailedAttempts || []).some((a) => a.paymentId === failure.paymentId)) return null;
  const amount = failure.amount != null ? ` · $${Number(failure.amount).toFixed(2)}` : "";
  return {
    key: "deposit-failed:" + failure.paymentId,
    item: {
      type: "payment",
      title: failure.method === "ach" ? "Bank ACH deposit failed" : "Deposit payment failed",
      detail: `${next.clientName || next.customer?.fullName || "Customer"} · ${next.quoteNumber || next.id} · ${failure.reason}${amount}`,
      createdAt: failure.at,
      href: "/crm/estimates/find",
    },
  };
}

const newEntries = (prev, next, field) => {
  const before = new Set((prev?.[field] || []).map((e) => `${e.paymentId}|${e.code || ""}`));
  return (next?.[field] || []).filter((e) => !before.has(`${e.paymentId}|${e.code || ""}`));
};
const moneyText = (amount) => (amount != null ? ` · $${Number(amount).toFixed(2)}` : "");
const whoAndQuote = (q) => `${q.clientName || q.customer?.fullName || "Customer"} · ${q.quoteNumber || q.id}`;

// Every CRM notification this change calls for (failed Bank ACH, a payment to review, a second payment to refund,
// a refunded deposit).
function depositChangeNotifications(prev, next) {
  const out = [];
  const failure = depositFailureNotification(prev, next);
  if (failure) out.push(failure);
  for (const r of newEntries(prev, next, "depositReviewPayments")) {
    out.push({
      key: `deposit-review:${r.paymentId}:${r.code}`,
      item: {
        type: "payment",
        title: "Deposit payment needs review",
        detail: `${whoAndQuote(next)} · ${r.reason}${moneyText(r.amount)}`,
        createdAt: r.flaggedAt,
        href: "/crm/estimates/find",
      },
    });
  }
  for (const r of newEntries(prev, next, "depositExtraPayments")) {
    out.push({
      key: `deposit-extra:${r.paymentId}`,
      item: {
        type: "payment",
        title: "Second deposit payment — refund it in Whop",
        detail: `${whoAndQuote(next)} · The deposit was already paid${moneyText(r.amount)}`,
        createdAt: r.flaggedAt,
        href: "/crm/estimates/find",
      },
    });
  }
  for (const r of newEntries(prev, next, "depositRefunds")) {
    if (!r.notify) continue;
    out.push({
      key: `deposit-refunded:${r.paymentId}`,
      item: {
        type: "payment",
        title: "Deposit refunded",
        detail: `${whoAndQuote(next)} · Refunded in Whop: the deposit is unpaid again${moneyText(r.amount)}`,
        createdAt: r.at,
        href: "/crm/estimates/find",
      },
    });
  }
  return out;
}

async function notifyDepositChange(prev, next) {
  const notices = depositChangeNotifications(prev, next);
  for (const n of notices) await recordNotification(n.key, n.item);
  return notices.length > 0;
}

// Mirrors the deposit fields onto the quote's list row (as the Stripe webhook did), with the same conditional write.
async function mirrorDepositIndex(quotesIndex, quote) {
  if (!quotesIndex) return;
  await updateWithEtag(quotesIndex, quote.id, (idx) => {
    if (!idx) return null;
    const row = {
      depositPaid: quote.depositPaid === true,
      depositPaidAt: quote.depositPaidAt || null,
      depositStatus: quote.depositStatus || null,
    };
    if (Object.keys(row).every((k) => idx[k] === row[k])) return null;
    return { value: { ...idx, ...row } };
  });
}

/**
 * Changes a quote's deposit without losing a concurrent write: reads the quote with its etag, applies `change(quote)`
 * (returns the new quote, or null for no change) and writes only if the quote is unchanged since the read; otherwise
 * re-reads and re-applies `change` to the newer quote (a webhook's "paid" is never overwritten by an older copy).
 * Resolves `{ value, changed, previous }` (`previous` = the quote the change was applied to).
 */
async function updateDepositQuote(quotes, quotesIndex, quoteId, change) {
  const res = await updateWithEtag(quotes, quoteId, (current) => {
    if (!current) return null;
    const next = change(current);
    return next && next !== current ? { value: next } : null;
  });
  if (res.changed) await mirrorDepositIndex(quotesIndex, res.value);
  return res;
}

// What the public quote page needs to know about the deposit (no ids, no customer data).
function depositView(quote) {
  return {
    depositPaid: isDepositPaid(quote),
    depositStatus: quote?.depositStatus || null,
    depositMethod: quote?.depositMethod || null,
  };
}

module.exports = {
  DEPOSIT_TYPE,
  failureReason,
  depositFailureNotification,
  depositChangeNotifications,
  verifyDepositPayment,
  storedCheckoutFor,
  REVIEW_REASONS,
  notifyDepositChange,
  depositRequiredFor,
  isDepositPaid,
  paymentOutcome,
  foreignReason,
  applyDepositPayment,
  updateDepositQuote,
  mirrorDepositIndex,
  depositView,
};
