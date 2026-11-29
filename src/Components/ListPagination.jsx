import React, { useEffect, useState } from 'react';
import '../Styling/ListPagination.css';

export const PAGE_SIZE = 20;

export function useListPagination(items, resetKey = '') {
  const [position, setPosition] = useState({ key: resetKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const page = position.key === resetKey ? Math.min(position.page, pageCount) : 1;
  // Keep the stored page in range after deleting the last record on a page.
  useEffect(() => {
    setPosition(previous => previous.key === resetKey && previous.page === page ? previous : { key: resetKey, page });
  }, [resetKey, page]);
  const onPageChange = next => setPosition({ key: resetKey, page: Math.max(1, Math.min(next, pageCount)) });
  return { page, pageCount, total: items.length, onPageChange, pageItems: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
}

export default function ListPagination({ page, pageCount, total, onPageChange, label = 'records' }) {
  if (!total) return null;
  const first = (page - 1) * PAGE_SIZE + 1;
  return <nav className="list-pagination" aria-label={`${label} pagination`}>
    <span className="list-pagination-range" role="status">Showing {first}–{Math.min(page * PAGE_SIZE, total)} of {total} {label}</span>
    <div className="list-pagination-controls">
      <button type="button" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Previous</button>
      <span>Page {page} of {pageCount}</span>
      <button type="button" disabled={page === pageCount} onClick={() => onPageChange(page + 1)}>Next</button>
    </div>
  </nav>;
}
