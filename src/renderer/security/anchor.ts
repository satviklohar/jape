import { useEffect, useState } from 'react';

// Where the prompt and Site information sit: just under the padlock at the left of the address bar.

export interface Anchor {
  left: number;
  top: number;
}

export function readAnchor(width: number): Anchor {
  const el = document.getElementById('site-info-btn') ?? document.getElementById('address-form');
  const rect = el?.getBoundingClientRect();
  const visible = rect && rect.width > 0 && rect.height > 0;
  const left = visible ? rect.left - 12 : 12;
  const top = visible ? rect.bottom + 10 : 56;
  return { left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), top };
}

/** Keeps the anchor current while `active` (window resizes, sidebar collapsing…). */
export function useAnchor(active: boolean, width: number): Anchor {
  const [anchor, setAnchor] = useState<Anchor>(() => readAnchor(width));
  useEffect(() => {
    if (!active) return;
    const update = () => setAnchor(readAnchor(width));
    update();
    window.addEventListener('resize', update);
    window.addEventListener('jape-active-tab', update);
    // The sidebar can collapse or expand while it's open.
    const observer = new MutationObserver(update);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('jape-active-tab', update);
      observer.disconnect();
    };
  }, [active, width]);
  return anchor;
}

/** The active tab's page id, and whether a workspace is covering the page. */
export function readActivePage(): { wcId: number | null; covered: boolean } {
  const tab = window.japeBrowser?.activeTab();
  return { wcId: tab?.wcId ?? null, covered: document.body.classList.contains('in-workspace') };
}

export function useActivePage() {
  const [page, setPage] = useState(readActivePage);
  useEffect(() => {
    const update = () =>
      setPage((prev) => {
        const next = readActivePage();
        return prev.wcId === next.wcId && prev.covered === next.covered ? prev : next;
      });
    window.addEventListener('jape-active-tab', update);
    const observer = new MutationObserver(update);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => {
      window.removeEventListener('jape-active-tab', update);
      observer.disconnect();
    };
  }, []);
  return page;
}
