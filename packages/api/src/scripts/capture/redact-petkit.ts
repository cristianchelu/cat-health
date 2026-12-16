/**
 * Rewrites the raw replies `capture/petkit.ts` recorded into the committed
 * captures, with every id, serial, MAC, email, token, name, place and IP
 * replaced by an invention. One real value maps to one fake value across all
 * files, so a device id in the roster still matches its detail reply.
 *
 *   npm run redact:petkit -w api -- <raw dir> [<out dir>]
 *
 * It refuses to write when an original identifier survives anywhere, and
 * lists strings it could not classify for a human to read before committing.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isRecord } from 'shared';

const [rawDir, outArg] = process.argv.slice(2);
if (!rawDir) {
  console.error('usage: redact-petkit.ts <raw dir> [<out dir>]');
  process.exit(1);
}
const outDir = resolve(
  outArg ??
    resolve(
      import.meta.dirname,
      '../../services/devices/providers/petkit/captures',
    ),
);

/** Keys whose value identifies an account, device, pet or record. */
const ID_KEY =
  /^(id|ids|sn|mac|uniqueId|secret|deviceName|productKey|iotId|key|token|session|sessionId|password|sign|signature|aesKey|deviceSecret|clientId|username|account|bleMac|wifiMac|.*Id|.*Ids|.*Sn|.*Mac|.*Secret|.*Token|.*Key)$/i;
/** Keys whose value is a person's, pet's or device's chosen name. */
const NAME_KEY =
  /^(name|nick|nickName|realName|familyName|groupName|petName|deviceNickName|ssid|wifiSsid|wifi|nickname|remark|label|ownerName|creatorName|userName)$/i;
/** Keys whose value says where someone lives or how to reach them. */
const PLACE_KEY =
  /^(email|mobile|phone|address|city|latitude|longitude|lat|lng|location|ip|wanIp|lanIp|avatar|headImg|headPortrait|.*Avatar|.*Url|url)$/i;
/** Keys kept as they are even though they match the patterns above. */
const KEEP_KEY =
  /^(deviceType|typeCode|deviceTypeId|modelCode|productId|firmwareId|hardwareId|timezoneId|locale|regionId|countryId|accountType|.*TypeId)$/i;

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const IPV4 = /\b(\d{1,3}\.){3}\d{1,3}\b/g;
const MAC = /\b([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g;
const IS_MAC = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;
const SUSPICIOUS = /\b\d{7,}\b|\b[A-Za-z0-9]{16,}\b/g;

const PET_NAMES = ['Pixel', 'Biscuit', 'Mochi', 'Pepper', 'Tofu', 'Nori'];

const fakes = new Map<string, string | number>();
const originals = new Set<string>();
let nextNumber = 70001;
let nextString = 1;
let nextName = 1;
let nextPet = 0;

function fakeId(value: string | number): string | number {
  const known = fakes.get(String(value));
  if (known !== undefined) return known;
  let fake: string | number;
  if (typeof value === 'number') {
    fake = nextNumber++;
  } else if (/^\d+$/.test(value)) {
    fake = String(nextNumber++);
  } else if (IS_MAC.test(value)) {
    fake = `00:00:5E:00:53:${(nextString++ % 256).toString(16).padStart(2, '0')}`;
  } else {
    const tag = `FAKE${nextString++}`;
    fake = value.length > tag.length ? tag.padEnd(value.length, '0') : tag;
  }
  fakes.set(String(value), fake);
  originals.add(String(value));
  return fake;
}

function fakeName(key: string, value: string): string {
  const known = fakes.get(value);
  if (typeof known === 'string') return known;
  const fake = /pet/i.test(key)
    ? (PET_NAMES[nextPet++ % PET_NAMES.length] ?? 'Pet')
    : `Fake name ${nextName++}`;
  fakes.set(value, fake);
  originals.add(value);
  return fake;
}

/** First pass: learn every identifying value, so the second can replace it anywhere. */
function collect(value: unknown, key = ''): void {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, key);
    return;
  }
  if (isRecord(value)) {
    for (const [k, v] of Object.entries(value)) collect(v, k);
    return;
  }
  if (KEEP_KEY.test(key) || value === '' || value == null) return;
  if (typeof value !== 'string' && typeof value !== 'number') return;
  // Small ids (a plan's 1, a slot's 3) identify nobody and recur as counts.
  if (ID_KEY.test(key) && String(value).length >= 5) fakeId(value);
  else if (typeof value === 'string' && NAME_KEY.test(key)) {
    fakeName(key, value);
  }
}

