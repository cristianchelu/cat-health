import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Slider } from '@/components/ui/Slider';
import {
  MAX_CROP_ZOOM,
  MIN_CROP_ZOOM,
  cropSquare,
  initialCrop,
  zoomCrop,
  type PhotoCrop,
} from '@/lib/photoCrop';
import { renderPhotoCrop } from '@/lib/renderPhotoCrop';
import PhotoCropStage from './PhotoCropStage';
import './PhotoPositionDialog.css';

interface PhotoPositionDialogProps {
  /** The photo as picked, at any size. Mount one dialog per photo. */
  file: File;
  /** Receives the chosen square, small enough to upload. */
  onUse: (photo: File) => void;
  onCancel: () => void;
  /** The browser could not open or crop the photo. */
  onError: () => void;
}

/** Lets the user choose which part of a photo the round avatar shows. */
const PhotoPositionDialog: React.FC<PhotoPositionDialogProps> = ({
  file,
  onUse,
  onCancel,
  onError,
}) => {
  const { t } = useTranslation();
  const [src, setSrc] = React.useState<string | null>(null);
  const [image, setImage] = React.useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = React.useState<PhotoCrop | null>(null);
  const [rendering, setRendering] = React.useState(false);

  React.useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const photo = React.useMemo(
    () => image && { width: image.naturalWidth, height: image.naturalHeight },
    [image],
  );

  const handleLoad = (loaded: HTMLImageElement) => {
    setImage(loaded);
    setCrop(
      initialCrop({
        width: loaded.naturalWidth,
        height: loaded.naturalHeight,
      }),
    );
  };

  const applyCrop = async () => {
    if (!image || !photo || !crop) return;
    setRendering(true);
    try {
      onUse(await renderPhotoCrop(image, cropSquare(photo, crop), file.type));
    } catch {
      onError();
    }
  };

  const zoom = crop?.zoom ?? MIN_CROP_ZOOM;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !rendering) onCancel();
      }}
    >
      <DialogContent
        className="photo-position-dialog"
        showCloseButton={false}
        // A finger that lands just off the frame must not throw the photo away.
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('settings.photo_position.title')}</DialogTitle>
          <DialogDescription>
            {t('settings.photo_position.hint')}
          </DialogDescription>
        </DialogHeader>
        <div className="photo-position-dialog-frame">
          {src && (
            <PhotoCropStage
              src={src}
              label={t('settings.photo_position.frame_label')}
              photo={photo}
              crop={crop}
              onCropChange={(update) =>
                setCrop((current) => current && update(current))
              }
              onLoad={handleLoad}
              onError={onError}
            />
          )}
        </div>
        <Slider
          label={t('settings.photo_position.zoom_label')}
          value={zoom}
          min={MIN_CROP_ZOOM}
          max={MAX_CROP_ZOOM}
          step={0.05}
          valueText={`${Math.round(zoom * 100)}%`}
          disabled={!photo || rendering}
          onValueChange={(next) =>
            setCrop(
              (current) => photo && current && zoomCrop(photo, current, next),
            )
          }
        />
        <DialogFooter>
          <Button
            type="button"
            variant="neutral"
            onClick={onCancel}
            disabled={rendering}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void applyCrop()}
            disabled={!photo || rendering}
          >
            {t('settings.photo_position.use')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export { type PhotoPositionDialogProps };
export default PhotoPositionDialog;
