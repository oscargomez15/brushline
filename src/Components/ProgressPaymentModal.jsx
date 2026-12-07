import { useState } from 'react';
import { createPortal } from 'react-dom';
import CrmModal from './CrmModal';
import '../Styling/ProgressPaymentModal.css';

const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
export default function ProgressPaymentModal({ invoice, busy, error, onCard, onClose }) {
  const [method, setMethod] = useState(invoice.progressPaymentAvailable ? 'card' : 'check');
  const close = () => { if (!busy) onClose(); };
  return createPortal(<CrmModal label="Progress payment methods" onDismiss={close} onClick={close}>
    <section className="progress-method-modal">
      <header><div><h2>Progress payment</h2><p>{money(invoice.paymentDue)} · Invoice #{invoice.invoiceNumber || invoice.id}</p></div><button type="button" aria-label="Close payment methods" onClick={close} disabled={busy}>×</button></header>
      <div className="progress-request-details">
        <p><strong>{invoice.progressPayment.percentage}% of the invoice total</strong> was requested as a progress payment.</p>
        <dl>
          <div><dt>Invoice total</dt><dd>{money(invoice.grandTotal)}</dd></div>
          <div><dt>Originally requested</dt><dd>{money(invoice.progressPayment.amountCents / 100)}</dd></div>
          <div><dt>Progress payment due</dt><dd>{money(invoice.paymentDue)}</dd></div>
          <div><dt>Remaining job balance</dt><dd>{money(invoice.balanceDue)}</dd></div>
        </dl>
        <p>This payment is part of the remaining job balance.</p>
      </div>
      <fieldset disabled={busy}><legend>How would you like to pay?</legend>
        {invoice.progressPaymentAvailable && <label><input type="radio" name="progress-method" checked={method === 'card'} onChange={() => setMethod('card')} /><span><strong>Card</strong><small>Secure online checkout</small></span></label>}
        <label><input type="radio" name="progress-method" checked={method === 'zelle'} onChange={() => setMethod('zelle')} /><span><strong>Zelle</strong><small>No processing fee</small></span></label>
        <label><input type="radio" name="progress-method" checked={method === 'check'} onChange={() => setMethod('check')} /><span><strong>Check</strong><small>No processing fee</small></span></label>
      </fieldset>
      <div className="progress-method-details">
        {method === 'card' ? <><dl><div><dt>Progress payment</dt><dd>{money(invoice.paymentDue)}</dd></div><div><dt>Card processing fee</dt><dd>{money(invoice.progressCharge.fee)}</dd></div><div><dt>Total at checkout</dt><dd>{money(invoice.progressCharge.total)}</dd></div></dl><p>You’ll review and confirm your payment in secure checkout.</p></> : method === 'zelle' ? <><h3>Pay with Zelle</h3><p>Send <strong>{money(invoice.paymentDue)}</strong> to <strong>239-777-3713</strong> for Brushline Services.</p><p>Include invoice #{invoice.invoiceNumber || invoice.id} in the memo.</p></> : <><h3>Pay by check</h3><p>Make your check for <strong>{money(invoice.paymentDue)}</strong> payable to <strong>Brushline Services</strong>.</p><p>3261 Magnolia Pond Dr #104<br />Naples, FL 34116</p><p>Include invoice #{invoice.invoiceNumber || invoice.id} in the memo.</p></>}
        {method !== 'card' && <p>Your balance updates after we receive and record your payment.</p>}
        {error && method === 'card' && <p role="alert">{error}</p>}
      </div>
      <footer>{method === 'card' ? <button type="button" disabled={busy} onClick={onCard}>{busy ? 'Opening secure checkout…' : `Continue to checkout · ${money(invoice.progressCharge.total)}`}</button> : <button type="button" onClick={close}>Done</button>}</footer>
    </section>
  </CrmModal>, document.body);
}
