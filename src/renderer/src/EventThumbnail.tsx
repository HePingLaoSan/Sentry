import { useEffect, useRef, useState } from 'react';
import type { SentryEvent } from '../../shared/types';

export function EventThumbnail({ event }: { event: SentryEvent }) {
  const container = useRef<HTMLSpanElement>(null);
  const [url, setURL] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let objectURL: string | undefined;
    setURL(undefined);
    setFailed(false);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      if (!event.thumbnailFile) return;
      void window.sentry.readThumbnail(event.id).then((buffer) => {
        if (!buffer || disposed) return;
        objectURL = URL.createObjectURL(new Blob([buffer], { type: 'image/png' }));
        setURL(objectURL);
      }).catch(() => { if (!disposed) setFailed(true); });
    }, { rootMargin: '160px' });
    if (container.current) observer.observe(container.current);
    return () => {
      disposed = true;
      observer.disconnect();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [event.id, event.thumbnailFile]);

  return <span className="event-thumbnail" ref={container}>
    {url && !failed ? <img src={url} alt="事件画面缩略图" onError={() => setFailed(true)} />
      : <span className="thumbnail-fallback" aria-label="暂无缩略图"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" /><path d="m4 17 5-5 4 4 3-3 5 4" stroke="currentColor" /></svg></span>}
  </span>;
}
