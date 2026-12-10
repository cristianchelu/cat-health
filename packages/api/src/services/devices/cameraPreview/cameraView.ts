import sharp, { type Sharp } from 'sharp';
import { normalizeCameraRotation } from 'shared';

export interface CameraCrop {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The part of a camera's frame a device looks at, and the turn that makes it upright. */
export interface CameraView {
  /** Fractions of the frame when every value is at most 1, pixels otherwise. */
  crop?: CameraCrop;
  rotate?: number;
}

/** The crop in pixels, held inside the frame; undefined when nothing is left of it. */
function pixelCrop(
  crop: CameraCrop | undefined,
  width: number,
  height: number,
): CameraCrop | undefined {
  if (!crop) return undefined;
  const normalized =
    crop.left <= 1 && crop.top <= 1 && crop.width <= 1 && crop.height <= 1;
  const scaleX = normalized ? width : 1;
  const scaleY = normalized ? height : 1;
  const abs = {
    left: Math.round(crop.left * scaleX),
    top: Math.round(crop.top * scaleY),
    width: Math.round(crop.width * scaleX),
    height: Math.round(crop.height * scaleY),
  };

  const left = Math.min(Math.max(abs.left, 0), Math.max(width - 1, 0));
  const top = Math.min(Math.max(abs.top, 0), Math.max(height - 1, 0));
  const extractWidth = Math.min(Math.max(abs.width, 1), width - left);
  const extractHeight = Math.min(Math.max(abs.height, 1), height - top);
  if (extractWidth < 1 || extractHeight < 1) return undefined;
  return { left, top, width: extractWidth, height: extractHeight };
}

/**
 * The frame as the device shows it, as a pipeline the caller finishes with
 * its own size and encoding. Throws when the bytes are not a picture.
 */
export async function orientFrame(
  jpeg: Buffer,
  view: CameraView,
): Promise<Sharp> {
  const metadata = await sharp(jpeg).metadata();
  const sourceWidth = metadata.width ?? 0;
  const sourceHeight = metadata.height ?? 0;
  if (sourceWidth < 1 || sourceHeight < 1) {
    throw new Error('Camera frame has no dimensions');
  }

  let pipeline = sharp(jpeg);
  const crop = pixelCrop(view.crop, sourceWidth, sourceHeight);
  if (crop) {
    pipeline = pipeline.extract(crop);
  }
  // Sharp runs rotate+resize before extract in one pipeline, which swaps
  // axes and then overflows a landscape ROI. Flatten crop before rotate.
  const angle = normalizeCameraRotation(view.rotate);
  if (angle) {
    pipeline = sharp(await pipeline.toBuffer()).rotate(angle);
  }
  return pipeline;
}
