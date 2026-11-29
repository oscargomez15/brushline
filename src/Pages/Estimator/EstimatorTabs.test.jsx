import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Estimator from './Estimator';

jest.mock('netlify-identity-widget', () => ({ currentUser: () => ({ jwt: async () => 'token' }) }));
jest.mock('./Components/InteriorEstimator', () => ({ InteriorEstimator: () => <input aria-label="Estimate working value" defaultValue="Original" /> }));
jest.mock('./Components/ExteriorEstimator', () => () => null);
jest.mock('./Components/HandymanEstimator', () => () => null);
jest.mock('./Components/StartEstimate', () => ({ StartEstimate: () => null }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('jobType', 'interior');
  localStorage.setItem('estimateStep', 'calculator');
  localStorage.setItem('estimateMethod', 'detailed');
  localStorage.setItem('estimateCustomer', JSON.stringify({ firstName: 'Test', lastName: 'Customer', address: 'Test address' }));
});

test('switching estimate tabs preserves calculator and unsaved cost inputs and supports keyboard navigation', async () => {
  const quote = { id: 'q1', quoteNumber: 'Q1', clientName: 'Customer', jobType: 'interior', grandTotal: 5000, estimatorData: { areas: [] } };
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ quote, plan: null, revision: 0 }) });
  render(<MemoryRouter initialEntries={[{ pathname: '/crm/estimator', state: { editingQuoteData: quote } }]}><Estimator /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Estimate working value'), { target: { value: 'Unsaved estimate' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Job Costs' }));
  await screen.findByLabelText('Hours 1');
  fireEvent.change(screen.getByLabelText('Hours 1'), { target: { value: '24' } });
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Job Costs' }), { key: 'ArrowLeft' });
  expect(screen.getByRole('tab', { name: 'Estimate' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('Estimate working value').value).toBe('Unsaved estimate');
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Estimate' }), { key: 'End' });
  expect(screen.getByLabelText('Hours 1').value).toBe('24');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('unsaved estimates explain that the quote must be saved before costs can be attached', () => {
  render(<MemoryRouter><Estimator /></MemoryRouter>);
  expect(screen.getByRole('tab', { name: 'Job Costs' }).disabled).toBe(true);
  expect(screen.getByText('Save your estimate first, then open Job Costs from the estimates list.')).toBeTruthy();
});

test('General Install opens its calculator directly from compact service cards',()=>{localStorage.setItem('estimateStep','jobType');render(<MemoryRouter><Estimator/></MemoryRouter>);expect(screen.queryByText('Rooms, ceilings, trim, doors, and complete interiors.')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'General Install'}));expect(localStorage.getItem('jobType')).toBe('general_install');expect(localStorage.getItem('estimateStep')).toBe('calculator');expect(localStorage.getItem('estimateMethod')).toBe('quick');});
