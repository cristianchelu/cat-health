interface PhotoSize {
  width: number;
  height: number;
}

/** A square cut from a photo: its centre in photo pixels, and how far in it is zoomed. */
interface PhotoCrop {
  centerX: number;
  centerY: number;
  /** 1 is the largest square the photo holds. */
  zoom: number;
}

interface CropSquare {
  left: number;
  top: number;
  side: number;
}

const MIN_CROP_ZOOM = 1;
const MAX_CROP_ZOOM = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sideOf(photo: PhotoSize, zoom: number): number {
  return Math.min(photo.width, photo.height) / zoom;
}

/** The nearest crop that lies wholly inside the photo. */
function clampCrop(photo: PhotoSize, crop: PhotoCrop): PhotoCrop {
  const zoom = clamp(crop.zoom, MIN_CROP_ZOOM, MAX_CROP_ZOOM);
  const half = sideOf(photo, zoom) / 2;
  return {
    zoom,
    centerX: clamp(crop.centerX, half, photo.width - half),
    centerY: clamp(crop.centerY, half, photo.height - half),
  };
}

/** The largest square, in the middle of the photo. */
function initialCrop(photo: PhotoSize): PhotoCrop {
  return {
    centerX: photo.width / 2,
    centerY: photo.height / 2,
    zoom: MIN_CROP_ZOOM,
  };
}

function cropSquare(photo: PhotoSize, crop: PhotoCrop): CropSquare {
  const side = sideOf(photo, crop.zoom);
  return {
    left: crop.centerX - side / 2,
    top: crop.centerY - side / 2,
    side,
  };
}

/** Moves the photo under the frame; `dx` and `dy` are fractions of the frame. */
function panCrop(
  photo: PhotoSize,
  crop: PhotoCrop,
  dx: number,
  dy: number,
): PhotoCrop {
  const side = sideOf(photo, crop.zoom);
  return clampCrop(photo, {
    ...crop,
    centerX: crop.centerX - dx * side,
    centerY: crop.centerY - dy * side,
  });
}

/**
 * Zooms while the photo point under (`x`, `y`) stays put. Both are fractions
 * of the frame, measured from its centre.
 */
function zoomCrop(
  photo: PhotoSize,
  crop: PhotoCrop,
  zoom: number,
  x = 0,
  y = 0,
): PhotoCrop {
  const nextZoom = clamp(zoom, MIN_CROP_ZOOM, MAX_CROP_ZOOM);
  const shrink = sideOf(photo, crop.zoom) - sideOf(photo, nextZoom);
  return clampCrop(photo, {
    zoom: nextZoom,
    centerX: crop.centerX + x * shrink,
    centerY: crop.centerY + y * shrink,
  });
}

export {
  type CropSquare,
  type PhotoCrop,
  type PhotoSize,
  MAX_CROP_ZOOM,
  MIN_CROP_ZOOM,
  cropSquare,
  initialCrop,
  panCrop,
  zoomCrop,
};
