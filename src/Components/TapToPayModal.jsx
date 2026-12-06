import React, { useEffect, useMemo, useState } from "react";
import netlifyIdentity from "netlify-identity-widget";
import CrmModal from "./CrmModal";
import { depositCharge } from "../utils/depositFees";
import "../Styling/TapToPay.css";

const MIN_AMOUNT = 0.5;

const fmtMoney = (n) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(n) || 0);

// iPhone/iPad (iPadOS reports itself as a Mac with touch).
const onIos = () => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
};

// Cents from what Oscar typed, or null when it isn't an amount with at most 2 decimals.
function amountCents(text) {
  const t = String(text ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

async function callTapLink(body) {
  const user = netlifyIdentity.currentUser();
  const jwt = user ? await user.jwt() : null;
  if (!jwt) throw new Error("Please log in first.");
  const res = await fetch("/.netlify/functions/create-tap-to-pay-link", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Couldn't create the Tap to Pay link.");
  return data;
}

/**
 * "Collect with Tap to Pay": shows the amount, the card fee the customer pays and the total, then opens the Whop app
 * on the Tap to Pay screen. kind "invoice" takes an editable amount (≤ balance); kind "quote" charges the deposit.
 */
export default function TapToPayModal({ kind, id, title, subtitle, balance, initialAmount, onClose }) {
  const editable = kind === "invoice";
  const [amount, setAmount] = useState(editable ? Number(initialAmount ?? balance ?? 0).toFixed(2) : "");
  const [deposit, setDeposit] = useState(null);
  const [loading, setLoading] = useState(!editable);
  const [opening, setOpening] = useState(false);
  const [err, setErr] = useState("");
  const ios = useMemo(onIos, []);

  // A quote's deposit is decided by the server: ask it for the amount and fee.
  useEffect(() => {
    if (editable) return undefined;
    let live = true;
    callTapLink({ kind, id, preview: true })
      .then((data) => live && setDeposit(data))
      .catch((e) => live && setErr(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [editable, kind, id]);

  const cents = editable ? amountCents(amount) : deposit ? Math.round(deposit.amount * 100) : null;
  const balanceCents = Math.round(Number(balance || 0) * 100);
  let problem = "";
  if (editable) {
    if (cents === null) problem = "Enter an amount like 250 or 250.50.";
    else if (cents < MIN_AMOUNT * 100) problem = `The amount must be at least ${fmtMoney(MIN_AMOUNT)}.`;
    else if (cents > balanceCents) problem = `The amount can't be more than the ${fmtMoney(balance)} balance.`;
  }
  const charge = cents && !problem ? depositCharge(cents / 100, "card") : null;

  const close = () => {
    if (!opening) onClose();
  };

  const open = async () => {
    try {
      setOpening(true);
      setErr("");
      const data = await callTapLink({ kind, id, ...(editable ? { amount: (cents / 100).toFixed(2) } : {}) });
      // Universal link: opens the Whop app on the Tap to Pay screen when it's installed, else Whop's web checkout.
      window.location.href = data.url;
      setOpening(false);
    } catch (e) {
      setErr(e.message || "Couldn't create the Tap to Pay link.");
      setOpening(false);
    }
  };

  return (
    <CrmModal label="Collect with Tap to Pay" className="ttp-backdrop" onMouseDown={close}>
      <div className="ttp-dialog" role="dialog" aria-modal="true" aria-labelledby="ttp-title" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head ttp-head">
          <div>
            <h2 id="ttp-title">{title}</h2>
            {subtitle ? <p className="modal-sub">{subtitle}</p> : null}
          </div>
          <button type="button" className="payment-close" aria-label="Close" onClick={close}>×</button>
        </div>
        <div className="ttp-body">
          {editable ? (
            <div className="ttp-field">
              <label htmlFor="ttp-amount">Amount toward the invoice</label>
              <div className="ttp-amount-row">
                <span aria-hidden="true">$</span>
                <input
                  id="ttp-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  aria-describedby="ttp-amount-help"
                  autoFocus
                />
              </div>
              <div id="ttp-amount-help" className={problem ? "ttp-help ttp-error-text" : "ttp-help"}>
                {problem || `Balance due ${fmtMoney(balance)}. Lower it for a partial payment.`}
              </div>
            </div>
          ) : null}

          {loading ? <div className="ttp-help">Loading the deposit…</div> : null}

          {charge ? (
            <dl className="ttp-summary">
              <div>
                <dt>{editable ? "Payment" : "Deposit"}</dt>
                <dd>{fmtMoney(charge.deposit)}</dd>
              </div>
              <div>
                <dt>Card processing fee</dt>
                <dd>{fmtMoney(charge.fee)}</dd>
              </div>
              <div className="ttp-total">
                <dt>Customer pays</dt>
                <dd>{fmtMoney(charge.total)}</dd>
              </div>
            </dl>
          ) : null}

          <p className={ios ? "ttp-note" : "ttp-note ttp-note-strong"}>
            {ios
              ? "Open this on the iPhone signed into your Whop app. The payment records itself."
              : "Tap to Pay works from your iPhone. Open this on the iPhone signed into your Whop app."}
          </p>

          {err ? <div className="ttp-error" role="alert">{err}</div> : null}

          <div className="crm-dialog-actions ttp-actions">
            <button type="button" className="crm-dialog-secondary" onClick={close} disabled={opening}>Cancel</button>
            <button type="button" className="crm-dialog-primary" onClick={open} disabled={opening || loading || !charge}>
              {opening ? "Opening Whop…" : "Open Whop Tap to Pay"}
            </button>
          </div>
        </div>
      </div>
    </CrmModal>
  );
}
