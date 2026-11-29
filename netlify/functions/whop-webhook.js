const { getStore } = require("@netlify/blobs");
const { strongStore } = require("./_blob-update");
const { unwrapWebhook } = require("@whop/sdk/helpers");
const { whopConfig, getPayment, WEBHOOK_REQUEST_TIMEOUT_MS } = require("./_whop");
const { DEPOSIT_TYPE, foreignReason, applyDepositPayment, updateDepositQuote, notifyDepositChange, paymentOutcome } = require("./_quote-deposit");
const { handleTapPayment, handleTapRefund, TAP_TYPE_SET } = require("./_tap-to-pay");

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

const PAYMENT_EVENTS = new Set([
  "payment.succeeded",
  "payment.pending",
  "payment.failed",
  "payment.canceled",
]);
// A refund leaves the payment `paid` and fires no payment event: Whop sends refund.created / refund.updated
// (docs.whop.com/developer/guides/refunds-and-disputes). The payment's substatus then reads refunded /
// partially_refunded. Needs the webhook_receive:refunds permission and these events on the webhook.
const REFUND_EVENTS = new Set(["refund.created", "refund.updated"]);

// The payment a refund event is about: `payment` (legacy payload, with metadata) or `payment_id` (current refund object).
function refundedPaymentRef(data) {
  const p = data.payment && typeof data.payment === "object" ? data.payment : null;
  const id = String(p?.id || data.payment_id || "");
  return id ? { id, metadata: p?.metadata || null } : null;
}

// A refund event that says "succeeded" for a payment Whop still reads as not refunded.
function refundNotVisibleYet(refund, payment) {
  return String(refund?.status || "") === "succeeded" && !["refunded", "partially_refunded"].includes(paymentOutcome(payment));
}

function lowerHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
}

