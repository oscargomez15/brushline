// Quote deposit state from Whop payments (shared by confirm-deposit-payment and whop-webhook).
// Whop is the source of truth: every change here comes from a payment read from Whop's API or a verified webhook.
const { moneyCents } = require("./_whop");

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
    // Only the payment we were waiting on can clear "processing"; an older failure never undoes a newer payment.
    if (quote.depositStatus === "processing" && quote.depositPendingPaymentId !== paymentId) return null;
    if (quote.depositStatus === "failed" && quote.depositLastFailedPaymentId === paymentId) return null;
    return {
      ...quote,
      depositStatus: "failed",
      depositPendingPaymentId: null,
      depositLastFailedPaymentId: paymentId,
      depositFailedAt: nowIso,
      updatedAt: nowIso,
    };
  }

  return null;
}

// Saves the quote and mirrors the deposit fields onto its list row (as the Stripe webhook did).
async function saveDepositQuote(quotes, quotesIndex, quote) {
  await quotes.setJSON(quote.id, quote);
  if (!quotesIndex) return;
  const idx = await quotesIndex.get(quote.id, { type: "json" });
  if (idx) {
    await quotesIndex.setJSON(quote.id, {
      ...idx,
      depositPaid: quote.depositPaid === true,
      depositPaidAt: quote.depositPaidAt || null,
      depositStatus: quote.depositStatus || null,
    });
  }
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
  isDepositPaid,
  paymentOutcome,
  foreignReason,
  applyDepositPayment,
  saveDepositQuote,
  depositView,
};
