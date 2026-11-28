// Adding a payment to an invoice (shared by record-invoice-payment and the Whop Tap to Pay webhook).
// Money is added in whole cents so balances never pick up float noise.

const cents = (value) => Math.round((Number(value) || 0) * 100);

// What is still owed on the invoice, in cents (same rule the editor and record-invoice-payment use).
function invoiceBalanceCents(invoice) {
  const grandTotal = Number(invoice?.grandTotal || 0);
  const paid = Number(invoice?.depositPaid || 0);
  const balance = invoice?.balanceDue ?? Math.max(0, grandTotal - paid);
  return Math.max(0, cents(balance));
}

// The invoice with `payment` ({ amount, paidAt, … }) appended and its totals and status recomputed.
function withPayment(invoice, payment, nowIso = new Date().toISOString()) {
  const grandTotalCents = cents(invoice.grandTotal || 0);
  const paidCents = cents(invoice.depositPaid || 0) + cents(payment.amount);
  const balanceCents = Math.max(0, grandTotalCents - paidCents);
  const paymentStatus = balanceCents <= 0 ? "paid" : paidCents > 0 ? "partial" : "unpaid";
  return {
    ...invoice,
    payments: [...(Array.isArray(invoice.payments) ? invoice.payments : []), payment],
    depositPaid: paidCents / 100,
    balanceDue: balanceCents / 100,
    paymentStatus,
    paidAt: paymentStatus === "paid" ? invoice.paidAt || payment.paidAt : invoice.paidAt || null,
    updatedAt: nowIso,
  };
}

// Mirrors the payment fields onto the invoice's list row.
async function updateInvoiceIndex(indexStore, invoice) {
  const row = await indexStore.get(invoice.id, { type: "json" });
  if (!row) return;
  await indexStore.setJSON(invoice.id, {
    ...row,
    updatedAt: invoice.updatedAt,
    balanceDue: invoice.balanceDue,
    paymentStatus: invoice.paymentStatus,
  });
}

module.exports = { invoiceBalanceCents, withPayment, updateInvoiceIndex };
