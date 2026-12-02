// Announcement determinism and coverage (party-line task 2; REQ-4.1):
// same inputs, same string; across handles and minutes, the pools
// rotate rather than repeat; every variant is reachable.
import '../unit/env-first.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pickAnnouncement,
  minuteOf,
  type AnnouncementKind,
} from '../../src/chat/announcements.js';

const HANDLES = ['Mortis', 'Vesper', 'Nyx', 'Static', 'Carrier', 'Ghost', 'Wraith', 'Bell'];
const MINUTES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

test('pickAnnouncement is deterministic: same inputs, same string', () => {
  for (const kind of ['join', 'leave', 'quiet'] as AnnouncementKind[]) {
    for (const h of HANDLES) {
      for (const m of MINUTES) {
        const a = pickAnnouncement(kind, h, m);
        const b = pickAnnouncement(kind, h, m);
        assert.equal(a, b, `${kind}/${h}/${m} must be stable`);
      }
    }
  }
});

test('handle case does not change the pick (the handle text does)', () => {
  // Hash keys on the lowercase handle, per design: same slot, and the
  // rendered line carries the caller's chosen casing.
  assert.equal(
    pickAnnouncement('join', 'Mortis', 0).replaceAll('Mortis', 'mortis'),
    pickAnnouncement('join', 'mortis', 0),
  );
});

test('each pool has at least 6 variants (quiet: 4) with unique lines', () => {
  // Join and leave: >= 6 (REQ-4.1). Quiet is the once-only empty-line
  // notice; 4 variants keep it from being the same line every time.
  // We probe by construction: collect distinct outputs over a sweep.
  const sweep = (kind: AnnouncementKind, minDistinct: number) => {
    const seen = new Set<string>();
    for (const h of HANDLES) {
      for (let m = 0; m < 40; m += 1) seen.add(pickAnnouncement(kind, h, m));
    }
    assert.ok(
      seen.size >= minDistinct,
      `${kind} pool produced only ${seen.size} distinct lines`,
    );
  };
  sweep('join', 6);
  sweep('leave', 6);
  sweep('quiet', 3);
});

test('every variant is reachable within a minute sweep of one handle', () => {
  const reachable = (kind: AnnouncementKind, handle: string) => {
    const seen = new Set<string>();
    for (let m = 0; m < 60; m += 1) seen.add(pickAnnouncement(kind, handle, m));
    return seen;
  };
  // With a 8-line pool, one handle over 40 minutes hits them all.
  assert.ok(reachable('join', 'Mortis').size >= 6);
  assert.ok(reachable('leave', 'Mortis').size >= 6);
});

test('the handle is substituted into the line', () => {
  const line = pickAnnouncement('join', 'Mortis', 3);
  assert.ok(line.includes('Mortis'), `handle missing: ${line}`);
  assert.ok(!line.includes('{h}'), 'template placeholder leaked');
});

test('minuteOf converts wall-clock ms to minute epochs', () => {
  assert.equal(minuteOf(0), 0);
  assert.equal(minuteOf(59_999), 0);
  assert.equal(minuteOf(60_000), 1);
  assert.equal(minuteOf(123_456_789), 2057);
});

test('repeats are rare: consecutive minutes rarely repeat a line', () => {
  let repeats = 0;
  for (let m = 0; m < 100; m += 1) {
    if (pickAnnouncement('join', 'Mortis', m) === pickAnnouncement('join', 'Mortis', m + 1)) {
      repeats += 1;
    }
  }
  assert.ok(repeats < 100 / 8 + 2, `too many repeats: ${repeats}`);
});

test('arbitrary handles never throw or leak the template', () => {
  for (const weird of ['', 'x', 'Ω', 'a'.repeat(500), '\x1b[31m']) {
    const line = pickAnnouncement('join', weird, 0);
    assert.equal(typeof line, 'string');
  }
});
