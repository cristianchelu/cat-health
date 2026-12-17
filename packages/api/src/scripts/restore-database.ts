import { access, copyFile, rename, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { getDbPath } from '../database/index.ts';
import { errorCode } from '../helpers/errorCode.ts';

const dbPath = getDbPath();

const backupArg = process.argv[2];
if (!backupArg) {
  console.error(
    'Usage: npm run restore-db -- <path-to-backup.bak.sqlite>\n' +
      'Example: npm run restore-db -- data/database.20260416T120000.bak.sqlite\n' +
      'Stop the API (and anything else using this DB) first.',
  );
  process.exit(1);
}

// npm runs workspace scripts from packages/api; INIT_CWD is where the command was typed.
const sourcePath = resolve(process.env.INIT_CWD ?? process.cwd(), backupArg);
try {
  await access(sourcePath);
} catch {
  console.error(`Backup file not found or not readable: ${sourcePath}`);
  process.exit(1);
}

const dataDir = dirname(dbPath);
const tempPath = resolve(
  dataDir,
  `.database.restore.${process.pid}.tmp.sqlite`,
);

await copyFile(sourcePath, tempPath);

const walPath = `${dbPath}-wal`;
const shmPath = `${dbPath}-shm`;
for (const sidecar of [walPath, shmPath]) {
  try {
    await unlink(sidecar);
  } catch (e: unknown) {
    if (errorCode(e) !== 'ENOENT') throw e;
  }
}

await rename(tempPath, dbPath);

console.log(`Restored ${sourcePath} -> ${dbPath}`);
