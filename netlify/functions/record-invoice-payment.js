const { strongStore, updateWithEtag } = require("./_blob-update");
const { sendPaymentReceipt } = require("./_invoice-receipt");
const { invoiceBalanceCents, withPayment, updateInvoiceIndex } = require("./_invoice-payments");

function safeStr(v) {
  return (v || "").toString().trim();
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function requireAuth(context) {
  const user = context?.clientContext?.user;
  return user || null;
}

function makePaymentId() {
  return `pay_${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

exports.handler = async (event, context) => {
  try {
    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method not allowed" });
    }

    const user = requireAuth(context);
    if (!user) return json(401, { error: "Unauthorized" });

    const siteID = process.env.NETLIFY_SITE_ID;
    const token = process.env.NETLIFY_AUTH_TOKEN;

    if (!siteID || !token) {
      return json(500, {
        error: "Missing env vars for Blobs",
        hasSiteId: !!siteID,
        hasAuthToken: !!token,
      });
    }

    let payload;
    try {
      payload = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid JSON" });
    }

    const invoiceId = safeStr(payload.invoiceId);
    const amount = Number(payload.amount);
    const method = safeStr(payload.method);
    const note = safeStr(payload.note);
    const paidAt = safeStr(payload.paidAt) || new Date().toISOString();

    if (!invoiceId) {
      return json(400, { error: "invoiceId is required" });
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      return json(400, { error: "Payment amount must be greater than 0" });
    }

    const allowedMethods = ["cash", "check", "zelle", "card", "whop", "stripe", "bank_transfer", "other"];
    if (!method || !allowedMethods.includes(method)) {
      return json(400, { error: "Invalid payment method" });
    }

    const invoicesStore = strongStore("invoices", siteID, token);
    const invoicesIndexStore = strongStore("invoices_index", siteID, token);

    const payment = {
      id: makePaymentId(),
      amount,
      method,
      note,
      paidAt,
      recordedAt: new Date().toISOString(),
      recordedBy: {
        id: user.sub,
        email: user.email,
      },
    };

    // Conditional write: a Tap to Pay payment the webhook records meanwhile is kept (the balance check and the new
    // payment are re-applied to the newer invoice), never erased by this older copy.
    let problem = null;
    const saved = await updateWithEtag(invoicesStore, invoiceId, (invoice) => {
      problem = null;
      if (!invoice) {
        problem = json(404, { error: "Invoice not found" });
        return null;
      }
      const balanceDueBefore = invoiceBalanceCents(invoice) / 100;
      if (Math.round(amount * 100) > Math.round(balanceDueBefore * 100)) {
        problem = json(400, { error: `Payment exceeds remaining balance of ${balanceDueBefore.toFixed(2)}` });
        return null;
      }
      return { value: withPayment(invoice, payment) };
    });
    if (problem) return problem;
    const updatedInvoice = saved.value;
    await updateInvoiceIndex(invoicesIndexStore, updatedInvoice);

    let receipt = { sent: false, reason: "Receipt email was not attempted" };
    try {
      receipt = await sendPaymentReceipt(updatedInvoice, payment);
    } catch (emailError) {
      receipt = { sent: false, reason: emailError?.message || String(emailError) };
      console.error("Payment recorded, but receipt email failed:", emailError);
    }

    return json(200, {
      ok: true,
      invoiceId,
      payment,
      depositPaid: updatedInvoice.depositPaid,
      balanceDue: updatedInvoice.balanceDue,
      paymentStatus: updatedInvoice.paymentStatus,
      emailSent: receipt.sent,
      emailSentTo: receipt.to || null,
      emailError: receipt.sent ? null : receipt.reason,
    });
  } catch (err) {
    console.error("record-invoice-payment crashed:", err);
    return json(500, {
      error: "record-invoice-payment failed",
      message: err?.message || String(err),
    });
  }
};
