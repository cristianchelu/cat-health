import { Kysely, sql } from 'kysely';

/**
 * Moves credentials written into stored URLs into the fields that hold them:
 * an MQTT broker URL's into the account's `username` and `password`, which
 * they replace just as the MQTT client lets them, and a camera snapshot URL's
 * into `snapshotAuth` unless one is set. A Thingino camera address or an
 * inference service address cannot use them, so theirs are dropped. Rows
 * without such credentials are left as they are, so a second run changes
 * nothing; `down` cannot put them back.
 */

interface SplitUrl {
  url: string;
  username: string;
  password: string;
}

/** Each run of `%XX` escapes decoded, and a `%` that starts no escape kept as written. */
function decodePart(part: string): string {
  return part.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

function splitCredentials(raw: unknown): SplitUrl | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!url.username && !url.password) return null;
  const username = decodePart(url.username);
  const password = decodePart(url.password);
  url.username = '';
  url.password = '';
  return { url: url.toString(), username, password };
}

/** The stored config as a fresh object, whether the driver handed back JSON text or already parsed it. */
function parseObject(stored: unknown): Record<string, unknown> | null {
  let value: unknown = stored;
  if (typeof stored === 'string') {
    try {
      value = JSON.parse(stored);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return { ...value };
}

async function dropAccountUrlCredentials<DB>(
  db: Kysely<DB>,
  provider: string,
  key: string,
): Promise<void> {
  const rows = await sql<{ id: number; config: unknown }>`
    SELECT id, config FROM provider_account
    WHERE provider = ${provider} AND config LIKE '%@%'
  `.execute(db);
  for (const row of rows.rows) {
    const config = parseObject(row.config);
    const split = splitCredentials(config?.[key]);
    if (!config || !split) continue;
    config[key] = split.url;
    await sql`
      UPDATE provider_account SET config = ${JSON.stringify(config)}
      WHERE id = ${row.id}
    `.execute(db);
  }
}

async function dropDeviceUrlCredentials<DB>(
  db: Kysely<DB>,
  provider: string,
  key: string,
): Promise<void> {
  const rows = await sql<{ id: number; config: unknown }>`
    SELECT device.id, device.config FROM device
    JOIN provider_account ON provider_account.id = device.provider_account_id
    WHERE provider_account.provider = ${provider} AND device.config LIKE '%@%'
  `.execute(db);
  for (const row of rows.rows) {
    const config = parseObject(row.config);
    const split = splitCredentials(config?.[key]);
    if (!config || !split) continue;
    config[key] = split.url;
    await sql`
      UPDATE device SET config = ${JSON.stringify(config)}
      WHERE id = ${row.id}
    `.execute(db);
  }
}

export async function up<DB>(db: Kysely<DB>): Promise<void> {
  const accounts = await sql<{ id: number; config: unknown }>`
    SELECT id, config FROM provider_account
    WHERE provider = 'mqtt' AND config LIKE '%@%'
  `.execute(db);
  for (const row of accounts.rows) {
    const config = parseObject(row.config);
    const split = splitCredentials(config?.url);
    if (!config || !split) continue;
    config.url = split.url;
    if (split.username) config.username = split.username;
    if (split.password) config.password = split.password;
    await sql`
      UPDATE provider_account SET config = ${JSON.stringify(config)}
      WHERE id = ${row.id}
    `.execute(db);
  }

  const cameras = await sql<{ id: number; config: unknown }>`
    SELECT device.id, device.config FROM device
    JOIN provider_account ON provider_account.id = device.provider_account_id
    WHERE provider_account.provider = 'camera' AND device.config LIKE '%@%'
  `.execute(db);
  for (const row of cameras.rows) {
    const config = parseObject(row.config);
    const split = splitCredentials(config?.snapshotUrl);
    if (!config || !split) continue;
    config.snapshotUrl = split.url;
    config.snapshotAuth ||= `${split.username}:${split.password}`;
    await sql`
      UPDATE device SET config = ${JSON.stringify(config)}
      WHERE id = ${row.id}
    `.execute(db);
  }

  await dropDeviceUrlCredentials(db, 'thingino', 'origin');
  await dropAccountUrlCredentials(db, 'inference', 'base_url');
}

export async function down(): Promise<void> {
  // The credentials now live in their own fields; nothing records which came from a URL.
}
