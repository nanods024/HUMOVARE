import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, ImagePlus, Loader2, RotateCcw, X, XCircle } from 'lucide-react';

import { returnsApi, getErrorMessage } from '@/api';
import { queryKeys } from '@/lib/queryKeys';
import { toast } from '@/store/toastStore';
import { formatDate, formatDateTime, formatPrice } from '@/utils/format';
import { cn } from '@/utils/cn';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Input';
import type { Order, ReturnPhotoUpload, ReturnRequest, ReturnStatus } from '@/types';

/** The steps a return moves through, as the customer reads them. */
const STEPS: { status: ReturnStatus; label: string; hint: string }[] = [
  { status: 'REQUESTED', label: 'Requested', hint: 'We are reviewing your request.' },
  { status: 'APPROVED', label: 'Approved', hint: 'We will arrange a pickup, or tell you where to send it.' },
  { status: 'PICKED_UP', label: 'Picked up', hint: 'Your parcel is on its way back to us.' },
  { status: 'RECEIVED', label: 'Received', hint: 'We have checked your items in.' },
  { status: 'REFUNDED', label: 'Refunded', hint: 'Your money has been sent back.' },
];

const STATUS_LABEL: Record<ReturnStatus, string> = {
  REQUESTED: 'Requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PICKED_UP: 'Picked up',
  RECEIVED: 'Received',
  REFUNDED: 'Refunded',
  CANCELLED: 'Withdrawn',
};

const STATUS_TONE: Record<ReturnStatus, string> = {
  REQUESTED: 'bg-warning/10 text-warning',
  APPROVED: 'bg-primary/10 text-primary',
  PICKED_UP: 'bg-primary/10 text-primary',
  RECEIVED: 'bg-primary/10 text-primary',
  REFUNDED: 'bg-success/10 text-success',
  REJECTED: 'bg-danger/10 text-danger',
  CANCELLED: 'bg-surface text-ink-muted',
};

const REFUND_METHOD_LABEL: Record<string, string> = {
  UPI: 'UPI',
  BANK_TRANSFER: 'bank transfer',
  PHONEPE: 'PhonePe',
  CASH: 'cash',
  OTHER: 'other',
};

/**
 * Returns for one order: each existing request with its tracking timeline,
 * and — while the return window is open — the form to start a new one.
 */
export function OrderReturns({ order }: { order: Order }) {
  const [isFormOpen, setFormOpen] = useState(false);
  const isDelivered = order.orderStatus === 'DELIVERED';

  const { data } = useQuery({
    queryKey: queryKeys.orders.returns(order._id),
    queryFn: () => returnsApi.forOrder(order._id),
    enabled: isDelivered,
  });

  if (!isDelivered || !data) return null;
  const { eligibility, returns, reasons } = data;

  return (
    <section aria-labelledby="returns-heading" className="acct-card overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4 sm:px-6">
        <h3 id="returns-heading" className="flex items-center gap-3 text-sm font-bold uppercase tracking-wider">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </span>
          Returns
        </h3>
        {eligibility.eligible && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setFormOpen(true)}>
            Request a return
          </Button>
        )}
      </div>

      <div className="space-y-4 p-5 sm:px-6">
        {eligibility.eligible && eligibility.closesAt && (
          <p className="text-sm text-ink-muted">
            You can return items until <span className="font-medium text-ink">{formatDate(eligibility.closesAt)}</span>{' '}
            ({eligibility.windowDays} days from delivery).
          </p>
        )}
        {!eligibility.eligible && eligibility.reason && returns.length === 0 && (
          <p className="text-sm text-ink-muted">{eligibility.reason}</p>
        )}

        {returns.map((request) => (
          <ReturnCard key={request._id} request={request} reasons={reasons} orderId={order._id} />
        ))}
      </div>

      {isFormOpen && (
        <ReturnForm
          order={order}
          returnable={eligibility.lines}
          reasons={reasons}
          maxPhotos={data.maxPhotos}
          onClose={() => setFormOpen(false)}
        />
      )}
    </section>
  );
}

// ── One return, with its tracking ────────────────────────────────────────────

