// Quote deposit state from Whop payments (shared by confirm-deposit-payment and whop-webhook).
// Whop is the source of truth: every change here comes from a payment read from Whop's API or a verified webhook.
const { moneyCents } = require("./_whop");
const { recordNotification } = require("./_crm-notifications");
const { updateWithEtag } = require("./_blob-update");

const DEPOSIT_TYPE = "quote_deposit";

function isDepositPaid(quote) {
  return quote?.depositPaid === true || quote?.depositStatus === "paid";
}

// paid | processing | failed | open (still in checkout, or nothing to act on)
function paymentOutcome(payment) {
  const status = String(payment?.status || "");
  const substatus = String(payment?.substatus || "");
  if (status === "paid") return "paid";
  if (["void", "uncollectible"].includes(status)) return "failed";
  if (["failed", "blocked", "canceled", "uncollectible", "price_too_low"].includes(substatus)) return "failed";
  if (status === "pending" || status === "authorized") return "processing";
  return "open";
}

function paymentMethod(payment) {
  const fromMeta = payment?.metadata?.method;
  if (fromMeta === "ach" || fromMeta === "card") return fromMeta;
  const type = payment?.payment_method_type || payment?.payment_instrument?.payment_method_type;
  return type === "us_bank_account" ? "ach" : "card";
}

// Why a payment does not belong to this quote's deposit, or null when it does.
function foreignReason(quote, payment) {
  const meta = payment?.metadata || {};
  if (meta.type !== DEPOSIT_TYPE) return "not a quote deposit";
  if (!quote || String(meta.quoteId || "") !== String(quote.id || "")) return "belongs to another quote";
  return null;
}

const dollars = (cents) => (cents == null ? null : Math.round(cents) / 100);

/**
 * The quote after this payment, or null when nothing changes. Never downgrades a paid deposit; a second paid payment
 * on a paid quote is recorded in `depositExtraPayments` (to refund), never added to the deposit.
 */
function applyDepositPayment(quote, payment, nowIso = new Date().toISOString()) {
  if (foreignReason(quote, payment)) return null;
  const outcome = paymentOutcome(payment);
  const paymentId = String(payment.id || "");
  if (!paymentId) return null;
  const method = paymentMethod(payment);
  const meta = payment.metadata || {};

  if (outcome === "paid") {
    const charged = payment.amount_charged;
    const chargedInUsd = !charged || typeof charged !== "object" || !charged.currency || charged.currency === "usd";
    const chargedCents = (chargedInUsd ? moneyCents(charged) : null) ?? moneyCents(payment.usd_total) ?? moneyCents(payment.total);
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
            amount: dollars(chargedCents),
            paidAt: payment.paid_at || nowIso,
            flaggedAt: nowIso,
            reason: "Deposit was already paid: refund this payment in Whop",
          },
        ],
        updatedAt: nowIso,
      };
    }
    const depositCents = moneyCents(meta.deposit);
    const feeCents = moneyCents(meta.fee);
    const deposit = depositCents != null ? dollars(depositCents) : Number(quote.depositRequired) || null;
    const fee = feeCents != null ? dollars(feeCents) : chargedCents != null && deposit != null ? dollars(chargedCents - Math.round(deposit * 100)) : null;
    return {
      ...quote,
      depositPaid: true,
      depositStatus: "paid",
      depositPaidAt: payment.paid_at || nowIso,
      depositMethod: method,
      depositWhopPaymentId: paymentId,
      depositCheckoutConfigId: payment.checkout_configuration_id || quote.depositCheckoutConfigId || null,
      depositRequired: deposit ?? quote.depositRequired,
      depositAmount: deposit,
      depositProcessingFee: fee,
      depositStripeChargeTotal: dollars(chargedCents),
      depositPendingPaymentId: null,
      updatedAt: nowIso,
    };
  }

  if (isDepositPaid(quote)) return null;

  if (outcome === "processing") {
    if (quote.depositStatus === "processing" && quote.depositPendingPaymentId === paymentId) return null;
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

async function notifyDepositChange(prev, next) {
  const notice = depositFailureNotification(prev, next);
  if (!notice) return false;
  await recordNotification(notice.key, notice.item);
  return true;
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
  notifyDepositChange,
  isDepositPaid,
  paymentOutcome,
  foreignReason,
  applyDepositPayment,
  updateDepositQuote,
  mirrorDepositIndex,
  depositView,
};
