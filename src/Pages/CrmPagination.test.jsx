import React from 'react';
import { render as renderView, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FindEstimates from './Estimates/FindEstimates';
import FindInvoices from './Invoices/FindInvoices';
import CustomersList from './Customers/CustomersList';
import CustomerActivity from './Customers/CustomerActivity';
import LeadsList from './Leads/LeadsList';

const render = element => renderView(<MemoryRouter>{element}</MemoryRouter>);
jest.mock('netlify-identity-widget', () => ({ currentUser: () => ({ jwt: async () => 'token' }) }));
const records = Array.from({ length: 25 }, (_, i) => ({ id: `id-${i + 1}`, quoteNumber: `Q-${i + 1}`, invoiceNumber: `I-${i + 1}`, clientName: `Client ${i + 1}`, fullName: `Client ${i + 1}`, jobType: 'interior', status: 'approved', grandTotal: 100, createdAt: '2026-11-01', email: 'test@example.com', phone: '2395551234' }));
function mockResponse(data) { global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => data }); }

test('estimate desktop/mobile lists show 20 records and select-all never selects hidden pages', async () => {
  mockResponse({ items: records });
  const { container } = render(<FindEstimates />);
  await screen.findByText('Showing 1–20 of 25 estimates');
  expect(container.querySelectorAll('.fe-table tbody tr')).toHaveLength(20);
  expect(container.querySelectorAll('.fe-mobile-card')).toHaveLength(20);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all estimates shown' }));
  expect(screen.getByText('20 selected')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(container.querySelectorAll('.fe-table tbody tr')).toHaveLength(5);
  expect(screen.queryByRole('region', { name: 'Selected estimate actions' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Search estimates'), { target: { value: 'Q-25' } });
  expect(screen.getByText('Showing 1–1 of 1 estimates')).toBeTruthy();
});

test('invoice desktop and mobile lists share pagination and search all results', async () => {
  mockResponse({ items: records });
  const { container } = render(<FindInvoices />);
  await screen.findByText('Showing 1–20 of 25 invoices');
  expect(container.querySelectorAll('tbody tr')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(container.querySelectorAll('tbody tr')).toHaveLength(5);
  fireEvent.change(screen.getByLabelText('Search invoices'), { target: { value: 'I-25' } });
  expect(screen.getByText('Showing 1–1 of 1 invoices')).toBeTruthy();
});

test('customers request the full directory and paginate both layouts', async () => {
  mockResponse({ items: records });
  const { container } = render(<CustomersList />);
  await screen.findByText('Showing 1–20 of 25 customers');
  expect(fetch.mock.calls[0][0]).toContain('all=true');
  expect(container.querySelectorAll('tbody tr')).toHaveLength(20);
  expect(container.querySelectorAll('.customers-mobile-card')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(container.querySelectorAll('tbody tr')).toHaveLength(5);
  fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'Client 25' } });
  expect(screen.getByText('Showing 1–1 of 1 customers')).toBeTruthy();
});

test('leads are limited to 20 cards per page', async () => {
  mockResponse({ leads: records });
  const { container } = render(<LeadsList />);
  await screen.findByText('Showing 1–20 of 25 leads');
  expect(container.querySelectorAll('.lead-card')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(container.querySelectorAll('.lead-card')).toHaveLength(5);
});

test('customer activity filter resets pagination and retains all matching events', async () => {
  mockResponse({ items: records.map((item, i) => ({ ...item, at: '2026-11-01', title: `Event ${i}`, type: i === 24 ? 'email' : 'customer' })) });
  render(<CustomerActivity customer={{ id: 'one', fullName: 'Customer' }} onBack={() => {}} />);
  await screen.findByText('Showing 1–20 of 25 activity records');
  expect(screen.getAllByRole('listitem')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(5);
  fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'email' } });
  expect(screen.getByText('Showing 1–1 of 1 activity records')).toBeTruthy();
});
