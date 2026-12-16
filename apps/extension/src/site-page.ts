import type { SiteLayout, SitePath } from '../../../packages/core/site-recipe';

// Chrome serializes this function for the isolated world. Keep it self-contained.
export async function readSiteBoard(
  expected: string,
  template: SiteLayout | null,
) {
  const check = () => {
    if (
      location.href !== expected ||
      window !== window.top ||
      !document.body ||
      document.visibilityState !== 'visible' ||
      document.querySelector(
        'input[type=password],input[autocomplete=one-time-code],input[autocomplete^=cc-],form[action*="login" i]',
      )
    )
      throw Error();
  };
  const reject =
    'form,input,textarea,select,button,a,iframe,[role=button],[role=textbox],[contenteditable],[hidden],[aria-hidden=true],[inert],[data-private]';
  const visible = (e: Element) => {
    if (
      !(e instanceof HTMLElement) ||
      !e.isConnected ||
      e.closest(reject) ||
      e.querySelector(reject) ||
      e.childElementCount !== 0 ||
      !e.getClientRects().length
    )
      throw Error();
    for (let n: HTMLElement | null = e; n; n = n.parentElement) {
      const css = getComputedStyle(n);
      if (
        css.display === 'none' ||
        css.visibility !== 'visible' ||
        Number(css.opacity) === 0 ||
        css.contentVisibility === 'hidden'
      )
        throw Error();
    }
    const value = e.innerText.trim();
    if (!value || value.length > 100) throw Error();
    return value;
  };
  const walk = (from: Element, steps: SitePath) => {
    let current = from;
    for (const [tag, index] of steps) {
      current = current.children[index];
      if (!current || current.localName !== tag) throw Error();
    }
    return current;
  };
  const path = (root: Element, leaf: Element) => {
    const steps: SitePath = [];
    let current = leaf;
    while (current !== root) {
      const parent = current.parentElement;
      if (!parent || steps.length >= 16) throw Error();
      steps.unshift([
        current.localName,
        Array.prototype.indexOf.call(parent.children, current),
      ]);
      current = parent;
    }
    if (!steps.length) throw Error();
    return steps;
  };
  async function point(): Promise<SiteLayout> {
    const points: HTMLElement[] = [];
    const marks: HTMLElement[] = [];
    const stop = new AbortController(),
      { signal } = stop;
    const message = document.createElement('div');
    message.style.cssText =
      'position:fixed;inset:12px auto auto 50%;transform:translateX(-50%);background:#181818;color:white;border-radius:12px;padding:10px 16px;font:14px system-ui;z-index:2147483647;pointer-events:none';
    const prompt = () => {
      message.textContent =
        'Mise · Click ' +
        ['the order number', 'the customer name', 'the total'][points.length] +
        ' · Esc to stop';
    };
    prompt();
    document.documentElement.append(message);
    const timeout = setTimeout(() => stop.abort(), 60000);
    try {
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Error()), { once: true });
        window.addEventListener(
          'keydown',
          (e) => {
            if (e.key === 'Escape') stop.abort();
          },
          { capture: true, signal },
        );
        window.addEventListener('pagehide', () => stop.abort(), { signal });
        window.addEventListener(
          'click',
          (e) => {
            if (!e.isTrusted) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            try {
              check();
              const field = e.target;
              if (!(field instanceof HTMLElement) || points.includes(field))
                throw Error();
              visible(field);
              points.push(field);
              const mark = document.createElement('span'),
                rect = field.getBoundingClientRect();
              mark.style.cssText =
                'position:absolute;border:1px dashed #e64712;pointer-events:none;z-index:2147483646;box-sizing:border-box';
              Object.assign(mark.style, {
                left: rect.left + scrollX + 'px',
                top: rect.top + scrollY + 'px',
                width: rect.width + 'px',
                height: rect.height + 'px',
              });
              document.documentElement.append(mark);
              marks.push(mark);
              if (points.length === 3) resolve();
              else prompt();
            } catch {
              stop.abort();
            }
          },
          { signal, capture: true },
        );
      });
      // A common ancestor might be the entire list if a click landed on a
      // neighbouring order. Reject mixed semantic rows and repeated subtrees.
      const containers = new Set(
        points.map((el) =>
          el.closest('article,li,tr,[role="row"],[role="listitem"]'),
        ),
      );
      if (containers.size !== 1) throw Error();
      let card: HTMLElement | null = points[0].parentElement;
      while (card && !points.every((el) => card!.contains(el)))
        card = card.parentElement;
      if (!card || !card.parentElement || card === document.body) throw Error();
      const fields = points.map((el) =>
        path(card!, el),
      ) as SiteLayout['fields'];
      const branches = new Set(fields.map((steps) => steps[0][1]));
      const structure = new Set<string>();
      for (const index of branches) {
        const child = card.children[index];
        if (child.childElementCount < 3) continue;
        const shape = [
          child.localName,
          ...Array.from(child.children, (c) => c.localName),
        ].join('/');
        if (structure.has(shape)) throw Error();
        structure.add(shape);
      }
      return {
        board: path(document.body, card.parentElement),
        card: card.localName,
        fields,
      };
    } finally {
      clearTimeout(timeout);
      stop.abort();
      message.remove();
      for (const mark of marks) mark.remove();
    }
  }
  try {
    check();
    const layout = template ?? (await point());
    check();
    const board = walk(document.body, layout.board);
    if (!board.children.length || board.children.length > 200) throw Error();
    const rows = Array.from(board.children, (card) => {
      if (card.localName !== layout.card) throw Error();
      return layout.fields.map((p) => visible(walk(card, p)));
    });
    return { layout, rows };
  } catch {
    return null;
  }
}
