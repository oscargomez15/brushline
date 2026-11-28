// What the invoice editor does when it re-reads an open invoice (after Tap to Pay, or when the window comes back):
// the stored invoice may have been paid meanwhile (the Whop webhook records taps on the server).

// What says whether the stored invoice was paid since it was loaded.
function paymentSignature(inv) {
  return JSON.stringify([
    (Array.isArray(inv?.payments) ? inv.payments : []).map((p) => p?.id || p?.whopPaymentId || ""),
    Number(inv?.balanceDue) || 0,
    inv?.paymentStatus || "",
  ]);
}

// "keep" (nothing was paid), "replace" (show the stored invoice) or "note" (paid, but the form has unsaved edits:
// say so instead of overwriting them).
function refreshDecision(current, fresh, dirty) {
  if (!fresh || paymentSignature(fresh) === paymentSignature(current)) return "keep";
  return dirty ? "note" : "replace";
}

const PAID_WHILE_OPEN_NOTE = "This invoice was paid while open — reload to see it.";

module.exports = { paymentSignature, refreshDecision, PAID_WHILE_OPEN_NOTE };
