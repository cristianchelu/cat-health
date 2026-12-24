import type { CropSquare } from './photoCrop';

/** Twice the size the server stores, so its own resize has detail to work with. */
const OUTPUT_EDGE = 512;
const OUTPUT_QUALITY = 0.9;

/**
 * The chosen square as a small JPEG, whatever the size of the original. The
 * image element is already upright, and the canvas keeps it that way.
 */
async function renderPhotoCrop(
  image: HTMLImageElement,
  square: CropSquare,
): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = OUTPUT_EDGE;
  canvas.height = OUTPUT_EDGE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas to crop the photo with');

  // JPEG has no transparency; without this a transparent PNG turns black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, OUTPUT_EDGE, OUTPUT_EDGE);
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

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', OUTPUT_QUALITY);
  });
  if (!blob) throw new Error('The browser could not encode the photo');
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
}

export { renderPhotoCrop };
