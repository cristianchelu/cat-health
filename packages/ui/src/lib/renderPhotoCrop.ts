import type { CropSquare } from './photoCrop';

/** Twice the size the server stores, so its own resize has detail to work with. */
const OUTPUT_EDGE = 512;
const OUTPUT_QUALITY = 0.9;

/**
 * The chosen square as a small image, whatever the size of the original. A JPEG
 * stays one; any other type may be transparent, so it becomes a PNG. The image
 * element is already upright, and the canvas keeps it that way.
 */
async function renderPhotoCrop(
  image: HTMLImageElement,
  square: CropSquare,
  sourceType: string,
): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = OUTPUT_EDGE;
  canvas.height = OUTPUT_EDGE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas to crop the photo with');

  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    square.left,
    square.top,
    square.side,
    square.side,
    0,
    0,
    OUTPUT_EDGE,
    OUTPUT_EDGE,
  );

  const isJpeg = sourceType === 'image/jpeg';
  const type = isJpeg ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, OUTPUT_QUALITY);
  });
  if (!blob) throw new Error('The browser could not encode the photo');
  return new File([blob], isJpeg ? 'photo.jpg' : 'photo.png', { type });
}

export { renderPhotoCrop };
