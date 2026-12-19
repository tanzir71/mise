import { useEffect, useState } from 'react';

/** Never offer the previous file for viewing or download while the next URL is being made. */
export function useImagePreview(blob?: Blob) {
  const [source, setSource] = useState<{ blob: Blob; url: string } | null>(null);
  const [broken, setBroken] = useState('');
  useEffect(() => {
    if (!blob) { setSource(null); return; }
    let url = '';
    try { url = URL.createObjectURL(blob); } catch { /* Allow manual entry without a preview. */ }
    setSource({ blob, url });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [blob]);
  const current = source?.blob === blob ? source : null;
  const url = current?.url ?? '';
  return { url, failed: !!current && (!url || broken === url), onError: () => setBroken(url) };
}
