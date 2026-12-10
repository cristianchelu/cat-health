import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatStructuredValue } from '../formatStructuredValue.ts';

describe('formatStructuredValue', () => {
  it('shows a dash for a missing value', () => {
    assert.deepEqual(formatStructuredValue(null), { summary: '—' });
    assert.deepEqual(formatStructuredValue(undefined), { summary: '—' });
  });

  it('shows strings and booleans as they are, with no raw view', () => {
    assert.deepEqual(formatStructuredValue('idle'), { summary: 'idle' });
    assert.deepEqual(formatStructuredValue(false), { summary: 'false' });
  });

  it('shows a bigint in full', () => {
    assert.deepEqual(formatStructuredValue(12345678901234567890n), {
      summary: '12345678901234567890',
    });
  });

  it('formats a number through the regional formatter it is handed', () => {
    const result = formatStructuredValue(1234.5, {
      formatGroupedNumber: (value) => `<${value}>`,
    });
    assert.deepEqual(result, { summary: '<1234.5>' });
  });

  it('keeps a small object whole and indented, the same text as its raw view', () => {
    const result = formatStructuredValue({ a: 1 });
    assert.equal(result.summary, '{\n  "a": 1\n}');
    assert.equal(result.raw, result.summary);
  });

  it('cuts a long payload to 96 characters and an ellipsis, keeping the full text as raw', () => {
    const payload = { values: Array.from({ length: 60 }, (_, i) => i) };
    const result = formatStructuredValue(payload);

    assert.ok(result.raw);
    assert.ok(result.raw.length > 96);
    assert.equal(result.summary, `${result.raw.slice(0, 96)}…`);
  });

  it('does not cut a payload that is exactly 96 characters', () => {
    const payload = ['y'.repeat(96 - '[\n  ""\n]'.length)];
    const raw = JSON.stringify(payload, null, 2);
    assert.equal(raw.length, 96);
    assert.equal(formatStructuredValue(payload).summary, raw);
  });

  it('cuts a payload one character past 96', () => {
    const payload = ['y'.repeat(96 - '[\n  ""\n]'.length + 1)];
    const result = formatStructuredValue(payload);
    assert.equal(result.summary.length, 97);
    assert.ok(result.summary.endsWith('…'));
  });

  it('falls back to a plain string for a payload that cannot be serialised', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    assert.deepEqual(formatStructuredValue(circular), {
      summary: '[object Object]',
    });
  });
});
