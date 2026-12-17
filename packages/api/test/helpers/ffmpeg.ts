import { execa } from 'execa';

/** The `skip` option for a test that shells out to ffmpeg, which CI runners do not install. */
export const SKIP_WITHOUT_FFMPEG: false | string = await execa('ffmpeg', [
  '-version',
]).then(
  () => false,
  () => 'ffmpeg is not installed',
);
