import { useEffect, useRef, useState } from 'react';
import { VideoOff } from 'lucide-react';
import type { DemoMedia } from '../../../domain/demos/demoTypes';
import { blobOfDataUrl } from '../../../collab/trusted/moveImages';
import { useImages } from '../../images/imagesContext';

/** How long after the store could not be reached it is asked again. */
const RETRY_MS = 15_000;

/**
 * A demo's video. When presenting it starts by itself; anywhere else it
 * waits to be started. It is fetched whole first, with the person's session,
 * so that playing it does not depend on the connection.
 */
export function DemoVideo({
  media,
  title,
  autoPlay,
}: {
  media: DemoMedia;
  title: string;
  autoPlay: boolean;
}) {
  const images = useImages();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { id, dataUrl } = media;

  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const show = (blob: Blob) => {
      made = URL.createObjectURL(blob);
      setProblem(null);
      setUrl(made);
    };
    const look = async () => {
      if (dataUrl) return show(blobOfDataUrl(dataUrl));
      const load = await images?.loadFile(id, 'document').catch(() => null);
      if (gone) return;
      if (load?.ok) return show(load.blob);
      setProblem(load?.message ?? 'This video is not available here');
      if (load?.reason === 'offline') retry = setTimeout(() => void look(), RETRY_MS);
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(retry);
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [images, id, dataUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!url || !autoPlay || !video) return;
    void video.play().catch(() => {
      // Someone following has not clicked anything, and a browser then plays
      // nothing with sound. They can turn it on.
      if (videoRef.current !== video) return;
      video.muted = true;
      void video.play().catch(() => {});
    });
  }, [url, autoPlay]);

  if (url && !problem) {
    return (
      <video
        ref={videoRef}
        src={url}
        controls
        playsInline
        aria-label={title}
        onError={() => setProblem('This browser cannot play this video')}
      />
    );
  }
  return (
    <div className="demo-stage__placeholder" role="status">
      <VideoOff className="demo-stage__placeholder-icon" aria-hidden="true" />
      <div className="demo-stage__placeholder-title">{title}</div>
      <div className="demo-stage__placeholder-message">{problem ?? 'Loading the video…'}</div>
    </div>
  );
}
