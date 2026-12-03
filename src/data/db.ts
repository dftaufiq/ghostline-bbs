// SQLite bootstrap. node:sqlite, prepared statements, versioned migrations.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { runMigrations } from './migrate.js';
import { seedDatabase } from './seed.js';

export type Db = DatabaseSync;

const MIGRATION_VERSION = 4;

let instance: Db | null = null;

export function openDatabase(path: string): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, MIGRATION_VERSION);
  seedDatabase(db);
  return db;
}

/** Process-wide database handle. Tests point GHOSTLINE_DB at :memory:. */
export function getDb(): Db {
  if (instance === null) {
    instance = openDatabase(process.env.GHOSTLINE_DB ?? 'data/ghostline.db');
  }
  return instance;
}
