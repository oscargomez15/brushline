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
    expect(screen.queryByText('Card processing fee')).toBeNull();
    expect(screen.queryByText('25% of the invoice total')).toBeNull();
    fireEvent.click(pay);
    expect(screen.getByRole('dialog', {name:'Progress payment methods'})).toBeTruthy();
    expect(screen.getByText('25% of the invoice total')).toBeTruthy();
    expect(screen.getByText('Originally requested')).toBeTruthy();
    expect(screen.getByText('Remaining job balance')).toBeTruthy();
    expect(screen.getByText('Card processing fee')).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', {name:/Continue to checkout/}));
    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith('https://whop.com/checkout/plan_test'));
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ id: 'inv', t: 'secret', expectedAmount: 100000, expectedTotal: 102711, requestCreatedAt: 'request-1' });
  } finally { window.location = original; }
});
test('completed progress payment has no pay button', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ...invoice, paymentDue: 0, progressPaymentAvailable: false }) });
  render(<PublicInvoicePage />);
  await screen.findByText(/Progress payment received/);
  expect(screen.queryByRole('button', { name: /^Pay / })).toBeNull();
});
test('checkout failure is visible and allows retry', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => invoice }).mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Refresh to review the new amount.' }) });
  render(<PublicInvoicePage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pay $1,000.00' }));
  fireEvent.click(screen.getByRole('button', {name:/Continue to checkout/}));
  expect((await screen.findByRole('alert')).textContent).toBe('Refresh to review the new amount.');
  expect(screen.getByRole('button', { name: 'Pay $1,000.00' }).disabled).toBe(false);
});

test('Zelle and check show instructions without starting a payment', async () => {
  global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>invoice});
  render(<PublicInvoicePage />);
  fireEvent.click(await screen.findByRole('button',{name:'Pay $1,000.00'}));
  fireEvent.click(screen.getByRole('radio',{name:/Zelle/}));
  expect(screen.getByText('239-777-3713')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio',{name:/Check/}));
  expect(screen.getByText(/3261 Magnolia Pond/)).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Done'}));
  expect(screen.queryByRole('dialog')).toBeNull();
});
