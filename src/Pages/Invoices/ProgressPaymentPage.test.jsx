import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PublicInvoicePage from './PublicInvoicePage';
jest.mock('react-router-dom', () => ({ useParams: () => ({ id: 'inv' }), useSearchParams: () => [new URLSearchParams('t=secret')] }));
jest.mock('../../Components/PdfPrintPreview', () => () => null);
const invoice = { id: 'inv', invoiceNumber: '100', grandTotal: 4000, depositPaid: 1000, balanceDue: 3000, status: 'sent', progressPaymentAvailable: true, paymentDue: 1000, progressPayment: { percentage: 25, amountCents: 100000, createdAt: 'request-1' }, progressCharge: { depositCents: 100000, totalCents: 102711, fee: 27.11, total: 1027.11 } };
test('pay button shows installment and discloses fee before opening browser checkout', async () => {
  const original = window.location;
  delete window.location; window.location = { assign: jest.fn() };
  try {
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => invoice }).mockResolvedValueOnce({ ok: true, json: async () => ({ url: 'https://whop.com/checkout/plan_test' }) });
    render(<PublicInvoicePage />);
    const pay = await screen.findByRole('button', { name: 'Pay $1,000.00' });
    expect(screen.getByText(/Card processing fee: \$27.11/)).toBeTruthy();
    fireEvent.click(pay);
    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith('https://whop.com/checkout/plan_test'));
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ id: 'inv', t: 'secret', expectedAmount: 100000, expectedTotal: 102711, requestCreatedAt: 'request-1' });
  } finally { window.location = original; }
});
test('completed progress payment has no pay button', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ...invoice, paymentDue: 0, progressPaymentAvailable: false }) });
  render(<PublicInvoicePage />);
  await screen.findByText(/Progress Payment received/);
  expect(screen.queryByRole('button', { name: /^Pay / })).toBeNull();
});
test('checkout failure is visible and allows retry', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => invoice }).mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Refresh to review the new amount.' }) });
  render(<PublicInvoicePage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pay $1,000.00' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Refresh to review the new amount.');
  expect(screen.getByRole('button', { name: 'Pay $1,000.00' }).disabled).toBe(false);
});
