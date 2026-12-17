import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { format } from 'date-fns';

import { getDbPath } from '../database/index.ts';

const dbPath = getDbPath();

const stamp = format(new Date(), "yyyyMMdd'T'HHmmss");
const backupPath = resolve(dirname(dbPath), `database.${stamp}.bak.sqlite`);

const db = new Database(dbPath, { readonly: true });
await db.backup(backupPath);
db.close();

console.log(backupPath);
