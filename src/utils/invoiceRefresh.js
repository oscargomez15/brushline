// What the invoice editor does when it re-reads an open invoice (after Tap to Pay, or when the window comes back):
// the stored invoice may have been paid meanwhile (the Whop webhook records taps on the server).

// What says whether money on the stored invoice changed since the editor's baseline: only the amounts received and
// due and the payment status (not the payment rows: saving an invoice rebuilds it without them, which isn't a payment).
const cents = (v) => Math.round((Number(v) || 0) * 100);
function paymentSignature(inv) {
  return JSON.stringify([cents(inv?.depositPaid), cents(inv?.balanceDue), inv?.paymentStatus || ""]);
}

// `current` is the editor's baseline: the invoice as the server last returned it (load, reload, after a save).
// "keep" (nothing was paid), "replace" (show the stored invoice) or "note" (paid, but the form has unsaved edits:
// say so instead of overwriting them).
function refreshDecision(current, fresh, dirty) {
  if (!fresh || paymentSignature(fresh) === paymentSignature(current)) return "keep";
  return dirty ? "note" : "replace";
}

// Right before a save: true when the stored invoice was paid since the form loaded it. Saving would write the form's
// older payments/balance over the new payment, so the save stops and the reload note shows instead.
function paidSinceLoaded(loaded, fresh) {
  return Boolean(fresh) && paymentSignature(fresh) !== paymentSignature(loaded);
}

const PAID_WHILE_OPEN_NOTE = "This invoice was paid while open — reload to see it.";

module.exports = { paymentSignature, refreshDecision, paidSinceLoaded, PAID_WHILE_OPEN_NOTE };
