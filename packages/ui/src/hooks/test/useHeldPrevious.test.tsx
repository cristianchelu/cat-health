import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, renderHook } from '@testing-library/react';

import { useHeldPrevious } from '../useHeldPrevious.ts';

afterEach(() => {
  cleanup();
});

function renderHeld(item: string) {
  return renderHook(
    ({ value }: { value: string }) => useHeldPrevious(value, value),
    { initialProps: { value: item } },
  );
}

describe('useHeldPrevious', () => {
  it('holds nothing before the key has changed', () => {
    const { result } = renderHeld('one.jpg');

    assert.equal(result.current.current, 'one.jpg');
    assert.equal(result.current.previous, undefined);
  });

  it('keeps the previous item after the key changes', () => {
    const { result, rerender } = renderHeld('one.jpg');

    rerender({ value: 'two.jpg' });

    assert.equal(result.current.current, 'two.jpg');
    assert.equal(result.current.previous, 'one.jpg');
  });

  it('holds only one generation back', () => {
    const { result, rerender } = renderHeld('one.jpg');

    rerender({ value: 'two.jpg' });
    rerender({ value: 'three.jpg' });

    assert.equal(result.current.previous, 'two.jpg');
  });
});
