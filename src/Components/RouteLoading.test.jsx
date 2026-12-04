import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RouteLoading from './RouteLoading';

test.each(['/painting','/interior-painting/naples','/exterior-painting','/quote/example','/invoice/example','/login'])('public route %s never displays the CRM loader', path => {
  const { container } = render(<MemoryRouter initialEntries={[path]}><RouteLoading /></MemoryRouter>);
  expect(screen.getByRole('status').textContent).toContain('Loading page');
  expect(container.querySelector('.crm-loading')).toBeNull();
});
test('CRM routes retain the established loading animation', () => {
  const { container } = render(<MemoryRouter initialEntries={['/crm/dashboard']}><RouteLoading /></MemoryRouter>);
  expect(container.querySelector('.crm-loading')).not.toBeNull();
  expect(container.querySelector('.public-loading')).toBeNull();
});
