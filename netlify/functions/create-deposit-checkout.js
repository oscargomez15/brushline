const { strongStore, updateWithEtag } = require("./_blob-update");
const { getQuoteNumber } = require("./_quote-number");
const { whopConfig, createCheckoutConfiguration, safeErrorDetail } = require("./_whop");
const { DEPOSIT_TYPE, isDepositPaid } = require("./_quote-deposit");
const { depositCharge } = require("../../src/utils/depositFees");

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

const { whopTitle } = require("./_whop");

// Card checkout: card plus the card wallets. Bank transfer checkout: US ACH only. No financing on either.
const PAYMENT_METHODS = {
  card: { enabled: ["card", "apple_pay", "google_pay"], disabled: [], include_platform_defaults: false },
  ach: { enabled: ["us_bank_account"], disabled: [], include_platform_defaults: false },
};

const money = (cents) => (cents / 100).toFixed(2);

exports.handler = async (event) => {
  try {
    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method not allowed" });
    }

    const whop = whopConfig();
    const siteID = process.env.NETLIFY_SITE_ID;
    const token = process.env.NETLIFY_AUTH_TOKEN;
    const publicSiteUrl = safeStr(process.env.PUBLIC_SITE_URL).replace(/^["']|["']$/g, "");

    const missing = [...whop.missing];
    if (!siteID) missing.push("NETLIFY_SITE_ID");
    if (!token) missing.push("NETLIFY_AUTH_TOKEN");
    if (!/^https:\/\//.test(publicSiteUrl)) missing.push("PUBLIC_SITE_URL");
    if (missing.length) {
      console.error("create-deposit-checkout: missing or invalid env", missing);
      return json(500, {
        error: "Online payments are not configured",
        message: `Online payments are not set up yet (check ${missing.join(", ")}).`,
      });
    }

    let parsed;
    try {
      parsed = JSON.parse(event.body || "{}");
    } catch (e) {
      return json(400, { error: "Invalid JSON body" });
    }

    const quoteId = safeStr(parsed.id);
    const publicToken = safeStr(parsed.t);
    const method = safeStr(parsed.method) || "card";

    if (!quoteId) {
      return json(400, { error: "Missing quote id" });
    }
    if (!PAYMENT_METHODS[method]) {
      return json(400, { error: "Invalid payment method" });
    }

    const quotes = strongStore("quotes", siteID, token);
    const quote = await quotes.get(quoteId, { type: "json" });

    if (!quote) {
      return json(404, { error: "Quote not found" });
    }

    if (quote.status !== "approved") {
      return json(400, {
        error: "Quote must be approved before deposit payment.",
        status: quote.status,
      });
    }

    if (isDepositPaid(quote)) {
      return json(400, { error: "Deposit already paid" });
    }

    if (quote.depositStatus === "processing") {
      return json(409, {
        error: "A deposit payment is already processing",
        message: "Your deposit payment is already processing. We'll update this page when it clears.",
      });
    }

    const total = Number(quote.grandTotal || 0);
    const depositPercent = Number(quote.depositPercent || 0.4);
    const depositRequired = Math.round(total * depositPercent * 100) / 100;

    if (!(depositRequired > 0)) {
      return json(400, { error: "Invalid deposit amount" });
    }

    const charge = depositCharge(depositRequired, method);
    const checkouts = quote.depositCheckouts && typeof quote.depositCheckouts === "object" ? quote.depositCheckouts : {};
    const existing = checkouts[method];

    // Same method and amount: reuse the checkout already created (double clicks, two tabs, reopening the modal). Only
    // when it was made in the same Whop environment and account: a sandbox link never reaches a production customer.
    if (
      existing?.url &&
      existing.totalCents === charge.totalCents &&
      existing.depositCents === charge.depositCents &&
      existing.environment === whop.environment &&
      existing.accountId === whop.accountId
    ) {
      return json(200, {
        ok: true,
        url: existing.url,
        reused: true,
        method,
        depositRequired: charge.deposit,
        processingFee: charge.fee,
        total: charge.total,
      });
    }

    const quoteNumber = getQuoteNumber(quote);
    const baseUrl = publicSiteUrl.replace(/\/$/, "");
    const redirectUrl =
      `${baseUrl}/quote/${encodeURIComponent(quoteId)}?deposit=return` +
      (publicToken ? `&t=${encodeURIComponent(publicToken)}` : "");

    const feeLabel = method === "ach" ? "Bank ACH fee" : "Card processing fee";
    const body = {
      account_id: whop.accountId,
      mode: "payment",
      variant: {
        billing_type: "one_time",
        initial_price: charge.total,
        currency: "usd",
        // Whop caps plan titles at 30 characters: the quote number goes in the title, the detail in the description.
        title: whopTitle(`Deposit ${quoteNumber}`),
        description: `Quote ${quoteNumber} deposit $${money(charge.depositCents)} + ${feeLabel} $${money(charge.feeCents)}`,
        visibility: "hidden",
      },
      metadata: {
        quoteId,
        type: DEPOSIT_TYPE,
        method,
        deposit: money(charge.depositCents),
        fee: money(charge.feeCents),
      },
      redirect_url: redirectUrl,
      payment_method_configuration: PAYMENT_METHODS[method],
    };

    const config = await createCheckoutConfiguration(
      whop,
      body,
      `quote-deposit:${quoteId}:${method}:${charge.totalCents}:${charge.depositCents}`
    );

    const purchaseUrl = safeStr(config.purchase_url);
    if (!config.id || !purchaseUrl) {
      throw new Error("Whop returned no checkout link");
    }

    const now = new Date().toISOString();
    // Conditional write on the latest quote, so a webhook that lands meanwhile isn't overwritten.
    await updateWithEtag(quotes, quoteId, (current) => {
      if (!current) return null;
      return {
        value: {
          ...current,
          depositPercent,
          depositRequired: charge.deposit,
          depositCheckoutConfigId: config.id,
          depositCheckouts: {
            ...(current.depositCheckouts || {}),
            [method]: {
              id: config.id,
              url: purchaseUrl,
              variantId: config.variant?.id || config.plan?.id || null,
              depositCents: charge.depositCents,
              feeCents: charge.feeCents,
              totalCents: charge.totalCents,
              environment: whop.environment,
              accountId: whop.accountId,
              createdAt: now,
            },
          },
          updatedAt: now,
        },
      };
    });

    return json(200, {
      ok: true,
      url: purchaseUrl,
      method,
      depositRequired: charge.deposit,
      processingFee: charge.fee,
      total: charge.total,
    });
  } catch (err) {
    // Whop's own message is for the server log only (no keys or customer data); the customer gets a plain one.
    console.error("create-deposit-checkout failed:", {
      name: err?.name,
      status: err?.status,
      detail: safeErrorDetail(err?.message),
    });

    const fromWhop = err?.name === "WhopError";
    return json(fromWhop ? 502 : 500, {
      error: "create-deposit-checkout failed",
      message: "We couldn't open the payment page. Please try again.",
    });
  }
};
