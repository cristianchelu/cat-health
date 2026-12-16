import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { parseIotMessage } from '../mqtt/parseIotMessage.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
}

describe('parseIotMessage', () => {
  it('parses a NewMessage payload with nested contentAsString', () => {
    const fixture = loadFixture('iot-mqtt-message.json');
    const parsed = parseIotMessage(JSON.stringify(fixture));

    assert.ok(parsed);
    assert.equal(parsed.deviceName, 'litterbox-42');
    assert.equal(parsed.messageType, 'NewMessage');
    assert.equal(parsed.timestamp, 1718870400000);
    assert.equal(parsed.payload?.from, 'server');
    assert.equal(parsed.payload?.to, 'petkit-account-123');
    assert.equal(parsed.payload?.inner?.innerType, 7);
    assert.deepEqual(parsed.payload?.inner?.snapshot, {
      petInTime: 1718870399000,
    });
    assert.deepEqual(parsed.payload?.inner?.content, { workState: 1 });
  });

  it('returns null for invalid JSON payloads', () => {
    assert.equal(parseIotMessage('not-json'), null);
    assert.equal(parseIotMessage('[]'), null);
  });
});
