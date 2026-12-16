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
  it('reads the inner type of a message nested in contentAsString', () => {
    const fixture = loadFixture('iot-mqtt-message.json');
    const parsed = parseIotMessage(JSON.stringify(fixture));

    assert.equal(parsed?.payload?.inner?.innerType, 7);
  });

  it('returns null for a frame that is not JSON', () => {
    assert.equal(parseIotMessage('not-json'), null);
  });

  it('returns null for JSON that is not an object', () => {
    assert.equal(parseIotMessage('[]'), null);
  });
});
