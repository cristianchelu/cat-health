import * as React from 'react';
import {
  cropSquare,
  panCrop,
  zoomCrop,
  type PhotoCrop,
  type PhotoSize,
} from '@/lib/photoCrop';
import './PhotoCropStage.css';

/** How far an arrow key moves the photo, as a fraction of the frame. */
const KEY_STEP = 0.05;

const KEY_MOVES: Record<string, readonly [number, number]> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
};

interface Point {
  x: number;
  y: number;
}

interface PhotoCropStageProps {
  src: string;
  /** Accessible name of the frame. */
  label: string;
  /** Null until the photo has loaded. */
  photo: PhotoSize | null;
  crop: PhotoCrop | null;
  onCropChange: (update: (crop: PhotoCrop) => PhotoCrop) => void;
  onLoad: (image: HTMLImageElement) => void;
  onError: () => void;
}

/** The middle of the fingers on the frame, and how far apart they are. */
function gestureOf(points: Point[]): Point & { spread: number } {
  const [first, second = first] = points;
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    spread: Math.hypot(first.x - second.x, first.y - second.y),
  };
}

function imageStyle(photo: PhotoSize, crop: PhotoCrop): React.CSSProperties {
  const { left, top, side } = cropSquare(photo, crop);
  return {
    width: `${(photo.width / side) * 100}%`,
    height: `${(photo.height / side) * 100}%`,
    left: `${(-left / side) * 100}%`,
    top: `${(-top / side) * 100}%`,
  };
}

/**
 * A photo behind a round window. One finger or the mouse moves it, two fingers
 * zoom it, and the arrow keys nudge it.
 */
const PhotoCropStage: React.FC<PhotoCropStageProps> = ({
  src,
  label,
  photo,
  crop,
  onCropChange,
  onLoad,
  onError,
}) => {
  const pointers = React.useRef(new Map<number, Point>());

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointers.current.size >= 2) return;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone; the gesture works without capture.
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!photo || !pointers.current.has(event.pointerId)) return;
    const frame = event.currentTarget.getBoundingClientRect();
    if (frame.width === 0) return;

    const before = gestureOf([...pointers.current.values()]);
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    const after = gestureOf([...pointers.current.values()]);

    const scale =
      before.spread > 0 && after.spread > 0 ? after.spread / before.spread : 1;
    onCropChange((current) => {
      const moved = panCrop(
        photo,
        current,
        (after.x - before.x) / frame.width,
        (after.y - before.y) / frame.height,
      );
      if (scale === 1) return moved;
      return zoomCrop(
        photo,
        moved,
        moved.zoom * scale,
        (after.x - frame.left) / frame.width - 0.5,
        (after.y - frame.top) / frame.height - 0.5,
      );
    });
  };

  const releasePointer = (event: React.PointerEvent) => {
    pointers.current.delete(event.pointerId);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const move = KEY_MOVES[event.key];
    if (!move || !photo) return;
    event.preventDefault();
    onCropChange((current) => panCrop(photo, current, move[0], move[1]));
  };

  return (
    <div
      className="photo-crop-stage"
      role="group"
      aria-label={label}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={releasePointer}
      onPointerCancel={releasePointer}
      onLostPointerCapture={releasePointer}
      onKeyDown={handleKeyDown}
    >
      <img
        className={photo ? undefined : 'loading'}
        src={src}
        alt=""
        draggable={false}
        style={photo && crop ? imageStyle(photo, crop) : undefined}
        onLoad={(event) => onLoad(event.currentTarget)}
        onError={onError}
      />
    </div>
  );
};

export { type PhotoCropStageProps };
export default PhotoCropStage;
