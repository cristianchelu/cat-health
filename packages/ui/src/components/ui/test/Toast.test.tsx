import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import * as React from 'react';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Dialog, DialogContent, DialogTitle } from '@/components/ui/Dialog';
import { useToast } from '@/hooks/context/useToast';
import { renderWithProviders } from '@/test/render.tsx';

const Saver = () => {
  const showToast = useToast();
  return ['First', 'Second'].map((text) => (
    <button key={text} type="button" onClick={() => showToast({ text })}>
      Save {text}
    </button>
  ));
};

const save = (text: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Save ${text}` }));
/** The toast itself; its words are also read out from a node of their own. */
const toast = () => screen.queryByRole('listitem')?.textContent;
const pass = (ms: number) => act(() => mock.timers.tick(ms));

describe('a toast', () => {
  afterEach(() => {
    cleanup();
    mock.timers.reset();
  });

  const renderSaver = async () => {
    await renderWithProviders(<Saver />);
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  };

  it('leaves by itself after eight seconds', async () => {
    await renderSaver();
    save('First');

    pass(7_900);
    assert.equal(toast(), 'First');
    pass(200);
    assert.equal(toast(), undefined);
  });

  it('waits while the pointer is on it', async () => {
    await renderSaver();
    save('First');
    fireEvent.pointerMove(screen.getByRole('listitem'));

    pass(20_000);
    assert.equal(toast(), 'First');
  });

  it('can still be pressed once a popup opens after it', async () => {
    let undone = 0;
    const user = userEvent.setup();
    const Deleter = () => {
      const showToast = useToast();
      const [isOpen, setIsOpen] = React.useState(false);
      const remove = () => {
        const action = { label: 'Undo', onAction: () => (undone += 1) };
        showToast({ text: 'Deleted', action });
      };
      return (
        <>
          <button type="button" onClick={remove}>
            Delete
          </button>
          <button type="button" onClick={() => setIsOpen(true)}>
            Open
          </button>
          <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogContent showCloseButton={false}>
              <DialogTitle>Another event</DialogTitle>
            </DialogContent>
          </Dialog>
        </>
      );
    };
    await renderWithProviders(<Deleter />);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Open' }));

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    assert.equal(undone, 1);
    assert.ok(screen.getByRole('dialog', { name: 'Another event' }));
  });

  it('gives way to the next one, which gets its full time', async () => {
    await renderSaver();
    save('First');
    pass(7_000);
    save('Second');

    pass(7_000);
    assert.equal(toast(), 'Second');
  });
});
