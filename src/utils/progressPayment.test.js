jest.mock('@netlify/blobs', () => ({ getStore: jest.fn() }));
jest.mock('resend', () => ({ Resend: jest.fn() }));
jest.mock('../../netlify/functions/_customer-activity', () => ({ trackEmail: client => client }));
jest.mock('../../netlify/functions/_invoice-pdf', () => ({ buildInvoicePdfBase64: async () => 'cGRm' }));
const { createProgressPayment, progressPaymentDue } = require('./progressPayment');
const balanceCents = invoice => Math.round((invoice.grandTotal - invoice.depositPaid) * 100);
const payableCents = invoice => progressPaymentDue(invoice) ?? balanceCents(invoice);
const canPay = invoice => payableCents(invoice) > 0;
const { handler } = require('../../netlify/functions/send-invoice-email');
const { getStore } = require('@netlify/blobs');
const { Resend } = require('resend');
let invoice, send, etag, conflict;
const context = { clientContext: { user: { sub: 'staff' } } };
const request = overrides => ({ httpMethod: 'POST', body: JSON.stringify({ invoiceId: 'inv', paymentType: 'progress', percentage: 25, expectedTotal: 4000, expectedPaid: 1000, ...overrides }) });
beforeEach(() => {
  Object.assign(process.env, { NETLIFY_SITE_ID: 'site', NETLIFY_AUTH_TOKEN: 'test', RESEND_API_KEY: 'test', QUOTE_NOTIFY_FROM: 'test@example.com', URL: 'https://example.com', STRIPE_SECRET_KEY: '' });
  invoice = { id: 'inv', status: 'sent', grandTotal: 4000, depositPaid: 1000, balanceDue: 3000, email: 'client@example.com', viewToken: 'secret' };
  etag = '1'; conflict = false;
  getStore.mockImplementation(({name}) => ({
    get: async () => name === 'invoices' ? invoice : null,
    getWithMetadata: async () => name === 'invoices' ? { data: invoice, etag } : null,
    set: async (id, text, options) => {
      const value = JSON.parse(text);
      if (conflict || options?.onlyIfMatch !== etag) return { modified: false };
      invoice = value; etag += '1'; return { modified: true };
    }
  }));
  send = jest.fn().mockResolvedValue({ data: { id: 'email' } });
  Resend.mockImplementation(() => ({ emails: { send } }));
});
test('percentage is of full total; only the installment is payable', () => {
  invoice.progressPayment = createProgressPayment(invoice, 25);
  expect(invoice.progressPayment.amountCents).toBe(100000);
  expect(payableCents(invoice)).toBe(100000);
  expect(balanceCents(invoice)).toBe(300000);
  invoice.depositPaid = 1500;
  expect(progressPaymentDue(invoice)).toBe(50000);
  invoice.depositPaid = 2000;
  expect(payableCents(invoice)).toBe(0);
  expect(canPay(invoice)).toBe(false);
  expect(balanceCents(invoice)).toBe(200000);
});
test.each([0, -1, 101, 'bad', 80])('rejects invalid or excessive percentage %s', percent => {
  expect(() => createProgressPayment(invoice, percent)).toThrow();
});
test('rounds once to cents and supports fractional percentages', () => {
  expect(createProgressPayment({ ...invoice, grandTotal: 123.45, depositPaid: 0 }, 12.5).amountCents).toBe(1543);
});
test('emails progress subject, percentage, amount, and invoice PDF without altering totals', async () => {
  expect((await handler(request(), context)).statusCode).toBe(200);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Progress Payment from Brushline Services', text: expect.stringContaining('25% of the invoice total — $1,000.00'), html: expect.stringContaining('Progress payment requested · 25%'), attachments: expect.any(Array) }));
  expect(invoice).toMatchObject({ grandTotal: 4000, depositPaid: 1000, balanceDue: 3000 });
  expect(payableCents(invoice)).toBe(100000);
  const html = send.mock.calls[0][0].html;
  expect(html.indexOf('Progress payment requested')).toBeGreaterThan(html.indexOf('<!-- SUMMARY CARD -->'));
  expect(html).toContain('Remaining balance');
  expect(html).toContain('View &amp; Pay $1,000.00');
});
test('rejects stale totals before sending', async () => {
  invoice.depositPaid = 1500;
  expect((await handler(request(), context)).statusCode).toBe(409);
  expect(send).not.toHaveBeenCalled();
});
test('concurrent update prevents request and email', async () => {
  conflict = true;
  expect((await handler(request(), context)).statusCode).toBe(409);
  expect(send).not.toHaveBeenCalled();
});
test('requires staff authorization', async () => {
  expect((await handler(request(), {})).statusCode).toBe(401);
  expect(send).not.toHaveBeenCalled();
});
test('alternate billing email is the sole recipient and does not change the client email', async () => {
  invoice.clientName = 'Original Client';
  const result = await handler(request({ recipientMode: 'other', recipientEmail: ' designer@example.com ' }), context);
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body).sentTo).toBe('designer@example.com');
  expect(send.mock.calls[0][0].to).toBe('designer@example.com');
  expect(send.mock.calls[0][0].cc).toBeUndefined();
  expect(send.mock.calls[0][0].bcc).toBeUndefined();
  expect(send.mock.calls[0][0].text).toContain('Hi there,');
  expect(invoice.email).toBe('client@example.com');
  expect(invoice.clientName).toBe('Original Client');
});
test.each(['', 'not-an-email', 'a@example.com,b@example.com', 'a@example.com\r\nBcc: b@example.com'])('rejects invalid alternate recipient %s without sending', async recipientEmail => {
  expect((await handler(request({ recipientMode: 'other', recipientEmail }), context)).statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();
  expect(invoice.progressPayment).toBeUndefined();
});
test('explicit client selection ignores a previous alternate address', async () => {
  await handler(request({ recipientMode: 'client', recipientEmail: 'designer@example.com' }), context);
  expect(send.mock.calls[0][0].to).toBe('client@example.com');
});
test('alternate recipient works when the client has no saved email', async () => {
  invoice.email = '';
  expect((await handler(request({ recipientMode: 'other', recipientEmail: 'designer@example.com' }), context)).statusCode).toBe(200);
  expect(invoice.email).toBe('');
});
test('regular invoice email restores full balance request', async () => {
  invoice.progressPayment = createProgressPayment(invoice, 25);
  expect((await handler(request({ paymentType: 'balance' }), context)).statusCode).toBe(200);
  expect(invoice.progressPayment).toBeNull();
  expect(payableCents(invoice)).toBe(300000);
  expect(send.mock.calls[0][0].subject).toBe('Invoice inv from Brushline Services');
});
