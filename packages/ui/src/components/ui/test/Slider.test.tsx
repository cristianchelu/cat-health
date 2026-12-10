import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import * as React from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';

import { Slider } from '../Slider.tsx';
import { renderWithProviders } from '@/test/render.tsx';

const originalRect = HTMLElement.prototype.getBoundingClientRect;
const originalCapture = HTMLElement.prototype.setPointerCapture;

afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = originalRect;
  HTMLElement.prototype.setPointerCapture = originalCapture;
});

const DETENTS = [0, 21, 43, 64, 85, 106, 128, 149, 170];

function ControlledSlider({
  initial = 40,
  withDetents = true,
}: {
  initial?: number;
  withDetents?: boolean;
}) {
  const [value, setValue] = React.useState(initial);
  return (
    <Slider
      value={value}
      min={0}
      max={170}
      step={1}
      detents={withDetents ? DETENTS : undefined}
      onValueChange={setValue}
      label="Amount in grams"
      valueText={`${value} g`}
    />
  );
}

/**
 * jsdom lays nothing out, so every element answers with one 200px-wide,
 * 10px-tall box at y=100: at 0–170, x=100 is 85 and the vertical centre is 105.
 */
function layOutTrack() {
  const rect: DOMRect = {
    x: 0,
    y: 100,
    left: 0,
    right: 200,
    top: 100,
    bottom: 110,
    width: 200,
    height: 10,
    toJSON: () => ({}),
  };
  HTMLElement.prototype.getBoundingClientRect = () => rect;
}

const thumb = () => screen.getByRole('slider', { name: 'Amount in grams' });
const valueNow = () => thumb().getAttribute('aria-valuenow');
const press = (key: string) => fireEvent.keyDown(thumb(), { key });

describe('Slider', () => {
  it('exposes slider semantics with the value text', async () => {
    await renderWithProviders(<ControlledSlider />);

    assert.equal(valueNow(), '40');
    assert.equal(thumb().getAttribute('aria-valuemin'), '0');
    assert.equal(thumb().getAttribute('aria-valuemax'), '170');
    assert.equal(thumb().getAttribute('aria-valuetext'), '40 g');
  });

  it('moves one step on the right arrow', async () => {
    await renderWithProviders(<ControlledSlider />);
    press('ArrowRight');
    assert.equal(valueNow(), '41');
  });

  it('moves one step back on the left arrow', async () => {
    await renderWithProviders(<ControlledSlider />);
    press('ArrowLeft');
    assert.equal(valueNow(), '39');
  });

  it('jumps to the next detent on PageUp', async () => {
    await renderWithProviders(<ControlledSlider />);
    press('PageUp');
    assert.equal(valueNow(), '43');
  });

  it('jumps to the previous detent on PageDown', async () => {
    await renderWithProviders(<ControlledSlider />);
    press('PageDown');
    assert.equal(valueNow(), '21');
  });

  it('stops at the minimum', async () => {
    await renderWithProviders(<ControlledSlider />);
    press('Home');
    press('ArrowLeft');
    assert.equal(valueNow(), '0');
  });

  it('stops at the maximum', async () => {
    await renderWithProviders(<ControlledSlider />);
    press('End');
    press('ArrowRight');
    assert.equal(valueNow(), '170');
  });

  it('falls back to ten steps on page keys when there are no detents', async () => {
    await renderWithProviders(<ControlledSlider withDetents={false} />);
    press('PageUp');
    assert.equal(valueNow(), '50');
  });

  it('drags at single-step precision above the middle of the track', async () => {
    await renderWithProviders(<ControlledSlider />);
    layOutTrack();

    fireEvent.pointerDown(thumb(), {
      pointerId: 1,
      clientX: 101,
      clientY: 102,
    });

    assert.equal(valueNow(), '86');
  });

  it('snaps a drag to the nearest detent below the middle of the track', async () => {
    await renderWithProviders(<ControlledSlider />);
    layOutTrack();

    fireEvent.pointerDown(thumb(), {
      pointerId: 1,
      clientX: 101,
      clientY: 108,
    });

    assert.equal(valueNow(), '85');
  });

  it('switches back to fine precision mid-drag', async () => {
    await renderWithProviders(<ControlledSlider />);
    layOutTrack();

    fireEvent.pointerDown(thumb(), {
      pointerId: 1,
      clientX: 101,
      clientY: 108,
    });
    fireEvent.pointerMove(thumb(), {
      pointerId: 1,
      clientX: 110,
      clientY: 101,
    });

    assert.equal(valueNow(), '94');
  });

  it('still moves when the browser refuses to capture the pointer', async () => {
    await renderWithProviders(<ControlledSlider />);
    layOutTrack();
    /* Chrome throws NotFoundError for a pointer that is already gone. */
    HTMLElement.prototype.setPointerCapture = () => {
      throw new Error('NotFoundError');
    };

    fireEvent.pointerDown(thumb(), {
      pointerId: 1,
      clientX: 101,
      clientY: 102,
    });

    assert.equal(valueNow(), '86');
  });

  it('ignores pointer moves that are not part of a drag', async () => {
    await renderWithProviders(<ControlledSlider />);
    layOutTrack();

    fireEvent.pointerMove(thumb(), { pointerId: 1, clientX: 10, clientY: 102 });

    assert.equal(valueNow(), '40');
  });

  it('labels only the detents it is given a label for', async () => {
    await renderWithProviders(
      <Slider
        value={40}
        min={0}
        max={170}
        step={1}
        detents={DETENTS}
        detentLabels={new Map([[85, '1 pouch']])}
        onValueChange={() => {}}
        label="Amount in grams"
      />,
    );

    assert.ok(screen.getByText('1 pouch'));
    assert.equal(screen.queryByText('0'), null);
    assert.equal(screen.queryByText('170'), null);
  });

  it('hugs an edge only with a label at a true end of the track', async () => {
    await renderWithProviders(
      <Slider
        value={40}
        min={0}
        max={170}
        step={1}
        detents={[43, 170]}
        detentLabels={
          new Map([
            [43, '¼'],
            [170, '1 pouch'],
          ])
        }
        onValueChange={() => {}}
        label="Amount in grams"
      />,
    );

    /* Placement is CSS; the modifier class is all jsdom can observe of it. */
    assert.equal(screen.getByText('¼').classList.contains('at-end'), false);
    assert.equal(
      screen.getByText('1 pouch').classList.contains('at-end'),
      true,
    );
  });

  it('marks every detent on the track', async () => {
    const { container } = await renderWithProviders(
      <Slider
        value={40}
        min={0}
        max={170}
        step={1}
        detents={DETENTS}
        onValueChange={() => {}}
        label="Amount in grams"
      />,
    );

    /* Ticks are aria-hidden decoration, so the class is their only handle. */
    assert.equal(container.querySelectorAll('.slider-tick').length, 9);
  });
});
