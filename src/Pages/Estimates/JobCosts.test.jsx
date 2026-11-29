import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { JobCosts } from './JobCosts';
jest.mock('netlify-identity-widget', () => ({ currentUser: () => ({ jwt: async () => 'token' }) }));
const initial = { quote: { id: 'q1', quoteNumber: 'Q1', clientName: 'Customer', status: 'approved', grandTotal: 5000 }, plan: null, revision: 0 };
const response = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });
const savedPlan = { labor: [{ description: 'Painter', hours: 40, hourlyCost: 40 }], materials: 700, subcontractors: 300, otherCosts: 150, salesTax: 0, reviewed: true, notes: '' };

test('new plans with missing costs do not show a misleading profit; reviewed costs save with authentication', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(response(initial)).mockImplementation(async (url, options) => response({ ...initial, plan: JSON.parse(options.body).plan, revision: 1, updatedAt: '2026-11-28' }));
  render(<JobCosts quoteId="q1" />);
  await screen.findByText('Job Costs · #Q1');
  expect(screen.getByText('Not reviewed')).toBeTruthy();
  for (const [label, value] of [['Worker or task 1', 'Painter'], ['Hours 1', '40'], ['Hourly cost 1 ($)', '40'], ['Materials ($)', '700'], ['Subcontractors ($)', '300'], ['Other direct costs ($)', '150']]) {
    fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } });
  }
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText('$2,250.00')).toBeTruthy();
  expect(screen.getByText('45%')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save cost plan' }));
  await screen.findByText('Job cost plan saved.');
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer token');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ id: 'q1', revision: 0, plan: savedPlan });
  fireEvent.change(screen.getByLabelText('Materials ($)', { exact: false }), { target: { value: '800' } });
  expect(screen.getByRole('checkbox').checked).toBe(false);
  expect(screen.getByText('Not reviewed')).toBeTruthy();
});
test('saved costs reload and a conflict preserves edits without claiming success', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(response({ ...initial, plan: savedPlan, revision: 2 })).mockResolvedValueOnce(response({ error: 'Changed in another session' }, false, 409));
  render(<JobCosts quoteId="q1" />);
  await screen.findByText('45%');
  fireEvent.change(screen.getByLabelText('Planning notes'), { target: { value: 'Keep this note' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save cost plan' }));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Planning notes').value).toBe('Keep this note');
  expect(screen.queryByText('Job cost plan saved.')).toBeNull();
  expect(screen.getByRole('button', { name: 'Reload saved plan' })).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save cost plan' }).disabled).toBe(true));
});
test('failed load offers retry and never exposes an editable empty cost plan', async () => {
  global.fetch = jest.fn().mockResolvedValue(response({ error: 'Please log in first.' }, false, 401));
  render(<JobCosts quoteId="q1" />);
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save cost plan' })).toBeNull();
});
