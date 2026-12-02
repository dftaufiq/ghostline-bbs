// Idempotent first-run seed: three boards, the SysOp's own user, and one
// welcome post per board. Run twice, get the same board (no duplicates).
import type { DatabaseSync } from 'node:sqlite';
import { ensureSysopUser } from './users.js';

const SIGNOFF = '— The SysOp (deceased, still on duty)';

interface SeedBoard {
  name: string;
  description: string;
  subject: string;
  body: string;
}

const BOARDS: SeedBoard[] = [
  {
    name: 'General',
    description: 'Everything and nothing. The porch light of the board.',
    subject: 'Welcome to General. Mind the dust.',
    body: [
      'This is where the board breathes. Talk about anything: the weather,',
      'the Dodgers, that noise your drive makes. I have been running this',
      'area since before most of you had a hard disk, and the rule has not',
      'changed: say something worth the phone bill.',
      '',
      'New callers start here. Post once, and the board is yours too.',
      '',
      SIGNOFF,
    ].join('\n'),
  },
  {
    name: 'Tech Graveyard',
    description: 'Dead hardware, fondly remembered. Bring your obituaries.',
    subject: 'Eulogies for machines, this way',
    body: [
      'Every machine dies. Some of them deserve better.',
      '',
      'Post your departed hardware here: the 300 baud modem that hung on',
      'for a decade, the 20MB drive that sounded like a cement mixer, the',
      'monitor with the green burn-in you kind of miss. Include dates of',
      'service. They earned that much.',
      '',
      SIGNOFF,
    ].join('\n'),
  },
  {
    name: 'Haunted Helpdesk',
    description: 'Problems that arrive at 3 AM and leave with the sun.',
    subject: 'If your problem has a smell, post here',
    body: [
      'The helpdesk for the unexplained. Machine reboots itself at 3:33 AM?',
      'Keys type letters you did not press? A file that was there yesterday?',
      '',
      'I have been dead since 1993 and I still take support calls, so my',
      'standards for "impossible" are generous. Describe the symptom, the',
      'time it occurred, and what the room smelled like.',
      '',
      SIGNOFF,
    ].join('\n'),
  },
];

export function seedDatabase(db: DatabaseSync): void {
  const sysop = ensureSysopUser(db);

  const insertBoard = db.prepare('INSERT OR IGNORE INTO boards (name, description) VALUES (?, ?)');
  const findBoard = db.prepare('SELECT id FROM boards WHERE name = ?');
  const countBoardPosts = db.prepare('SELECT COUNT(*) AS n FROM posts WHERE board_id = ?');
  const insertWelcome = db.prepare(
    'INSERT INTO posts (board_id, user_id, subject, body, created_utc) VALUES (?, ?, ?, ?, ?)',
  );

  // A quiet 1993 evening. The seed posts are dated to feel at home.
  const seededAt = Date.UTC(1993, 9, 31, 23, 12);

  for (const b of BOARDS) {
    insertBoard.run(b.name, b.description);
    const row = findBoard.get(b.name) as { id: number } | undefined;
    if (row === undefined) continue;
    const existing = countBoardPosts.get(row.id) as { n: number };
    if (existing.n === 0) {
      insertWelcome.run(row.id, sysop.id, b.subject, b.body, seededAt);
    }
  }
}
