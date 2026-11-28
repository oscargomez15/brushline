// Deposit processing fees passed to the customer (shared by the quote page and the Netlify functions).
// The charge is grossed up so that, after Whop takes its fees from the WHOLE charge, Brushline nets the deposit.
// All math is in whole cents so the amount shown is exactly the amount charged.

// Brushline's Whop rates: change them here only.
const DEPOSIT_FEES = {
  CARD_PERCENT: 0.026, // card processing rate (Whop takes it on the whole charge)
  CARD_FIXED: 0.37, // $0.30 per card payment + $0.07 Radar
  CARD_3DS_FIXED: 0.03, // 3D Secure, charged by Whop only when the bank asks for it; always covered so Brushline never nets less
  ACH_PERCENT: 0.015, // Bank ACH rate
  ACH_CAP: 5, // Bank ACH fee is capped at $5
};

const DEPOSIT_METHODS = ["card", "ach"];

function toCents(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

const basisPoints = (percent) => Math.round(percent * 10000);

// Smallest whole-cent charge C with C - percent*C >= target, i.e. ceil(target / (1 - percent)).
function grossUp(targetCents, percent) {
  const bp = basisPoints(percent);
  return Math.ceil((targetCents * 10000) / (10000 - bp));
}

function totalCents(method, depositCents, fees = DEPOSIT_FEES) {
  if (!(depositCents > 0)) return 0;
  if (method === "ach") {
    const capCents = toCents(fees.ACH_CAP);
    const total = grossUp(depositCents, fees.ACH_PERCENT);
    return total - depositCents > capCents ? depositCents + capCents : total;
  }
  const fixedCents = toCents(fees.CARD_FIXED) + toCents(fees.CARD_3DS_FIXED);
  return grossUp(depositCents + fixedCents, fees.CARD_PERCENT);
}

// { method, depositCents, feeCents, totalCents, deposit, fee, total } for a deposit in dollars.
function depositCharge(deposit, method = "card", fees = DEPOSIT_FEES) {
  const m = method === "ach" ? "ach" : "card";
  const depositCents = toCents(deposit);
  const total = depositCents > 0 ? totalCents(m, depositCents, fees) : 0;
  const fee = total - depositCents > 0 ? total - depositCents : 0;
  return {
    method: m,
    depositCents,
    feeCents: fee,
    totalCents: depositCents + fee,
    deposit: depositCents / 100,
    fee: fee / 100,
    total: (depositCents + fee) / 100,
  };
}

module.exports = { DEPOSIT_FEES, DEPOSIT_METHODS, depositCharge, toCents };
