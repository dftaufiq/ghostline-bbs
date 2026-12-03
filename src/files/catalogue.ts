import { statSync } from 'node:fs';
import { join } from 'node:path';

export interface FileEntry {
  id: number; // 1-based, stable within a run
  realName: string; // filename in public/files/
  displayName: string; // in-world name shown in the listing
  description: string; // <= 60 chars, SysOp voice
  bytes: number; // from stat at startup
}

export interface CatalogueSource {
  realName: string;
  displayName: string;
  description: string;
}

export const MAX_DESCRIPTION = 60;

export const CATALOGUE_SOURCE: readonly CatalogueSource[] = [
  {
    realName: 'GHSTRULE.TXT',
    displayName: 'GHSTRULE.TXT',
    description: 'House rules. Short. I wrote them in life.',
  },
  {
    realName: 'MODEMETQ.TXT',
    displayName: 'MODEMETQ.TXT',
    description: 'How to treat a phone line. And me.',
  },
  {
    realName: 'LOSTCALL.TXT',
    displayName: 'LOSTCALL.TXT',
    description: 'Callers who never logged off. Ask no one.',
  },
  {
    realName: 'SURVIVE.TXT',
    displayName: 'SURVIVE.TXT',
    description: 'Field manual, 1993. Still accurate.',
  },
  {
    realName: 'CRYPTHNT.TXT',
    displayName: 'CRYPTHNT.TXT',
    description: 'Door game hints. The dungeon reads these too.',
  },
  {
    realName: 'NOCARRIR.TXT',
    displayName: 'NOCARRIR.TXT',
    description: 'A ghost story. Keep the fan running.',
  },
];

type Warn = (message: string) => void;

/** Validates the source against filesDir. Never throws. */
export function loadCatalogue(
  filesDir: string,
  source: readonly CatalogueSource[] = CATALOGUE_SOURCE,
  warn: Warn = console.warn,
): FileEntry[] {
  const out: FileEntry[] = [];
  for (const item of source) {
    try {
      const st = statSync(join(filesDir, item.realName));
      if (!st.isFile()) {
        warn(`file-area: ${item.realName} is not a regular file, skipping`);
        continue;
      }
      out.push({
        id: out.length + 1,
        realName: item.realName,
        displayName: item.displayName,
        description: item.description,
        bytes: st.size,
      });
    } catch {
      warn(`file-area: ${item.realName} is missing, skipping`);
    }
  }
  return out;
}

let current: FileEntry[] | null = null;

export function initCatalogue(dir: string): FileEntry[] {
  current = loadCatalogue(dir);
  return current;
}

export function getCatalogue(): FileEntry[] {
  if (current === null) current = loadCatalogue(join('public', 'files'));
  return current;
}

/** Test hook. */
export function setCatalogue(entries: FileEntry[] | null): void {
  current = entries;
}
