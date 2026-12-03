import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CATALOGUE_SOURCE,
  MAX_DESCRIPTION,
  getCatalogue,
  loadCatalogue,
  setCatalogue,
} from '../../src/files/catalogue.js';

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'catalogue-'));
}

test('all present: real byte counts, ids 1..n', () => {
  const dir = tmp();
  try {
    CATALOGUE_SOURCE.forEach((s, i) =>
      writeFileSync(join(dir, s.realName), 'x'.repeat(i + 1)),
    );
    const warns: string[] = [];
    const list = loadCatalogue(dir, CATALOGUE_SOURCE, (m) => warns.push(m));
    assert.equal(list.length, CATALOGUE_SOURCE.length);
    assert.deepEqual(warns, []);
    list.forEach((e, i) => {
      assert.equal(e.id, i + 1);
      assert.equal(e.bytes, i + 1);
      assert.equal(e.realName, CATALOGUE_SOURCE[i]!.realName);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('some missing: warned, excluded, ids contiguous', () => {
  const dir = tmp();
  try {
    for (const i of [0, 2, 5]) {
      writeFileSync(join(dir, CATALOGUE_SOURCE[i]!.realName), 'abc');
    }
    const warns: string[] = [];
    const list = loadCatalogue(dir, CATALOGUE_SOURCE, (m) => warns.push(m));
    assert.equal(warns.length, 3);
    assert.deepEqual(list.map((e) => e.id), [1, 2, 3]);
    assert.deepEqual(
      list.map((e) => e.realName),
      [0, 2, 5].map((i) => CATALOGUE_SOURCE[i]!.realName),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('empty and nonexistent dir: empty list, no throw', () => {
  const dir = tmp();
  try {
    const warns: string[] = [];
    const w = (m: string): void => void warns.push(m);
    assert.deepEqual(loadCatalogue(dir, CATALOGUE_SOURCE, w), []);
    assert.equal(warns.length, CATALOGUE_SOURCE.length);
    assert.deepEqual(loadCatalogue(join(dir, 'nope'), CATALOGUE_SOURCE, w), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('directory in place of a file is excluded with a warning', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, CATALOGUE_SOURCE[0]!.realName));
    writeFileSync(join(dir, CATALOGUE_SOURCE[1]!.realName), 'ok');
    const warns: string[] = [];
    const list = loadCatalogue(dir, CATALOGUE_SOURCE, (m) => warns.push(m));
    assert.equal(list.length, 1);
    assert.equal(list[0]!.id, 1);
    assert.equal(list[0]!.realName, CATALOGUE_SOURCE[1]!.realName);
    assert.ok(warns.some((m) => m.includes(CATALOGUE_SOURCE[0]!.realName)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shipped descriptions are within the limit', () => {
  assert.ok(CATALOGUE_SOURCE.length >= 5);
  for (const s of CATALOGUE_SOURCE) {
    assert.ok(s.description.length > 0);
    assert.ok(s.description.length <= MAX_DESCRIPTION, s.realName);
  }
});

test('setCatalogue overrides getCatalogue', () => {
  setCatalogue([]);
  assert.deepEqual(getCatalogue(), []);
  setCatalogue(null);
});

test('shipped catalogue loads from public/files with all entries', () => {
  const warns: string[] = [];
  const list = loadCatalogue(join('public', 'files'), CATALOGUE_SOURCE, (m) => warns.push(m));
  assert.deepEqual(warns, []);
  assert.equal(list.length, 6);
  assert.deepEqual(
    list.map((e) => e.realName),
    ['GHSTRULE.TXT', 'MODEMETQ.TXT', 'LOSTCALL.TXT', 'SURVIVE.TXT', 'CRYPTHNT.TXT', 'NOCARRIR.TXT'],
  );
  for (const e of list) assert.ok(e.bytes > 0, e.realName);
});
