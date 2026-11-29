import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Smartphone, X } from 'lucide-react';
import { browser } from '../../bridge';
import { copyText, Spinner } from '../../components';
import { useToolEvents } from '../tools';
import './qr.css';

// Send to phone: a QR code of the current page. Point your phone's camera at it to open the page
// there — nothing is uploaded; the code is drawn right here.

export function QrTool() {
  const [page, setPage] = useState<{ url: string; title: string; isPrivate: boolean } | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);

  useToolEvents(
    'qr',
    useCallback(() => {
      const tab = browser().activeTab();
      if (!tab) return browser().toast('Open a web page first');
      setPage((p) => (p?.url === tab.url ? null : { url: tab.url, title: tab.title, isPrivate: !!tab.private })); // opening again closes it
    }, []),
  );

  useEffect(() => {
    if (!page) return;
    setImage(null);
    setError(null);
    QRCode.toDataURL(page.url, { margin: 1, width: 440, errorCorrectionLevel: 'M', color: { dark: '#111216', light: '#ffffff' } })
      .then(setImage)
      .catch(() => setError('This address is too long for a QR code.'));
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !card.current?.contains(e.target as Node)) setPage(null);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('mousedown', close);
    // The event fires on every toolbar refresh (loading, title…): close only when the tab or page changes.
    const onTab = () => {
      if (browser().activeTab()?.url !== page.url) setPage(null);
    };
    window.addEventListener('jape-active-tab', onTab);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('mousedown', close);
      window.removeEventListener('jape-active-tab', onTab);
    };
  }, [page]);

  if (!page) return null;
  let host = page.url;
  try {
    host = new URL(page.url).hostname.replace(/^www\./, '');
  } catch {
    // keep the full address
  }

  return (
    <div ref={card} className="qr-card" role="dialog" aria-label="Send to phone">
      <header>
        <Smartphone size={15} />
        <strong>Send to phone</strong>
        <button className="wk-btn ghost icon" onClick={() => setPage(null)} aria-label="Close">
          <X size={14} />
        </button>
      </header>
      <div className="qr-image">{image ? <img src={image} alt={`QR code for ${page.url}`} /> : error ? <p className="wk-error">{error}</p> : <Spinner />}</div>
      <p className="qr-title" title={page.title}>{page.title || host}</p>
      <p className="qr-url wk-muted" title={page.url}>{page.url}</p>
      <p className="wk-small wk-muted">Scan with your phone's camera to open this page there.{page.isPrivate ? ' Your phone won\'t open it privately.' : ''}</p>
      <button className="wk-btn" onClick={() => copyText(page.url, 'Link copied')}>
        <Copy size={13} /> Copy link
      </button>
    </div>
  );
}
