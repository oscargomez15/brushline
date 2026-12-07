jest.mock('../../netlify/functions/_blob-update', () => ({ strongStore: jest.fn() }));
jest.mock('../../netlify/functions/create-tap-to-pay-link', () => ({ createLink: jest.fn() }));
const { strongStore } = require('../../netlify/functions/_blob-update');
const { createLink } = require('../../netlify/functions/create-tap-to-pay-link');
const { handler } = require('../../netlify/functions/create-progress-checkout');
const { depositCharge } = require('./depositFees');
let invoice, get;
const charge = depositCharge(1000, 'card');
const request = (overrides = {}) => ({ httpMethod: 'POST', body: JSON.stringify({ id: 'inv', t: 'secret', expectedAmount: 100000, expectedTotal: charge.totalCents, requestCreatedAt: 'request-1', ...overrides }) });
beforeEach(() => {
  invoice = { id: 'inv', viewToken: 'secret', status: 'sent', grandTotal: 4000, depositPaid: 1000, progressPayment: { amountCents: 100000, targetPaidCents: 200000, createdAt: 'request-1' } };
  get = jest.fn(async () => invoice);
  strongStore.mockReturnValue({ get });
  createLink.mockReset().mockResolvedValue({ statusCode: 200, body: JSON.stringify({ amount: 1000, total: charge.total, url: 'https://whop.com/checkout/plan_test?ttp=1&metadata[tap]=test' }) });
});
test('creates browser checkout only for the authorized installment with server-set amount', async () => {
  const result = await handler(request({ amount: 1, kind: 'quote' }));
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body).url).toBe('https://whop.com/checkout/plan_test');
  expect(JSON.parse(createLink.mock.calls[0][0].body)).toEqual({ kind: 'invoice', id: 'inv', amount: '1000.00' });
});
test('invalid token never creates checkout', async () => {
  expect((await handler(request({ t: 'wrong' }))).statusCode).toBe(403);
  expect(createLink).not.toHaveBeenCalled();
});
test.each(['draft', 'void', 'cancelled'])('blocks %s invoices', async status => {
  invoice.status = status;
  expect((await handler(request())).statusCode).toBe(409);
  expect(createLink).not.toHaveBeenCalled();
});
test('fully paid installment cannot be charged again', async () => {
  invoice.depositPaid = 2000;
  expect((await handler(request())).statusCode).toBe(409);
  expect(createLink).not.toHaveBeenCalled();
});
test.each([{ expectedTotal: 1 }, { expectedAmount: 1 }, { requestCreatedAt: 'old' }])('rejects stale or manipulated amounts %j', async override => {
  expect((await handler(request(override))).statusCode).toBe(409);
  expect(createLink).not.toHaveBeenCalled();
});
test('concurrent payment prevents exposing the old checkout', async () => {
  get.mockResolvedValueOnce(invoice).mockResolvedValueOnce({ ...invoice, depositPaid: 1500 });
  expect((await handler(request())).statusCode).toBe(409);
});
test('does not expose an unexpected checkout destination', async () => {
  createLink.mockResolvedValue({ statusCode: 200, body: JSON.stringify({ amount: 1000, total: charge.total, url: 'https://example.com' }) });
  expect((await handler(request())).statusCode).toBe(500);
});
