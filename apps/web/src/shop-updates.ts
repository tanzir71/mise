export type ShopUpdate = {
  version: string;
  date?: string;
  highlights: string[];
};

// Read only the plain-language list. Developer notes stay in the original log.
export function shopUpdates(markdown: string): ShopUpdate[] {
  const updates: ShopUpdate[] = [];
  let release: ShopUpdate | undefined;
  let inHighlights = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      const match = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/.exec(
        line,
      );
      release = match
        ? { version: match[1], date: match[2], highlights: [] }
        : undefined;
      if (release) updates.push(release);
      inHighlights = false;
    } else if (line.startsWith('### ')) {
      inHighlights = line.trimEnd() === '### Shop highlights';
    } else if (release && inHighlights && line.startsWith('- ')) {
      const text = line.slice(2).trim();
      if (text) release.highlights.push(text);
    }
  }
  return updates.filter((update) => update.highlights.length);
}
