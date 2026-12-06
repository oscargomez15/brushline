const cents = value => Math.round(Number(value) * 100);

function createProgressPayment(invoice, percentage) {
  const percent = Number(percentage);
  const total = cents(invoice.grandTotal);
  const paid = cents(invoice.depositPaid || 0);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error('Enter a percentage greater than 0 and no more than 100.');
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(paid) || total <= 0 || paid < 0) throw new Error('Invalid invoice totals.');
  if (['void', 'voided', 'cancelled', 'canceled'].includes(invoice.status)) throw new Error('This invoice cannot accept payment requests.');
  const amountCents = Math.round(total * percent / 100);
  if (amountCents < 1) throw new Error('The progress payment must be at least $0.01.');
  if (amountCents > total - paid) throw new Error('The requested payment exceeds the remaining balance. Choose a smaller percentage.');
  return { percentage: percent, amountCents, targetPaidCents: paid + amountCents, createdAt: new Date().toISOString() };
}

function progressPaymentDue(invoice) {
  if (!invoice?.progressPayment) return null;
  const total = cents(invoice.grandTotal), paid = cents(invoice.depositPaid || 0);
  const target = invoice.progressPayment.targetPaidCents;
  if (![total, paid, target].every(Number.isSafeInteger)) throw new Error('Invalid progress payment.');
  return Math.max(0, Math.min(total - paid, target - paid));
}

module.exports = { createProgressPayment, progressPaymentDue };
