import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import { orientFrame, type CameraView } from '../cameraView.ts';

/** A 200×100 frame, red on its left half and blue on its right. */
async function splitFrame(): Promise<Buffer> {
  const blue = await sharp({
    create: {
      width: 100,
      height: 100,
      channels: 3,
      background: { r: 0, g: 0, b: 255 },
    },
  })
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: 200,
      height: 100,
      channels: 3,
      background: { r: 255, g: 0, b: 0 },
    },
  })
    .composite([{ input: blue, left: 100, top: 0 }])
    .jpeg()
    .toBuffer();
}

const TURNS: { rotate: number; size: [number, number] }[] = [
  { rotate: 90, size: [100, 200] },
  { rotate: -90, size: [100, 200] },
  { rotate: 180, size: [200, 100] },
];

async function shown(view: CameraView) {
  const pipeline = await orientFrame(await splitFrame(), view);
  const { data, info } = await pipeline
    .raw()
    .toBuffer({ resolveWithObject: true });
  const centre =
    (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) *
    info.channels;
  return {
    width: info.width,
    height: info.height,
    red: data[centre],
    blue: data[centre + 2],
  };
}

describe('orientFrame', () => {
  it('keeps the whole frame when the view has no crop or turn', async () => {
    const frame = await shown({});
    assert.deepEqual([frame.width, frame.height], [200, 100]);
  });

  it('reads a crop of fractions as parts of the frame', async () => {
    const frame = await shown({
      crop: { left: 0.5, top: 0, width: 0.5, height: 1 },
    });
    assert.deepEqual([frame.width, frame.height], [100, 100]);
    assert.ok(frame.blue > 200 && frame.red < 60);
  });

  it('reads a crop of larger numbers as pixels', async () => {
    const frame = await shown({
      crop: { left: 10, top: 20, width: 80, height: 60 },
    });
    assert.deepEqual([frame.width, frame.height], [80, 60]);
    assert.ok(frame.red > 200 && frame.blue < 60);
  });

  it('holds a crop that runs past the edge inside the frame', async () => {
    const frame = await shown({
      crop: { left: 150, top: 50, width: 400, height: 400 },
    });
    assert.deepEqual([frame.width, frame.height], [50, 50]);
  });

  for (const { rotate, size } of TURNS) {
    it(`turns the frame ${rotate}°`, async () => {
      const frame = await shown({ rotate });
      assert.deepEqual([frame.width, frame.height], size);
    });
  }

  it('snaps a turn to the nearest quarter', async () => {
    const frame = await shown({ rotate: 80 });
    assert.deepEqual([frame.width, frame.height], [100, 200]);
  });

  it('turns a wide crop upright without running out of the frame', async () => {
    const frame = await shown({
      crop: { left: 0.25, top: 0.2, width: 0.7, height: 0.5 },
      rotate: -90,
    });
    assert.deepEqual([frame.width, frame.height], [50, 140]);
  });

  it('refuses bytes that are not a picture', async () => {
    await assert.rejects(() => orientFrame(Buffer.from('<html>'), {}));
  });
});
