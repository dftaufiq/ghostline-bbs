// Pagination PBT (message-boards task 4; REQ-2.1): for arbitrary totals,
// pages and sizes, bounds hold and pages neither duplicate nor drop items.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { paginate } from '../../src/boards/paginate.js';

const arbitraryTotal = fc.integer({ min: 0, max: 500 });
const arbitraryPage = fc.integer({ min: -100, max: 1000 });
const arbitrarySize = fc.integer({ min: 1, max: 50 });

/** Distinct tokens so duplication/dropping is detectable. */
function items(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

test('pageCount is always ceil(total/size), at least 1', () => {
  fc.assert(
    fc.property(arbitraryTotal, arbitrarySize, (total, size) => {
      const page = paginate(items(total), 1, size);
      const expected = Math.max(1, Math.ceil(total / size));
      assert.equal(page.pageCount, expected, `total=${total} size=${size}`);
      return true;
    }),
  );
});

test('the returned page is clamped inside [1, pageCount]', () => {
  fc.assert(
    fc.property(arbitraryTotal, arbitraryPage, arbitrarySize, (total, requested, size) => {
      const page = paginate(items(total), requested, size);
      assert.ok(
        page.page >= 1 && page.page <= page.pageCount,
        `page ${page.page} outside [1,${page.pageCount}] (requested ${requested})`,
      );
      return true;
    }),
  );
});

test('atEnd is true exactly when the request runs past the last page', () => {
  fc.assert(
    fc.property(arbitraryTotal, arbitraryPage, arbitrarySize, (total, requested, size) => {
      const page = paginate(items(total), requested, size);
      const pageCount = Math.max(1, Math.ceil(total / size));
      assert.equal(page.atEnd, requested > pageCount);
      return true;
    }),
  );
});

test('walking all pages yields every item exactly once, in order', () => {
  fc.assert(
    fc.property(arbitraryTotal, arbitrarySize, (total, size) => {
      const all = items(total);
      const collected: number[] = [];
      const pageCount = paginate(all, 10_000, size).pageCount;
      for (let p = 1; p <= pageCount; p++) {
        const page = paginate(all, p, size);
        collected.push(...page.items);
      }
      assert.deepEqual(collected, all, 'pages duplicated, dropped, or reordered items');
      return true;
    }),
  );
});

test('an out-of-range request is served the last page, still without loss', () => {
  fc.assert(
    fc.property(arbitraryTotal, arbitrarySize, (total, size) => {
      const all = items(total);
      const huge = paginate(all, 10_000, size);
      const last = paginate(all, huge.pageCount, size);
      assert.deepEqual(huge.items, last.items, 'beyond-the-end must hold the last page');
      assert.ok(huge.atEnd, 'the in-world end note flag must be set');
      return true;
    }),
  );
});

test('degenerate sizes (zero, negative, NaN, fractional) never throw and degrade safely', () => {
  fc.assert(
    fc.property(
      arbitraryTotal,
      arbitraryPage,
      fc.constantFrom(0, -1, -50, Number.NaN, 2.7, 0.5),
      (total, requested, size) => {
        const all = items(total);
        let page: ReturnType<typeof paginate<number>> | undefined;
        try {
          page = paginate(all, requested, size);
        } catch {
          assert.fail(`paginate threw for total=${total} page=${requested} size=${size}`);
        }
        assert.ok(page !== undefined);
        const p = page;
        assert.ok(p.page >= 1 && p.page <= p.pageCount);
        assert.ok(p.items.length <= Math.max(1, Math.floor(size)) || p.items.length <= total);
        return true;
      },
    ),
  );
});
