/**
 * What a browser can tell about a video: whether it can play it, how long it
 * is, and what its first frame looks like.
 */

export interface VideoLook {
  /** A data URL of the first frame. */
  poster: string;
  width: number;
  height: number;
  seconds: number;
}

/** A file that never says whether it can be played is one that cannot be. */
const PATIENCE_MS = 15_000;

/** Null when this browser cannot play it. */
export async function lookAtVideo(blob: Blob): Promise<VideoLook | null> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const until = (event: string, isSo: () => boolean) =>
    new Promise<void>((resolve, reject) => {
      if (isSo()) return resolve();
      const timer = setTimeout(() => reject(new Error('It took too long.')), PATIENCE_MS);
      const settle = (then: () => void) => () => {
        clearTimeout(timer);
        then();
      };
      video.addEventListener(event, () => isSo() && settle(resolve)());
      video.addEventListener(
        'error',
        settle(() => reject(new Error('It cannot be played.'))),
        {
          once: true,
        },
      );
    });
  try {
    video.src = url;
    await until('loadeddata', () => video.readyState >= 2);
    const { videoWidth: width, videoHeight: height } = video;
    // Sound and no picture.
    if (!width || !height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    const poster = canvas.toDataURL('image/jpeg', 0.92);
    if (!Number.isFinite(video.duration)) {
      // A recording made in a browser does not say how long it is until it
      // has been read to its end.
      video.currentTime = Number.MAX_SAFE_INTEGER;
      await until('durationchange', () => Number.isFinite(video.duration)).catch(() => {});
    }
    const seconds = Number.isFinite(video.duration) ? video.duration : 0;
    return { poster, width, height, seconds };
  } catch {
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
