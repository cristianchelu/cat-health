import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen } from '@testing-library/react';

// These run through the `node:assert/strict` that `register.ts` patches with
// `installDomSafeAssert`, the same one every UI test imports.

afterEach(() => {
  cleanup();
});

function renderButtons() {
  render(
    <>
      <button type="button">Keep</button>
      <button type="button">Remove</button>
    </>,
  );
  return {
    keep: screen.getByRole('button', { name: 'Keep' }),
    remove: screen.getByRole('button', { name: 'Remove' }),
  };
}

describe('assertions on rendered nodes', () => {
  it('report a failed comparison as a short preview of the markup', () => {
    const { remove } = renderButtons();
    let caught: unknown;

    try {
      assert.equal(remove, null);
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof assert.AssertionError);
    assert.ok(caught.message.length < 2_000, `${caught.message.length} chars`);
    assert.match(caught.message, /<button type="button">Remove<\/button>/);
  });

  it('still pass a node compared with itself', () => {
    const { remove } = renderButtons();

    assert.equal(remove, remove);
    assert.deepEqual([remove], [remove]);
  });

  it('still fail a deep comparison of two different nodes', () => {
    const { keep, remove } = renderButtons();

    assert.throws(() => assert.deepEqual([keep], [remove]));
  });
});
