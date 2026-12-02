// Pure pagination helper. Property-tested: bounds hold for any total/page.
import type { Page } from '../types.js';

export function paginate<T>(items: T[], page: number, size: number): Page<T> {
  const safeSize = Math.max(1, Math.floor(size));
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / safeSize));
  const requested = Math.floor(page);
  const atEnd = requested > pageCount;
  const clamped = Math.min(Math.max(1, isNaN(requested) ? 1 : requested), pageCount);
  const start = (clamped - 1) * safeSize;
  return {
    items: items.slice(start, start + safeSize),
    page: clamped,
    pageCount,
    atEnd,
  };
}
