// User access: scrypt hashing, prepared statements. No plaintext ever stored.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { UserRow } from '../types.js';
import type { Db } from './db.js';

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `${salt.toString('base64')}$${hash.toString('base64')}`;
}

function checkPassword(password: string, stored: string): boolean {
  const [saltB64, hashB64] = stored.split('$');
  if (saltB64 === undefined || hashB64 === undefined) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createUser(
  db: Db,
  handle: string,
  password: string,
  isSysop = false,
): UserRow | null {
  try {
    const info = db
      .prepare(
        'INSERT INTO users (handle, pass_hash, created_utc, is_sysop) VALUES (?, ?, ?, ?)',
      )
      .run(handle, hashPassword(password), Date.now(), isSysop ? 1 : 0);
    return findByHandle(db, handle);
  } catch {
    // UNIQUE or CHECK violation: handle taken or data refused.
    return null;
  }
}

/** Create the seeded SysOp user with an unusable, unguessable password. */
export function ensureSysopUser(db: Db): UserRow {
  const existing = findByHandle(db, 'The SysOp');
  if (existing !== null) return existing;
  const created = createUser(db, 'The SysOp', randomBytes(24).toString('hex'), true);
  if (created === null) {
    throw new Error('Could not seed the SysOp user');
  }
  return created;
}

export function findByHandle(db: Db, handle: string): UserRow | null {
  const row = db
    .prepare('SELECT id, handle, pass_hash, created_utc, title, is_sysop FROM users WHERE handle = ? COLLATE NOCASE')
    .get(handle) as UserRow | undefined;
  return row ?? null;
}

/** Same answer for unknown handle and wrong password (no enumeration). */
export function verifyLogin(
  db: Db,
  handle: string,
  password: string,
): UserRow | null {
  const user = findByHandle(db, handle);
  if (user === null) {
    // Burn comparable time so the pause doesn't leak the answer.
    checkPassword(password, `${randomBytes(16).toString('base64')}$${randomBytes(32).toString('base64')}`);
    return null;
  }
  return checkPassword(password, user.pass_hash) ? user : null;
}
