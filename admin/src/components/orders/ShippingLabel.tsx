import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';

import { formatPrice, formatDate } from '@/utils/format';
import type { AdminOrder, StoreSettings } from '@/types';

/**
 * A 4 × 6 inch shipping label, the size thermal label printers and courier
 * pouches expect. Rendered into <body> only while printing; everything else on
 * the page is hidden by the print stylesheet below, so the label prints alone.
 *
 * Styles are plain CSS rather than theme classes so dark mode, theme colours
 * and screen layout can never leak onto paper.
 */
const LABEL_CSS = `
@page { size: 4in 6in; margin: 0; }
@media screen { .ship-label-root { display: none; } }
@media print {
  html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
  body > *:not(.ship-label-root) { display: none !important; }
  .ship-label-root { display: block; }
}
.ship-label {
  box-sizing: border-box; width: 4in; height: 6in; padding: 0.14in;
  display: flex; flex-direction: column; gap: 0.08in;
  font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
  overflow: hidden; page-break-after: avoid;
}
.ship-label * { box-sizing: border-box; }
.sl-box { border: 2px solid #000; }
.sl-head { display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; border-bottom: 2px solid #000; }
.sl-brand { font-size: 16px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
.sl-small { font-size: 9px; text-transform: uppercase; letter-spacing: 0.08em; font-weight: 700; }
.sl-to { padding: 8px 10px; }
.sl-name { font-size: 17px; font-weight: 800; margin: 2px 0 3px; text-transform: uppercase; line-height: 1.15; }
.sl-addr { font-size: 13px; line-height: 1.35; word-break: break-word; }
.sl-pin { font-size: 26px; font-weight: 900; letter-spacing: 0.06em; margin-top: 4px; }
.sl-phone { font-size: 14px; font-weight: 700; margin-top: 3px; }
.sl-pay { text-align: center; padding: 7px 6px; }
.sl-pay.cod { background: #000; color: #fff; }
.sl-pay-title { font-size: 18px; font-weight: 900; letter-spacing: 0.04em; }
.sl-pay-sub { font-size: 11px; font-weight: 700; margin-top: 1px; }
.sl-meta { display: grid; grid-template-columns: 1fr 1fr; font-size: 11px; }
.sl-meta > div { padding: 5px 8px; }
.sl-meta > div + div { border-left: 2px solid #000; }
.sl-meta b { display: block; font-size: 12px; margin-top: 1px; word-break: break-all; }
.sl-barcode { padding: 6px 8px 4px; text-align: center; }
.sl-barcode svg { width: 100%; height: auto; max-height: 0.85in; }
.sl-items { padding: 5px 8px; font-size: 10px; line-height: 1.35; flex: 1; min-height: 0; overflow: hidden; }
.sl-items ul { margin: 2px 0 0; padding: 0; list-style: none; }
.sl-from { padding: 5px 8px; font-size: 10px; line-height: 1.35; }
`;

/** Collapses empty parts so a missing line 2 or landmark leaves no gap. */
const join = (parts: (string | undefined | null)[], sep = ', ') => parts.filter((part) => part && String(part).trim()).join(sep);

