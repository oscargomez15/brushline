const { strongStore } = require("./_blob-update");
const { whopConfig, getPayment, listVariantPayments } = require("./_whop");
const {
  isDepositPaid,
  paymentOutcome,
  foreignReason,
  applyDepositPayment,
  updateDepositQuote,
  notifyDepositChange,
  depositView,
} = require("./_quote-deposit");

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function safeStr(v) {
  return (v || "").toString().trim();
}

const RANK = { paid: 3, processing: 2, failed: 1, open: 0 };

// The quote's deposit payments on Whop, found through the variants of the checkouts we created for it.
async function findQuotePayments(whop, quote) {
  const checkouts = Object.values(quote.depositCheckouts || {}).filter((c) => c && c.variantId);
  const ids = new Set(checkouts.map((c) => c.id));
  const found = [];
  for (const variantId of new Set(checkouts.map((c) => c.variantId))) {
    const rows = await listVariantPayments(whop, variantId);
    for (const p of rows) {
      if (foreignReason(quote, p)) continue;
      if (p.checkout_configuration_id && !ids.has(p.checkout_configuration_id)) continue;
      found.push(p);
    }
  }
  return found;
}

// Re-checks the deposit with Whop when the customer returns from checkout. Never trusts the return URL itself.
exports.handler = async (event) => {
  try {
    if (event.httpMethod !== "POST") {
      return json(405, { ok: false, error: "Method not allowed" });
    }

    const whop = whopConfig();
    const siteID = process.env.NETLIFY_SITE_ID;
    const token = process.env.NETLIFY_AUTH_TOKEN;

    if (!whop.ok || !siteID || !token) {
      console.error("confirm-deposit-payment: missing or invalid env", [
        ...whop.missing,
        ...(siteID ? [] : ["NETLIFY_SITE_ID"]),
        ...(token ? [] : ["NETLIFY_AUTH_TOKEN"]),
      ]);
      return json(500, { ok: false, error: "Online payments are not configured" });
    }

    let parsed;
    try {
      parsed = JSON.parse(event.body || "{}");
    } catch (e) {
      return json(400, { ok: false, error: "Invalid JSON body" });
    }

    const quoteId = safeStr(parsed.id);
    const paymentId = safeStr(parsed.paymentId);

    if (!quoteId) {
      return json(400, { ok: false, error: "Missing quote id" });
    }
    if (paymentId && !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      return json(400, { ok: false, error: "Invalid payment id" });
    }

    const quotes = strongStore("quotes", siteID, token);
    const quotesIndex = strongStore("quotes_index", siteID, token);
    const quote = await quotes.get(quoteId, { type: "json" });

    if (!quote) {
      return json(404, { ok: false, error: "Quote not found" });
    }

    let payments;
    if (paymentId) {
      const payment = await getPayment(whop, paymentId);
      // Another quote's payment (or not a deposit) answers exactly like an unknown payment id: nothing to learn.
      if (foreignReason(quote, payment)) {
        return json(404, { ok: false, error: "Payment not found" });
      }
      payments = [payment];
    } else if (isDepositPaid(quote)) {
      return json(200, { ok: true, alreadyPaid: true, ...depositView(quote) });
    } else {
      payments = await findQuotePayments(whop, quote);
    }

    // Apply oldest first so the newest outcome wins, with paid never undone.
    payments.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    // Applied to the latest stored quote, re-applied if a webhook wrote it meanwhile.
    const applyAll = (current) => {
      let next = current;
      for (const p of payments) next = applyDepositPayment(next, p) || next;
      return next;
    };
    const saved = await updateDepositQuote(quotes, quotesIndex, quoteId, applyAll);
    const next = saved.value || quote;
    if (saved.changed) await notifyDepositChange(saved.previous, next);

    const best = payments.reduce((acc, p) => Math.max(acc, RANK[paymentOutcome(p)] || 0), 0);
    return json(200, {
      ok: isDepositPaid(next),
      found: payments.length > 0,
      paymentStatus: Object.keys(RANK).find((k) => RANK[k] === best),
      ...depositView(next),
    });
  } catch (err) {
    console.error("confirm-deposit-payment failed:", {
      name: err?.name,
      status: err?.status,
      message: err?.message,
    });
    const notFound = err?.name === "WhopError" && err.status === 404;
    return json(notFound ? 404 : 502, {
      ok: false,
      error: notFound ? "Payment not found" : "Could not check the payment with Whop",
    });
  }
};
