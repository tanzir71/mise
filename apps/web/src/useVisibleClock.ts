import { useEffect, useState } from 'react';

/** Refresh date buckets and expiring controls on resume, even after device sleep. */
export function useVisibleClock() {
  const clock = useState(Date.now);
  const [, setNow] = clock;
  useEffect(() => {
    let timer: number | undefined;
    const tick = () => setNow(Date.now());
    const sync = () => {
      window.clearInterval(timer);
      if (document.hidden) return;
      tick();
      timer = window.setInterval(tick, 30000);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [setNow]);
  return clock;
}
