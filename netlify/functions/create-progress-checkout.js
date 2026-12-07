const { strongStore } = require('./_blob-update');
const { progressPaymentDue } = require('../../src/utils/progressPayment');
const { depositCharge } = require('../../src/utils/depositFees');
const { createLink } = require('./create-tap-to-pay-link');
const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Invalid JSON' }); }
  if (typeof body.id !== 'string' || typeof body.t !== 'string' || !body.id || !body.t) return json(400, { error: 'Missing invoice link details.' });
  try {
    const invoices = strongStore('invoices', process.env.NETLIFY_SITE_ID, process.env.NETLIFY_AUTH_TOKEN);
    const invoice = await invoices.get(body.id, { type: 'json' });
    if (!invoice?.viewToken || invoice.viewToken !== body.t) return json(403, { error: 'Invalid invoice link.' });
    if (['draft', 'void', 'voided', 'cancelled', 'canceled'].includes(invoice.status)) return json(409, { error: 'This invoice is not available for payment.' });
    const due = progressPaymentDue(invoice);
    if (!(due >= 50)) return json(409, { error: 'No payable progress payment remains. Refresh the invoice or contact Brushline.' });
    const charge = depositCharge(due / 100, 'card');
    if (body.expectedAmount !== due || body.expectedTotal !== charge.totalCents || body.requestCreatedAt !== invoice.progressPayment.createdAt) return json(409, { error: 'Your payment request changed. Refresh the invoice to review the current amount.' });

    // The public token authorizes only this invoice's current installment. Reuse the
    // existing Whop link ledger and webhook reconciliation, with a server-set amount.
    const result = await createLink({ httpMethod: 'POST', body: JSON.stringify({ kind: 'invoice', id: body.id, amount: (due / 100).toFixed(2) }) }, { sub: 'customer-invoice-link' }, { progress: true });
    if (result.statusCode !== 200) return json(result.statusCode, { error: 'Unable to open secure checkout. Please try again or contact Brushline.' });
    const latest = await invoices.get(body.id, { type: 'json' });
    if (!latest || latest.viewToken !== body.t || progressPaymentDue(latest) !== due || latest.progressPayment?.createdAt !== invoice.progressPayment.createdAt || ['draft','void','voided','cancelled','canceled'].includes(latest.status)) return json(409, { error: 'The invoice changed while opening checkout. Refresh before paying.' });
    const data = JSON.parse(result.body);
    if (Math.round(data.amount * 100) !== due || Math.round(data.total * 100) !== charge.totalCents) throw new Error('Checkout amount mismatch');
    const url = new URL(data.url);
    if (url.protocol !== 'https:' || !['whop.com', 'sandbox.whop.com'].includes(url.hostname)) throw new Error('Unexpected checkout host');
    // Customers need browser checkout, not the merchant's Tap to Pay app.
    url.search = '';
    return json(200, { url: url.toString() });
  } catch (error) {
    console.error('Progress checkout failed', error.message);
    return json(500, { error: 'Unable to open secure checkout. Please try again or contact Brushline.' });
  }
};
