import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ListPagination, { useListPagination } from './ListPagination';

function Example({ count = 41 }) {
  const [items, setItems] = useState(Array.from({ length: count }, (_, i) => `Record ${i + 1}`));
  const [query, setQuery] = useState('');
  const pagination = useListPagination(items.filter(item => item.includes(query)), query);
  return <><input aria-label="Search" value={query} onChange={e => setQuery(e.target.value)} /><ul>{pagination.pageItems.map(item => <li key={item}>{item}<button onClick={() => setItems(current => current.filter(value => value !== item))}>Delete {item}</button></li>)}</ul><ListPagination {...pagination} /></>;
}

test('pages contain 20 items, previous/next respect boundaries, and deletion clamps the last page', () => {
  render(<Example />);
  expect(screen.getAllByRole('listitem')).toHaveLength(20);
  expect(screen.getByRole('button', { name: 'Previous' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Showing 21–40 of 41 records')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Delete Record 41' }));
  expect(screen.getByText('Page 2 of 2')).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(20);
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(screen.getByText('Showing 1–20 of 40 records')).toBeTruthy();
});

test('search returns to the first page and can find records beyond the visible page', () => {
  render(<Example />);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'Record 41' } });
  expect(screen.getByText('Showing 1–1 of 1 records')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: '' } });
  expect(screen.getByText('Page 1 of 3')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'No match' } });
  expect(screen.queryByRole('navigation')).toBeNull();
});

test.each([0, 20])('%i records never create an extra page', count => {
  render(<Example count={count} />);
  if (count === 0) expect(screen.queryByRole('navigation')).toBeNull();
  else {
    expect(screen.getByText('Page 1 of 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' }).disabled).toBe(true);
  }
});