/** `real` as a whole token, so an id never matches inside a timestamp. */
function token(real: string): RegExp {
  const escaped = real.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'g');
}

function scrubString(value: string): string {
  let out = value
    .replace(EMAIL, 'cat@example.com')
    .replace(IPV4, '192.0.2.1')
    .replace(MAC, (mac) => String(fakeId(mac)));
  // Longest first, so a shorter id inside a longer one cannot split it.
  const known = [...fakes.keys()]
    .filter((real) => real.length >= 5)
    .sort((a, b) => b.length - a.length);
  for (const real of known) {
    if (out.includes(real))
      out = out.replace(token(real), String(fakes.get(real)));
  }
  return out;
}

function redact(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => redact(item, key));
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redact(v, k)]),
    );
  }
  if (value == null || value === '') return value;
  if (!KEEP_KEY.test(key)) {
    if (typeof value === 'number' && fakes.has(String(value))) {
      return fakes.get(String(value));
    }
    if (typeof value === 'string' && PLACE_KEY.test(key)) {
      if (/url|avatar|head/i.test(key)) return 'https://example.com/fake.jpg';
      return /mail/i.test(key) ? 'cat@example.com' : 'redacted';
    }
    if (typeof value === 'string' && fakes.has(value)) {
      return fakes.get(value);
    }
  }
  if (typeof value === 'string') return scrubString(value);
  return value;
}

const files = readdirSync(rawDir)
  .filter((file) => file.endsWith('.json'))
  .sort();
const raw = new Map<string, Record<string, unknown>>();
for (const file of files) {
  const json: unknown = JSON.parse(readFileSync(resolve(rawDir, file), 'utf8'));
  if (!isRecord(json)) continue;
  raw.set(file, json);
  collect(json.request);
  collect(json.body);
}

const written = new Map<string, string>();
for (const [file, capture] of raw) {
  const request = isRecord(capture.request) ? capture.request : {};
  const redacted = {
    request: {
      method: request.method,
      path: redact(request.path),
      query: redact(request.query),
    },
    body: redact(capture.body),
  };
  written.set(scrubString(file), `${JSON.stringify(redacted, null, 2)}\n`);
}

const leaks: string[] = [];
const unclassified = new Set<string>();
const fakeValues = new Set([...fakes.values()].map(String));
for (const [file, text] of written) {
  for (const real of originals) {
    if (!fakeValues.has(real) && token(real).test(text)) {
      leaks.push(`${file}: ${real.slice(0, 3)}…`);
    }
  }
  for (const match of text.match(SUSPICIOUS) ?? []) {
    if (!fakeValues.has(match) && !/^FAKE/.test(match)) unclassified.add(match);
  }
}

if (leaks.length > 0) {
  console.error('Refusing to write: original identifiers survive in');
  for (const leak of leaks) console.error(`  ${leak}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
for (const [file, text] of written) writeFileSync(resolve(outDir, file), text);
console.log(`${written.size} redacted captures in ${outDir}`);
console.log(`${fakes.size} values replaced`);
if (unclassified.size > 0) {
  console.log('\nRead these before committing (long numbers or tokens kept):');
  for (const value of unclassified) console.log(`  ${value}`);
}
