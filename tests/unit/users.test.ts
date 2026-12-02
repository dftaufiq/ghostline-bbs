import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/data/db.js';
import { createUser, findByHandle, verifyLogin } from '../../src/data/users.js';

function freshDb() {
  return openDatabase(':memory:');
}

test('password hash/verify round-trip', () => {
  const db = freshDb();
  const user = createUser(db, 'nightowl', 'hunter2');
  assert.ok(user !== null);
  const again = verifyLogin(db, 'NightOwl', 'hunter2');
  assert.ok(again !== null);
  assert.equal(again.id, user.id);
});

test('wrong password is rejected', () => {
  const db = freshDb();
  createUser(db, 'nightowl', 'hunter2');
  assert.equal(verifyLogin(db, 'nightowl', 'wrong'), null);
});

test('unknown handle behaves exactly like wrong password', () => {
  const db = freshDb();
  assert.equal(verifyLogin(db, 'ghost', 'whatever'), null);
});

test('duplicate handle (case-insensitive) is rejected', () => {
  const db = freshDb();
  assert.ok(createUser(db, 'nightowl', 'a') !== null);
  assert.equal(createUser(db, 'NIGHTOWL', 'b'), null);
});

test('pass_hash never contains the plaintext', () => {
  const db = freshDb();
  createUser(db, 'nightowl', 'hunter2secret');
  const row = findByHandle(db, 'nightowl');
  assert.ok(row !== null);
  assert.ok(!row.pass_hash.includes('hunter2secret'));
});
