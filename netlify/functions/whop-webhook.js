const { getStore } = require("@netlify/blobs");
const { unwrapWebhook } = require("@whop/sdk/helpers");
const { whopConfig, getPayment } = require("./_whop");
const { DEPOSIT_TYPE, foreignReason, applyDepositPayment, saveDepositQuote, notifyDepositChange } = require("./_quote-deposit");
const { handleTapPayment } = require("./_tap-to-pay");

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

const HANDLED = new Set([
  "payment.succeeded",
  "payment.pending",
  "payment.failed",
  "payment.canceled",
]);

function lowerHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
}

// Whop webhook (Standard Webhooks): payment events for quote deposits and Tap to Pay links. Always answers fast; the payment is re-read
// from Whop so the stored state follows Whop's current status, whatever order the events arrive in.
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
    if (!HANDLED.has(type)) {
      return json(200, { ok: true, ignored: true });
    }

    const seen = getStore("whop_webhook_events", { siteID, token });
    if (deliveryId && (await seen.get(deliveryId, { type: "json" }))) {
      return json(200, { ok: true, duplicate: true });
    }

    // Tap to Pay links (invoices and quote deposits), recognised by the link's own Whop plan.
    if (data.metadata?.type !== DEPOSIT_TYPE) {
      const tapResult = await handleTapPayment(data, { whop, siteID, token });
      if (tapResult === null) return json(200, { ok: true, ignored: true });
      if (deliveryId) {
        await seen.setJSON(deliveryId, { type, paymentId: data.id || null, result: `tap_${tapResult}`, at: new Date().toISOString() });
      }
      return json(200, { ok: true, result: tapResult });
    }

    const quotes = getStore("quotes", { siteID, token });
    const quotesIndex = getStore("quotes_index", { siteID, token });
    const quoteId = String(data.metadata?.quoteId || "");
    const quote = quoteId ? await quotes.get(quoteId, { type: "json" }) : null;

    let result = "ignored";
    if (!quote) {
      console.warn("whop-webhook: deposit payment for an unknown quote", { paymentId: data.id || null });
      result = "unknown_quote";
    } else {
      // Whop's current view of the payment (falls back to the event's copy if Whop can't be reached).
      let payment = data;
      if (data.id) {
        try {
          payment = await getPayment(whop, String(data.id));
        } catch (err) {
          console.warn("whop-webhook: payment re-read failed, using event data", { status: err?.status || 0 });
        }
      }
      if (!foreignReason(quote, payment)) {
        const next = applyDepositPayment(quote, payment);
        if (next) {
          await saveDepositQuote(quotes, quotesIndex, next);
          await notifyDepositChange(quote, next);
          result = "updated";
          const extra = (next.depositExtraPayments || []).length > (quote.depositExtraPayments || []).length;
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
    }

    if (deliveryId) {
      await seen.setJSON(deliveryId, { type, paymentId: data.id || null, result, at: new Date().toISOString() });
    }
    return json(200, { ok: true, result });
  } catch (err) {
    console.error("whop-webhook failed:", { type, message: err?.message });
    return json(500, { error: "whop-webhook failed" });
  }
};
