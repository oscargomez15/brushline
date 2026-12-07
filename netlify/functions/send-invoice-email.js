const { trackEmail } = require("./_customer-activity");
const { strongStore, updateWithEtag, setJSONIf } = require("./_blob-update");
const { Resend } = require("resend");
const { buildInvoicePdfBase64 } = require("./_invoice-pdf");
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

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function fmtMoney(n) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Number(n) || 0);
}

function buildInvoiceEmailHtml({
  companyName,
  customerName,
  address,
  total,
  balanceDue,
  invoiceUrl,
  invoiceNumber,
  dueDate,
  progressPayment,
}) {
  const safe = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[m]));

  const money = (n) => {
    const x = Number(n || 0);
    return x.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
    });
  };

  return `
<div style="background:#f6f7fb;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <div style="max-width:680px;margin:0 auto;">

    <div style="background:#ffffff;border:1px solid rgba(15,23,42,.08);border-radius:16px;overflow:hidden;box-shadow:0 12px 34px rgba(15,23,42,.08);">

      <!-- TOP BRAND BAR -->
      <div style="background:#2563eb;border-bottom:5px solid #f4c928;padding:20px;text-align:center;">
        <img
          src="https://brushlineservices.com/logo.png"
          alt="Brushline Services"
          style="height:104px;width:auto;display:block;margin:0 auto;"
        />
      </div>

      <!-- EYEBROW -->
      <div style="padding:16px 20px;border-bottom:1px solid rgba(15,23,42,.08);background:#ffffff;">
        <div style="font-size:14px;font-weight:800;color:#6b7280;letter-spacing:.02em;">
          ${progressPayment ? "Progress Payment Request" : "Invoice Ready"}
        </div>
      </div>

      <!-- MAIN BODY -->
      <div style="padding:22px 20px;">
        <h1 style="margin:0 0 10px;font-size:20px;line-height:1.25;letter-spacing:-.02em;color:#0f172a;">
          Hi ${safe(customerName || "there")}, ${progressPayment ? "your progress payment is requested" : "your invoice is ready"}
        </h1>

        <p style="margin:0 0 22px;font-size:16px;line-height:1.65;color:#4b5563;">
          Thank you for choosing ${safe(companyName || "Brushline Services")}. You can review your invoice online using the button below.
        </p>

        <!-- SUMMARY CARD -->
        <div style="background:#f8fafc;border:1px solid rgba(15,23,42,.08);border-radius:18px;padding:18px 16px;margin:0 0 22px;">

          <div style="margin-bottom:16px;">
            <div style="font-size:12px;font-weight:900;color:#6b7280;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">
              Invoice #
            </div>
            <div style="font-size:22px;font-weight:900;color:#0f172a;line-height:1.2;">
              ${safe(invoiceNumber || "—")}
            </div>
          </div>

          <div style="margin-bottom:16px;">
            <div style="font-size:12px;font-weight:900;color:#6b7280;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">
              Project Location
            </div>
            <div style="font-size:16px;font-weight:700;color:#0f172a;line-height:1.5;">
              ${safe(address || "N/A")}
            </div>
          </div>

          ${progressPayment ? `<div style="background:#071533;color:#ffffff;border-radius:12px;padding:16px;margin-bottom:16px;">
            <div style="font-size:12px;font-weight:700;letter-spacing:.04em;">Progress payment requested · ${safe(progressPayment.percentage)}%</div>
            <div style="font-size:30px;font-weight:800;margin:8px 0;">${safe(money(progressPayment.amountCents / 100))}</div>
            <div style="font-size:13px;color:#e2e8f0;">Due: ${safe(dueDate || 'Upon receipt')}</div>
          </div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
            <td style="width:50%;font-size:13px;color:#6b7280;">Invoice total<br/><strong style="font-size:18px;color:#0f172a;">${safe(money(total))}</strong></td>
            <td style="width:50%;font-size:13px;color:#6b7280;">Remaining balance<br/><strong style="font-size:18px;color:#0f172a;">${safe(money(balanceDue))}</strong></td>
          </tr></table><p style="font-size:12px;color:#6b7280;margin:12px 0 0;">The requested payment is part of the remaining balance.</p>` : `          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
            <tr>
              <td valign="top" style="width:33.33%;padding:0 12px 0 0;">
                <div style="font-size:12px;font-weight:900;color:#6b7280;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">
                  Total
                </div>
                <div style="font-size:28px;font-weight:900;color:#0f172a;line-height:1.1;">
                  ${safe(money(total))}
                </div>
              </td>

              <td valign="top" style="width:33.33%;padding:0 12px 0 12px;">
                <div style="font-size:12px;font-weight:900;color:#6b7280;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">
                  Balance Due
                </div>
                <div style="font-size:28px;font-weight:900;color:#0f172a;line-height:1.1;">
                  ${safe(money(balanceDue))}
                </div>
              </td>

              <td valign="top" style="width:33.33%;padding:0 0 0 12px;">
                <div style="font-size:12px;font-weight:900;color:#6b7280;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">
                  Due Date
                </div>
                <div style="font-size:18px;font-weight:800;color:#0f172a;line-height:1.3;">
                  ${safe(dueDate || "Upon receipt")}
                </div>
              </td>
            </tr>
          </table>`}
        </div>

        <!-- CTA -->
        <div style="text-align:center;margin:0 0 16px;">
          <a
            href="${safe(invoiceUrl)}"
            style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:800;font-size:14px;line-height:1.4;padding:12px 16px;border-radius:12px;">
            ${progressPayment ? `View &amp; Pay ${safe(money(progressPayment.amountCents / 100))}` : 'View Invoice'}
          </a>
        </div>

        <p style="margin:0;text-align:center;font-size:13px;line-height:1.6;color:#6b7280;">
          If the button doesn’t work, copy and paste this link:
        </p>

        <p style="margin:8px 0 0;text-align:center;font-size:13px;line-height:1.6;color:#2563eb;word-break:break-all;">
          ${safe(invoiceUrl)}
        </p>
      </div>

      <!-- FOOTER -->
      <div style="padding:16px 20px;border-top:1px solid rgba(15,23,42,.08);background:#fafafa;">
        <div style="font-size:13px;line-height:1.6;color:#6b7280;">
          Questions? Reply to this email and we’ll be happy to help.
        </div>
      </div>
    </div>

    <div style="text-align:center;margin-top:14px;font-size:11px;color:#9ca3af;">
      © ${new Date().getFullYear()} ${safe(companyName || "Brushline Services")}. All rights reserved.
    </div>
  </div>
</div>`;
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
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.QUOTE_NOTIFY_FROM || process.env.APPROVAL_NOTIFY_FROM;
    const publicBase = process.env.PUBLIC_INVOICE_BASE_URL;
    const siteUrl = process.env.URL || process.env.DEPLOY_PRIME_URL;

    if (!siteID || !token) {
      return json(500, { error: "Missing Blobs env vars" });
    }

    if (!apiKey || !from) {
      return json(500, { error: "Missing Resend env vars" });
    }

    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Invalid JSON" });
    }

    const invoiceId = safeStr(body.invoiceId);
    if (!invoiceId) {
      return json(400, { error: "invoiceId is required" });
    }

    const invoicesStore = strongStore("invoices", siteID, token);
    const stored = await invoicesStore.getWithMetadata(invoiceId, { type: "json" });
    let invoice = stored?.data;

    if (!invoice) {
      return json(404, { error: "Invoice not found" });
    }

    const recipientMode = body.recipientMode || 'client';
    if (!['client', 'other'].includes(recipientMode)) return json(400, { error: 'Choose a valid email recipient.' });
    if (recipientMode === 'other' && body.paymentType !== 'progress') return json(400, { error: 'Alternate recipients are available for progress payment requests.' });
    if (recipientMode === 'other' && typeof body.recipientEmail !== 'string') return json(400, { error: 'Enter a valid billing recipient email.' });
    const alternateRecipient = recipientMode === 'other';
    const to = alternateRecipient ? body.recipientEmail.trim() : safeStr(invoice.email || invoice?.customer?.email);
    if (!to || !isValidEmail(to)) {
      return json(400, { error: alternateRecipient ? "Enter a valid billing recipient email." : "Invoice does not have a valid client email" });
    }

    if (!invoice.viewToken) {
      return json(400, { error: "Invoice is missing a view token" });
    }

    const base =
      publicBase ||
      (siteUrl ? `${siteUrl.replace(/\/$/, "")}/invoice` : "");

    if (!base) {
      return json(500, { error: "Missing public invoice base URL" });
    }

    const isProgress = body.paymentType === 'progress';
    if (body.paymentType && !['progress', 'balance'].includes(body.paymentType)) return json(400, { error: 'Invalid payment request type' });
    let progressPayment = null;
    if (isProgress) {
      if (Number(body.expectedTotal) !== Number(invoice.grandTotal) || Number(body.expectedPaid) !== Number(invoice.depositPaid || 0)) return json(409, { error: 'Invoice totals changed. Reload before requesting payment.' });
      try { progressPayment = require('../../src/utils/progressPayment').createProgressPayment(invoice, body.percentage); }
      catch (error) { return json(400, { error: error.message }); }
    }
    // Persist the amount before emailing its payment link. CAS preserves concurrent payments.
    if (isProgress || invoice.progressPayment) {
      invoice = { ...invoice, progressPayment, status: invoice.status === 'draft' ? 'sent' : invoice.status };
      const claim = await setJSONIf(invoicesStore, invoiceId, invoice, { onlyIfMatch: stored.etag });
      if (!claim.modified) return json(409, { error: 'Invoice changed. Reload before requesting payment.' });
    }
    const invoiceUrl = `${base.replace(/\/$/, "")}/${encodeURIComponent(invoice.id)}?t=${encodeURIComponent(invoice.viewToken)}`;

    const subject = `${isProgress ? "Progress Payment" : `Invoice ${safeStr(invoice.invoiceNumber) || invoice.id}`} from ${safeStr(invoice.companyName) || "Brushline Services"}`;

    const text = [
      `Hi ${alternateRecipient ? "there" : safeStr(invoice.clientName) || "there"},`,
      ``,
      isProgress ? `Progress Payment requested: ${progressPayment.percentage}% of the invoice total — ${fmtMoney(progressPayment.amountCents / 100)}.` : `Your invoice is ready.`,
      `Invoice #: ${safeStr(invoice.invoiceNumber) || invoice.id}`,
      `Total: ${fmtMoney(invoice.grandTotal)}`,
      `Balance Due: ${fmtMoney(invoice.balanceDue)}`,
      invoice.dueDate ? `Due Date: ${safeStr(invoice.dueDate)}` : `Due Date: Upon receipt`,
      ``,
      `View your invoice here:`,
      invoiceUrl,
      ``,
      `Thank you,`,
      safeStr(invoice.companyName) || "Brushline Services",
    ].join("\n");

    const html = buildInvoiceEmailHtml({
      progressPayment,
      companyName: invoice.companyName || "Brushline Services",
      customerName: alternateRecipient ? "there" : invoice.clientName || "there",
      address: invoice.projectAddress || "",
      total: invoice.grandTotal || 0,
      balanceDue: invoice.balanceDue || 0,
      invoiceUrl,
      invoiceNumber: invoice.invoiceNumber || invoice.id,
      dueDate: invoice.dueDate || "Upon receipt",
    });

    // Generate the same branded PDF used by the public download endpoint and
    // attach it directly so every emailed invoice includes an offline copy.
    const pdfBase64 = await buildInvoicePdfBase64(invoice);
    const invoiceFileNumber = safeStr(invoice.invoiceNumber || invoice.id)
      .replace(/[^a-zA-Z0-9_-]+/g, "-");

    const resend = trackEmail(new Resend(apiKey), { customerId: invoice.customerId, documentId: invoice.id, documentType: "invoice", title: isProgress ? "Progress Payment email" : "Invoice email" });

    const emailResult = await resend.emails.send({
      to,
      from,
      subject,
      text,
      html,
      attachments: [
        {
          filename: `Invoice-${invoiceFileNumber}.pdf`,
          content: Buffer.from(pdfBase64, "base64"),
        },
      ],
    });

    if (emailResult?.error) throw new Error(emailResult.error.message || "Email delivery failed");

    const invoicesIndexStore = strongStore("invoices_index", siteID, token);

    const now = new Date().toISOString();

    // Conditional write on the latest invoice (the email and PDF take a while): a Tap to Pay payment recorded meanwhile
    // is kept, and the status is worked out from that latest copy, as before.
    const sentChange = (current) => ({
    ...current,
    sentAt: now,
    status: current.status === "draft" ? "sent" : current.status || "sent",
    paymentStatus:
        Number(current.depositPaid || 0) >= Number(current.grandTotal || 0)
        ? "paid"
        : Number(current.depositPaid || 0) > 0
            ? "partial"
            : "unpaid",
    updatedAt: now,
    });
    const saved = await updateWithEtag(invoicesStore, invoice.id, (current) => (current ? { value: sentChange(current) } : null));
    const updated = saved.value || sentChange(invoice);

    await updateWithEtag(invoicesIndexStore, invoice.id, (existingIndex) =>
    existingIndex
        ? {
            value: {
            ...existingIndex,
            updatedAt: now,
            status: updated.status,
            paymentStatus: updated.paymentStatus,
            balanceDue: updated.balanceDue,
            },
        }
        : null
    );

    return json(200, { ok: true, sentTo: to, pdfAttached: true, progressPayment });
  } catch (err) {
    console.error("send-invoice-email crashed:", err);
    return json(500, {
      error: "send-invoice-email failed",
      message: err?.message || String(err),
    });
  }
};
