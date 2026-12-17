import { readFileSync } from 'node:fs';

/** The control panel a fake cloud serves at `/` to a browser; it reads `/__panel/model` and posts controls. */
export const PANEL_HTML = readFileSync(
  new URL('./panel.html', import.meta.url),
  'utf8',
);
