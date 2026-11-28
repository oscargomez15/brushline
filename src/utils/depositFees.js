// Deposit processing fees passed to the customer (shared by the quote page and the Netlify functions).
// Card: 2.6% + $0.30 + $0.07 per payment. Bank transfer (ACH): 1.5%, capped at $5.
// All math is in whole cents so the amount shown is exactly the amount charged.

const DEPOSIT_METHODS = ["card", "ach"];

function toCents(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function feeCents(method, depositCents) {
  if (!(depositCents > 0)) return 0;
  if (method === "ach") return Math.min(500, Math.round((depositCents * 15) / 1000));
  return Math.round((depositCents * 26) / 1000) + 37;
}

// { method, depositCents, feeCents, totalCents, deposit, fee, total } for a deposit in dollars.
function depositCharge(deposit, method = "card") {
  const m = method === "ach" ? "ach" : "card";
  const depositCents = toCents(deposit);
  const fee = feeCents(m, depositCents);
  const totalCents = depositCents + fee;
  return {
    method: m,
    depositCents,
    feeCents: fee,
    totalCents,
    deposit: depositCents / 100,
    fee: fee / 100,
    total: totalCents / 100,
  };
}

module.exports = { DEPOSIT_METHODS, depositCharge, toCents };