export function ShippingLabel({
  order,
  store,
  onDone,
}: {
  order: AdminOrder;
  /** Store settings for the return address; null when the admin cannot read them. */
  store: StoreSettings | null;
  onDone: () => void;
}) {
  const barcodeRef = useRef<SVGSVGElement>(null);
  const address = order.shippingAddress;
  const isPaid = order.paymentStatus === 'PAID';
  // Only an unpaid COD order asks the courier for cash; a COD order already
  // marked paid must never be collected twice.
  const collectCash = order.paymentMethod === 'COD' && !isPaid;
  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);

  // Draw the barcode before the print dialog snapshots the page.
  useLayoutEffect(() => {
    const svg = barcodeRef.current;
    if (!svg) return;
    try {
      JsBarcode(svg, order.orderNumber, {
        format: 'CODE128',
        width: 2,
        height: 60,
        margin: 0,
        displayValue: true,
        fontSize: 14,
        textMargin: 2,
      });
    } catch {
      // An order number CODE128 cannot encode must not take the page down;
      // the label still carries it in text above.
      svg.replaceChildren();
      return;
    }
    // A viewBox lets the barcode scale to the label width without distorting.
    const width = svg.getAttribute('width');
    const height = svg.getAttribute('height');
    if (width && height) {
      svg.setAttribute('viewBox', `0 0 ${parseFloat(width)} ${parseFloat(height)}`);
      svg.removeAttribute('width');
      svg.removeAttribute('height');
    }
  }, [order.orderNumber]);

  useEffect(() => {
    const finish = () => onDone();
    window.addEventListener('afterprint', finish);
    // One frame so the portal is painted before the dialog opens.
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', finish);
    };
  }, [onDone]);

  const storeName = store?.storeName || 'HUMOVARE';
  const from = store
    ? join([
        join([store.address?.line1, store.address?.line2]),
        join([store.address?.city, store.address?.state]),
        store.address?.postalCode,
      ])
    : '';

  return createPortal(
    <div className="ship-label-root">
      <style>{LABEL_CSS}</style>
      <div className="ship-label">
        <div className="sl-box">
          <div className="sl-head">
            <span className="sl-brand">{storeName}</span>
            <span className="sl-small">{order.shipment?.carrier || 'Standard delivery'}</span>
          </div>

          <div className="sl-to">
            <div className="sl-small">Deliver to</div>
            <div className="sl-name">{address.name}</div>
            <div className="sl-addr">
              {join([address.addressLine1, address.addressLine2])}
              {address.landmark && (
                <>
                  <br />
                  Landmark: {address.landmark}
                </>
              )}
              <br />
              {join([address.city, address.state])}
            </div>
            <div className="sl-pin">PIN {address.postalCode}</div>
            {address.phone && <div className="sl-phone">Ph: {address.phone}</div>}
          </div>
        </div>

        <div className={`sl-box sl-pay${collectCash ? ' cod' : ''}`}>
          {collectCash ? (
            <>
              <div className="sl-pay-title">COD · COLLECT {formatPrice(order.total)}</div>
              <div className="sl-pay-sub">Cash on delivery — collect the exact amount</div>
            </>
          ) : isPaid ? (
            <>
              <div className="sl-pay-title">{order.paymentMethod === 'COD' ? 'PAID' : 'PREPAID'}</div>
              <div className="sl-pay-sub">Do not collect any cash</div>
            </>
          ) : (
            <>
              <div className="sl-pay-title">PAYMENT PENDING</div>
              <div className="sl-pay-sub">Online payment not confirmed — do not collect cash</div>
            </>
          )}
        </div>

        <div className="sl-box">
          <div className="sl-meta" style={{ borderBottom: '2px solid #000' }}>
            <div>
              Order no.
              <b>{order.orderNumber}</b>
            </div>
            <div>
              Order date
              <b>{formatDate(order.createdAt)}</b>
            </div>
          </div>
          {order.shipment?.trackingNumber && (
            <div className="sl-meta" style={{ borderBottom: '2px solid #000' }}>
              <div>
                Courier
                <b>{order.shipment.carrier || '—'}</b>
              </div>
              <div>
                AWB / Tracking
                <b>{order.shipment.trackingNumber}</b>
              </div>
            </div>
          )}
          <div className="sl-barcode">
            <svg ref={barcodeRef} role="img" aria-label={`Barcode ${order.orderNumber}`} />
          </div>
        </div>

        <div className="sl-box sl-items">
          <div className="sl-small">
            Contents · {itemCount} item{itemCount === 1 ? '' : 's'}
          </div>
          <ul>
            {order.items.map((item) => (
              <li key={`${item.sku}-${item.size}-${item.color}`}>
                {item.quantity} × {item.name} — {join([item.size, item.color], ' / ')}
              </li>
            ))}
          </ul>
        </div>

        <div className="sl-box sl-from">
          <div className="sl-small">If undelivered, return to</div>
          <strong>{storeName}</strong>
          {from && (
            <>
              <br />
              {from}
            </>
          )}
          {store?.phone && (
            <>
              <br />
              Ph: {store.phone}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default ShippingLabel;
