const { strongStore, updateWithEtag } = require("./_blob-update");

function safeStr(v) {
  return (v || "").toString().trim();
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  };
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod !== "GET") {
      return json(405, { error: "Method not allowed" });
    }

    const siteID = process.env.NETLIFY_SITE_ID;
    const token = process.env.NETLIFY_AUTH_TOKEN;

    if (!siteID || !token) {
      return json(500, { error: "Missing Blobs env vars" });
    }

    const id = safeStr(event.queryStringParameters?.id);
    const t = safeStr(event.queryStringParameters?.t);

    if (!id || !t) {
      return json(400, { error: "Missing invoice id or token" });
    }

    const invoicesStore = strongStore("invoices", siteID, token);
    const invoice = await invoicesStore.get(id, { type: "json" });

    if (!invoice) {
      return json(404, { error: "Invoice not found" });
    }

    if (safeStr(invoice.viewToken) !== t) {
      return json(403, { error: "Invalid token" });
    }

    const progressDue = require('../../src/utils/progressPayment').progressPaymentDue(invoice);
    const progressCharge = progressDue > 0 ? require('../../src/utils/depositFees').depositCharge(progressDue / 100, 'card') : null;
    const safeInvoice = {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      createdAt: invoice.createdAt,
      dueDate: invoice.dueDate,
      clientName: invoice.clientName,
      projectAddress: invoice.projectAddress,
      email: invoice.email,
      phone: invoice.phone,
      companyName: invoice.companyName,
      jobType: invoice.jobType,
      status: invoice.status,
      paymentStatus: invoice.paymentStatus,
      lineItems: invoice.lineItems || [],
      subtotal: invoice.subtotal || 0,
      tax: invoice.tax || 0,
      grandTotal: invoice.grandTotal || 0,
      depositPaid: invoice.depositPaid || 0,
      balanceDue: invoice.balanceDue || 0,
      progressPayment: invoice.progressPayment || null,
      progressCharge,
      progressPaymentAvailable: Boolean(progressCharge && progressDue >= 50 && !["draft","void","voided","cancelled","canceled"].includes(invoice.status) && require("./_whop").whopConfig().ok),
      paymentDue: require('../../src/utils/progressPayment').progressPaymentDue(invoice) / 100,
      notes: invoice.notes || "",
      terms: invoice.terms || "",
      linkedQuoteId: invoice.linkedQuoteId || "",
      quoteNumber: invoice.quoteNumber || "",
      payments: Array.isArray(invoice.payments)
        ? invoice.payments.map((p) => ({
            id: p.id,
            amount: Number(p.amount) || 0,
            method: p.method || "",
            note: p.note || "",
            paidAt: p.paidAt || p.recordedAt || null,
            }))
        : [],
    };

    // Conditional write on the latest invoice: a Tap to Pay payment recorded meanwhile is kept.
    const viewedAt = new Date().toISOString();
    await updateWithEtag(invoicesStore, id, (current) =>
      current ? { value: { ...current, viewedAt, viewedBy: "customer" } } : null
    );

    return json(200, safeInvoice);
  } catch (err) {
    console.error("get-public-invoice crashed:", err);
    return json(500, {
      error: "get-public-invoice failed",
      message: err?.message || String(err),
    });
  }
};
