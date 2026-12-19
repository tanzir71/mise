import { useLayoutEffect, useRef, useState } from 'react';

const pageSize = 80;

/** Focus the first newly revealed item, including when the button disappears. */
export function useItemPage() {
  const [limit, setLimit] = useState(pageSize);
  const list = useRef<HTMLDivElement>(null);
  const next = useRef<number | null>(null);
  useLayoutEffect(() => {
    const index = next.current;
    next.current = null;
    if (index !== null) {
      list.current?.querySelectorAll<HTMLElement>('[data-item-row]')[index]?.focus();
    }
  }, [limit]);
  return {
    list, limit,
    reset() {
      next.current = null;
      setLimit(pageSize);
    },
    more() {
      next.current = limit;
      setLimit(limit + pageSize);
    },
  };
}