// Whop webhook (Standard Webhooks): payment events for quote deposits and Tap to Pay links, refund events for
// deposits. The payment is re-read from Whop so the stored state follows Whop's current status, whatever order the
// events arrive in. Whop retries after 5 s without an answer, so the handler only does blob reads/writes plus one
// Whop read capped at 3 s; the Tap to Pay receipt email has its own short budget.
exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  const secret = (process.env.WHOP_WEBHOOK_SECRET || "").trim();
  const whop = whopConfig();
  const siteID = process.env.NETLIFY_SITE_ID;
  const token = process.env.NETLIFY_AUTH_TOKEN;

  if (!secret || !whop.ok || !siteID || !token) {
    console.error("whop-webhook: missing or invalid env", [
      ...(secret ? [] : ["WHOP_WEBHOOK_SECRET"]),
      ...whop.missing,
      ...(siteID ? [] : ["NETLIFY_SITE_ID"]),
      ...(token ? [] : ["NETLIFY_AUTH_TOKEN"]),
    ]);
    return json(500, { error: "Webhook is not configured" });
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body || "", "base64").toString("utf8")
    : event.body || "";
  const headers = lowerHeaders(event.headers);

  let whEvent;
  try {
    whEvent = unwrapWebhook(rawBody, { headers, key: secret });
  } catch (err) {
    console.warn("whop-webhook: signature verification failed");
    return json(401, { error: "Invalid webhook signature" });
  }

  const deliveryId = headers["webhook-id"] || whEvent?.id || "";
  const type = String(whEvent?.type || "");
  const data = whEvent?.data && typeof whEvent.data === "object" ? whEvent.data : {};

  try {
    const isRefund = REFUND_EVENTS.has(type);
    const ref = isRefund ? refundedPaymentRef(data) : { id: String(data.id || ""), metadata: data.metadata || null };
    // A refund event may carry no metadata (and a browser payment of a Tap to Pay link has none), so its payment is
    // read first; a refund whose metadata names another kind of payment is ignored straight away.
    const ourType = (t) => t === DEPOSIT_TYPE || TAP_TYPE_SET.has(t);
    if ((!isRefund && !PAYMENT_EVENTS.has(type)) || (isRefund && (!ref || (ref.metadata?.type && !ourType(ref.metadata.type))))) {
      return json(200, { ok: true, ignored: true });
    }

    const seen = getStore("whop_webhook_events", { siteID, token });
    if (deliveryId && (await seen.get(deliveryId, { type: "json" }))) {
      return json(200, { ok: true, duplicate: true });
    }

    // Tap to Pay links (invoices and quote deposits), recognised by the link's own Whop plan.
    if (!isRefund && data.metadata?.type !== DEPOSIT_TYPE) {
      const tapResult = await handleTapPayment(data, { whop, siteID, token });
      if (tapResult === null) return json(200, { ok: true, ignored: true });
      if (deliveryId) {
        await seen.setJSON(deliveryId, { type, paymentId: data.id || null, result: `tap_${tapResult}`, at: new Date().toISOString() });
      }
      return json(200, { ok: true, result: tapResult });
    }

    // Whop's current view of the payment. A payment event falls back to its own copy if Whop can't be reached; a refund
    // event can't (its payload has no refund status for the payment), so it is left for Whop to retry.
    let payment = isRefund ? null : data;
    if (ref.id) {
      try {
        payment = await getPayment(whop, ref.id, undefined, { timeoutMs: WEBHOOK_REQUEST_TIMEOUT_MS });
      } catch (err) {
        console.warn("whop-webhook: payment re-read failed", { status: err?.status || 0, refund: isRefund });
        if (isRefund) return json(503, { error: "Payment could not be read; retry" });
      }
    }
    // The refund says it succeeded but the payment doesn't read as refunded yet (Whop updates it a moment later):
    // answer 503 without marking the delivery handled, so Whop retries and the refund is never lost.
    if (isRefund && payment?.metadata?.type === DEPOSIT_TYPE && refundNotVisibleYet(data, payment)) {
      console.warn("whop-webhook: refund succeeded but the payment isn't refunded yet; asking Whop to retry", { paymentId: ref.id });
      return json(503, { error: "Refund not visible on the payment yet; retry" });
    }
    if (isRefund && payment?.metadata?.type !== DEPOSIT_TYPE) {
      // A refund of a Tap to Pay payment (recognised by the link's own plan): never silently ignored.
      const tapResult = await handleTapRefund(payment, { siteID, token, refundStatus: String(data.status || "") || null });
      if (tapResult === "retry") {
        console.warn("whop-webhook: tap refund succeeded but the payment isn't refunded yet; asking Whop to retry", { paymentId: ref.id });
        return json(503, { error: "Refund not visible on the payment yet; retry" });
      }
      const result = tapResult === null ? "ignored" : `tap_${tapResult}`;
      if (deliveryId) await seen.setJSON(deliveryId, { type, paymentId: ref.id, result, at: new Date().toISOString() });
      return json(200, tapResult === null ? { ok: true, ignored: true } : { ok: true, result: tapResult });
    }

    const quotes = strongStore("quotes", siteID, token);
    const quotesIndex = strongStore("quotes_index", siteID, token);
    const quoteId = String((isRefund ? payment.metadata : data.metadata)?.quoteId || "");
    const quote = quoteId ? await quotes.get(quoteId, { type: "json" }) : null;

    let result = "ignored";
    if (!quote) {
      console.warn("whop-webhook: deposit payment for an unknown quote", { paymentId: ref.id || null });
      result = "unknown_quote";
    } else if (!foreignReason(quote, payment)) {
      // Applied to the latest stored quote; re-applied if another write landed meanwhile.
      const saved = await updateDepositQuote(quotes, quotesIndex, quoteId, (current) => applyDepositPayment(current, payment));
      if (saved.changed) {
        const prev = saved.previous;
        const next = saved.value;
        await notifyDepositChange(prev, next);
        result = "updated";
        const extra = (next.depositExtraPayments || []).length > (prev.depositExtraPayments || []).length;
        if (extra) {
          console.warn("whop-webhook: second deposit payment on an already-paid quote; refund it in Whop", {
            quoteId,
            paymentId: payment.id,
          });
        }
      } else {
        result = "unchanged";
      }
    }

    if (deliveryId) {
      await seen.setJSON(deliveryId, { type, paymentId: ref.id || null, result, at: new Date().toISOString() });
    }
    return json(200, { ok: true, result });
  } catch (err) {
    console.error("whop-webhook failed:", { type, message: err?.message });
    return json(500, { error: "whop-webhook failed" });
  }
};