function ReturnCard({ request, reasons, orderId }: { request: ReturnRequest; reasons: Record<string, string>; orderId: string }) {
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: () => returnsApi.cancel(request._id),
    onSuccess: () => {
      toast.success('Return withdrawn');
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.returns(orderId) });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Could not withdraw this return')),
  });

  const ended = request.status === 'REJECTED' || request.status === 'CANCELLED';
  const reached = new Map(request.statusHistory.map((event) => [event.status, event]));
  const currentIndex = STEPS.findIndex((step) => step.status === request.status);
  const lastNote = [...request.statusHistory].reverse().find((event) => event.note)?.note;
  const pickup = request.pickup;

  return (
    <article className="rounded-2xl border border-line">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <p className="text-sm font-semibold">Return {request.returnNumber}</p>
        <span className={cn('rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider', STATUS_TONE[request.status])}>
          {STATUS_LABEL[request.status]}
        </span>
        <span className="ml-auto text-xs text-ink-muted">Requested {formatDate(request.createdAt)}</span>
      </header>

      <div className="space-y-4 p-4">
        <ul className="space-y-2">
          {request.items.map((item) => (
            <li key={`${item.orderItemIndex}`} className="flex items-center gap-3 text-sm">
              {item.image ? (
                <img src={item.image} alt="" className="h-12 w-10 shrink-0 rounded-lg object-cover" loading="lazy" />
              ) : (
                <span className="h-12 w-10 shrink-0 rounded-lg bg-surface" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{item.name}</span>
                <span className="text-xs text-ink-muted">
                  {item.color} · Size {item.size} · Qty {item.quantity}
                </span>
              </span>
              <span className="text-sm font-medium">{formatPrice(item.amount)}</span>
            </li>
          ))}
        </ul>

        <p className="text-xs text-ink-muted">
          Reason: <span className="text-ink">{reasons[request.reason] ?? request.reason}</span>
          {request.note && <> · “{request.note}”</>}
        </p>

        {ended ? (
          <p className={cn('flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm', request.status === 'REJECTED' ? 'bg-danger/5 text-danger' : 'bg-surface text-ink-muted')}>
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {request.status === 'REJECTED' ? 'We could not accept this return.' : 'You withdrew this return.'}
              {request.status === 'REJECTED' && lastNote && <span className="block text-ink">{lastNote}</span>}
            </span>
          </p>
        ) : (
          <ol className="grid grid-cols-5 gap-1" aria-label="Return progress">
            {STEPS.map((step, index) => {
              const done = index <= currentIndex;
              const at = reached.get(step.status)?.at;
              return (
                <li key={step.status} className="flex flex-col items-center text-center">
                  <span
                    className={cn(
                      'grid h-7 w-7 place-items-center rounded-full border-2 text-[0.625rem] font-bold',
                      done ? 'border-primary bg-primary text-white' : 'border-line text-ink-subtle',
                    )}
                    aria-hidden="true"
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  <span className={cn('mt-1.5 text-[0.6875rem] font-semibold', done ? 'text-ink' : 'text-ink-subtle')}>
                    {step.label}
                  </span>
                  {at && <span className="text-[0.625rem] text-ink-subtle">{formatDate(at)}</span>}
                </li>
              );
            })}
          </ol>
        )}

        {!ended && currentIndex >= 0 && (
          <p className="text-sm text-ink-muted">{STEPS[currentIndex].hint}</p>
        )}
        {!ended && lastNote && request.status !== 'REQUESTED' && (
          <p className="rounded-xl bg-surface px-3 py-2.5 text-sm">
            <span className="block text-xs font-semibold uppercase tracking-wider text-ink-subtle">Note from HUMOVARE</span>
            {lastNote}
          </p>
        )}

        {(pickup?.carrier || pickup?.trackingNumber) && (
          <p className="text-sm">
            Pickup by <span className="font-medium">{pickup.carrier || 'courier'}</span>
            {pickup.trackingNumber && <> · Tracking {pickup.trackingNumber}</>}
            {pickup.trackingUrl && (
              <a href={pickup.trackingUrl} target="_blank" rel="noreferrer noopener" className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
                Track <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </p>
        )}

        {request.status === 'REFUNDED' && request.refund && (
          <p className="rounded-xl bg-success/5 px-3 py-2.5 text-sm text-success">
            {formatPrice(request.refund.amount)} refunded
            {request.refund.method && ` by ${REFUND_METHOD_LABEL[request.refund.method] ?? request.refund.method}`}
            {request.refund.refundedAt && ` on ${formatDateTime(request.refund.refundedAt)}`}
            {request.refund.reference && <span className="block text-xs text-ink-muted">Reference: {request.refund.reference}</span>}
          </p>
        )}

        {request.status === 'REQUESTED' && (
          <Button size="sm" variant="ghost" onClick={() => withdraw.mutate()} isLoading={withdraw.isPending}>
            Withdraw request
          </Button>
        )}
      </div>
    </article>
  );
}

// ── The request form ─────────────────────────────────────────────────────────

function ReturnForm({
  order,
  returnable,
  reasons,
  maxPhotos,
  onClose,
}: {
  order: Order;
  returnable: { index: number; returnable: number }[];
  reasons: Record<string, string>;
  maxPhotos: number;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  // Quantity chosen per order line; 0 means not returning it.
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<ReturnPhotoUpload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allowed = useMemo(() => new Map(returnable.map((line) => [line.index, line.returnable])), [returnable]);
  const chosen = Object.entries(quantities)
    .map(([index, quantity]) => ({ index: Number(index), quantity }))
    .filter((line) => line.quantity > 0);
  const refundEstimate = chosen.reduce((sum, line) => sum + order.items[line.index].price * line.quantity, 0);

  const submit = useMutation({
    mutationFn: () =>
      returnsApi.create(order._id, {
        items: chosen,
        reason,
        note: note.trim() || undefined,
        photos: photos.map(({ publicId, version, signature, format }) => ({ publicId, version, signature, format })),
      }),
    onSuccess: () => {
      toast.success('Return requested. We will review it shortly.');
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.returns(order._id) });
      onClose();
    },
    onError: (failure) => setError(getErrorMessage(failure, 'Could not request this return')),
  });

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    const room = maxPhotos - photos.length;
    const picked = Array.from(files).slice(0, room);
    if (files.length > room) toast.info(`You can add up to ${maxPhotos} photos.`);

    setUploading(true);
    try {
      const signature = await returnsApi.photoSignature();
      const uploaded: ReturnPhotoUpload[] = [];
      for (const file of picked) {
        if (file.size > signature.maxBytes) {
          toast.error(`${file.name} is larger than ${Math.round(signature.maxBytes / 1024 / 1024)}MB`);
          continue;
        }
        const body = new FormData();
        body.append('file', file);
        body.append('api_key', signature.apiKey);
        body.append('timestamp', String(signature.timestamp));
        body.append('signature', signature.signature);
        body.append('folder', signature.folder);
        body.append('transformation', signature.transformation);
        const response = await fetch(`https://api.cloudinary.com/v1_1/${signature.cloudName}/image/upload`, {
          method: 'POST',
          body,
        });
        if (!response.ok) throw new Error('upload');
        const result = await response.json();
        uploaded.push({
          publicId: result.public_id,
          version: result.version,
          signature: result.signature,
          format: result.format,
          previewUrl: result.secure_url,
        });
      }
      setPhotos((current) => [...current, ...uploaded].slice(0, maxPhotos));
    } catch {
      setError('A photo could not be uploaded. Please try again, or send the request without it.');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const problem = chosen.length === 0 ? 'Choose at least one item.' : !reason ? 'Choose a reason.' : null;

  const toggleItem = (index: number) =>
    setQuantities((current) => ({ ...current, [index]: (current[index] ?? 0) > 0 ? 0 : 1 }));
  const changeQuantity = (index: number, delta: number, max: number) =>
    setQuantities((current) => ({ ...current, [index]: Math.min(max, Math.max(1, (current[index] ?? 1) + delta)) }));
  const units = chosen.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <Modal isOpen onClose={onClose} title="Request a return" size="lg">
      <form
        className="flex min-h-full flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (problem) return setError(problem);
          setError(null);
          submit.mutate();
        }}
      >
        <div className="flex-1 space-y-7 px-5 py-6 sm:px-7">
          {/* 1 · Items */}
          <FormStep number={1} title="Choose the items" hint="Tap an item to select it.">
            <ul className="space-y-2.5">
              {order.items.map((item, index) => {
                const max = allowed.get(index) ?? 0;
                const value = quantities[index] ?? 0;
                const selected = value > 0;
                return (
                  <li key={`${item.sku}-${index}`}>
                    <div
                      role="checkbox"
                      aria-checked={selected}
                      aria-disabled={max === 0}
                      tabIndex={max === 0 ? -1 : 0}
                      onClick={() => max > 0 && toggleItem(index)}
                      onKeyDown={(event) => {
                        if (max > 0 && (event.key === ' ' || event.key === 'Enter')) {
                          event.preventDefault();
                          toggleItem(index);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer items-center gap-3.5 rounded-2xl border-2 p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                        selected ? 'border-primary bg-primary/[0.04]' : 'border-line hover:border-ink-subtle',
                        max === 0 && 'cursor-not-allowed opacity-50 hover:border-line',
                      )}
                    >
                      <span
                        className={cn(
                          'grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition-colors',
                          selected ? 'border-primary bg-primary text-white' : 'border-line',
                        )}
                        aria-hidden="true"
                      >
                        {selected && <Check className="h-3 w-3" strokeWidth={3} />}
                      </span>
                      {item.image ? (
                        <img src={item.image} alt="" className="h-16 w-12 shrink-0 rounded-lg object-cover" />
                      ) : (
                        <span className="h-16 w-12 shrink-0 rounded-lg bg-surface" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-semibold">{item.name}</span>
                        <span className="mt-0.5 block text-xs text-ink-muted">
                          {item.color} · Size {item.size}
                        </span>
                        <span className="mt-1 block text-sm font-medium">
                          {formatPrice(item.price)}
                          {max === 0 && <span className="ml-2 text-xs font-normal text-ink-muted">Already being returned</span>}
                        </span>
                      </span>
                      {selected && max > 1 && (
                        <span
                          className="flex items-center rounded-full border border-line"
                          onClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => event.stopPropagation()}
                          role="group"
                          aria-label={`How many of ${item.name}`}
                        >
                          <button type="button" className="grid h-8 w-8 place-items-center text-lg leading-none disabled:opacity-30" disabled={value <= 1} onClick={() => changeQuantity(index, -1, max)} aria-label="One fewer">−</button>
                          <span className="w-6 text-center text-sm font-semibold tabular-nums">{value}</span>
                          <button type="button" className="grid h-8 w-8 place-items-center text-lg leading-none disabled:opacity-30" disabled={value >= max} onClick={() => changeQuantity(index, 1, max)} aria-label="One more">+</button>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </FormStep>

          {/* 2 · Reason */}
          <FormStep number={2} title="Why are you returning it?">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Reason">
              {Object.entries(reasons).map(([code, label]) => {
                const active = reason === code;
                return (
                  <button
                    key={code}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setReason(code)}
                    className={cn(
                      'rounded-full border px-4 py-2 text-sm transition-colors',
                      active ? 'border-ink bg-ink text-canvas' : 'border-line hover:border-ink-subtle',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </FormStep>

          {/* 3 · Details */}
          <FormStep number={3} title="Tell us more" hint="Optional, but it helps us decide faster.">
            <Textarea
              aria-label="Details"
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="E.g. the seam on the left sleeve is torn."
            />
            <div className="mt-3 flex flex-wrap gap-2.5">
              {photos.map((photo, index) => (
                <span key={photo.publicId} className="relative h-20 w-20 overflow-hidden rounded-xl border border-line">
                  <img src={photo.previewUrl} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotos((current) => current.filter((_, i) => i !== index))}
                    className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white"
                    aria-label={`Remove photo ${index + 1}`}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
              {photos.length < maxPhotos && (
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  disabled={uploading}
                  className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line text-ink-muted transition-colors hover:border-ink-subtle hover:text-ink"
                  aria-label="Add a photo"
                >
                  {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
                  <span className="text-[0.625rem] font-medium uppercase tracking-wider">{uploading ? 'Uploading' : 'Add photo'}</span>
                </button>
              )}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              hidden
              onChange={(event) => void addPhotos(event.target.files)}
            />
            <p className="mt-2 text-xs text-ink-subtle">Up to {maxPhotos} photos. They help with damaged or wrong items.</p>
          </FormStep>

          {error && (
            <p role="alert" className="rounded-xl bg-danger/5 px-4 py-3 text-sm text-danger">{error}</p>
          )}
        </div>

        {/* Pinned footer: what is being returned, and the action. */}
        <div className="sticky bottom-0 flex flex-wrap items-center gap-x-3 gap-y-3 border-t border-line bg-canvas px-5 py-4 sm:px-7">
          <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
            {units > 0 ? (
              <>
                <p className="text-sm font-semibold">
                  {units} {units === 1 ? 'item' : 'items'} · {formatPrice(refundEstimate)}
                </p>
                <p className="text-xs text-ink-muted">Refunded once we receive and check them.</p>
              </>
            ) : (
              <p className="text-sm text-ink-muted">No items selected yet</p>
            )}
          </div>
          <Button type="button" variant="ghost" className="flex-1 sm:flex-none" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" className="flex-[2] sm:flex-none" isLoading={submit.isPending} disabled={uploading}>
            Send request
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** A numbered section of the return form. */
function FormStep({ number, title, hint, children }: { number: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-3">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-[0.6875rem] font-bold text-canvas">{number}</span>
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {hint && <p className="text-xs text-ink-muted">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export default OrderReturns;
