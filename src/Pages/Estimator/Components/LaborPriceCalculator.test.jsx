import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import LaborPriceCalculator from './LaborPriceCalculator';

test.each([[35, '1000.00'], [45, '1181.82'], [55, '1444.44']])('applies a true %s percent margin', (margin, expected) => {
  const apply = jest.fn();
  render(<LaborPriceCalculator onApply={apply} />);
  fireEvent.click(screen.getByText('Calculate price'));
  fireEvent.change(screen.getByLabelText('Total labor hours'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Labor cost per hour ($)'), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText('Material cost ($)'), { target: { value: '150' } });
  fireEvent.change(screen.getByLabelText('Profit margin (%)'), { target: { value: String(margin) } });
  fireEvent.click(screen.getByText('Use price for this item'));
  expect(apply).toHaveBeenCalledWith(expected);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('rejects missing labor rate, negative costs and out-of-range margins', () => {
  render(<LaborPriceCalculator onApply={jest.fn()} />);
  fireEvent.click(screen.getByText('Calculate price'));
  const apply = screen.getByText('Use price for this item');
  expect(apply.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Total labor hours'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Material cost ($)'), { target: { value: '150' } });
  expect(apply.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Labor cost per hour ($)'), { target: { value: '50' } });
  for (const value of ['34', '56', '']) {
    fireEvent.change(screen.getByLabelText('Profit margin (%)'), { target: { value } });
    expect(apply.disabled).toBe(true);
  }
  fireEvent.change(screen.getByLabelText('Profit margin (%)'), { target: { value: '45' } });
  fireEvent.change(screen.getByLabelText('Material cost ($)'), { target: { value: '-1' } });
  expect(apply.disabled).toBe(true);
});
