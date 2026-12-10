import sharp, { type OverlayOptions } from 'sharp';

import { orientFrame, type CameraView } from './cameraView.ts';

export const CAMERA_PREVIEW_CELL_PX = 80;

export type AtlasCellInput = CameraView & {
  deviceId: number;
  jpeg: Buffer;
  capturedAt: number;
};

export type AtlasLayoutDevice = {
  id: number;
  x: number;
  y: number;
};

export type AtlasLayout = {
  generation: number;
  cell_size: number;
  columns: number;
  width: number;
  height: number;
  devices: AtlasLayoutDevice[];
};

export type AtlasResult = {
  jpeg: Buffer;
  layout: AtlasLayout;
};

export const EMPTY_ATLAS_LAYOUT: AtlasLayout = {
  generation: 0,
  cell_size: CAMERA_PREVIEW_CELL_PX,
  columns: 0,
  width: 0,
  height: 0,
  devices: [],
};

function layoutGeneration(cells: readonly AtlasCellInput[]): number {
  let hash = 2166136261;
  for (const cell of cells) {
    const part = `${cell.deviceId}:${cell.capturedAt}`;
    for (let i = 0; i < part.length; i++) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return hash >>> 0;
}

/** One watching device's ROI, square `cover` into a cell. */
export async function renderPreviewCell(
  input: AtlasCellInput,
  cellPx = CAMERA_PREVIEW_CELL_PX,
): Promise<Buffer> {
  const pipeline = await orientFrame(input.jpeg, input);
  return pipeline
    .resize(cellPx, cellPx, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 70 })
    .toBuffer();
}

/** One watching device's ROI whole, its longest edge at most `maxEdgePx`. */
export async function renderPreviewFrame(
  input: AtlasCellInput,
  maxEdgePx: number,
): Promise<Buffer> {
  const pipeline = await orientFrame(input.jpeg, input);
  return pipeline
    .resize(maxEdgePx, maxEdgePx, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 75 })
    .toBuffer();
}

/**
 * Pack watching-device cells left-to-right, top-to-bottom, sorted by device
 * id so a membership change is the only thing that moves neighbours.
 */
export async function composeAtlas(
  inputs: readonly AtlasCellInput[],
  cellPx = CAMERA_PREVIEW_CELL_PX,
): Promise<AtlasResult | undefined> {
  const sorted = [...inputs].sort((a, b) => a.deviceId - b.deviceId);
  const rendered: { deviceId: number; jpeg: Buffer }[] = [];

  for (const input of sorted) {
    try {
      rendered.push({
        deviceId: input.deviceId,
        jpeg: await renderPreviewCell(input, cellPx),
      });
    } catch (error) {
      console.error(
        `[composeAtlas] skipped preview cell for device ${input.deviceId}:`,
        error,
      );
    }
  }

  if (rendered.length === 0) return undefined;

  const columns = Math.ceil(Math.sqrt(rendered.length));
  const rows = Math.ceil(rendered.length / columns);
  const width = columns * cellPx;
  const height = rows * cellPx;
  const devices: AtlasLayoutDevice[] = [];
  const composites: OverlayOptions[] = [];

  rendered.forEach((cell, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = col * cellPx;
    const y = row * cellPx;
    devices.push({ id: cell.deviceId, x, y });
    composites.push({ input: cell.jpeg, left: x, top: y });
  });

  const jpeg = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 0, g: 0, b: 0 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 70 })
    .toBuffer();

  return {
    jpeg,
    layout: {
      generation: layoutGeneration(sorted),
      cell_size: cellPx,
      columns,
      width,
      height,
      devices,
    },
  };
}
