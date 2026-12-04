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
import { Select, Textarea } from '@/components/ui/Input';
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

  return (
    <Modal isOpen onClose={onClose} title="Request a return" size="lg">
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (problem) return setError(problem);
          setError(null);
          submit.mutate();
        }}
      >
        <fieldset>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-subtle">Which items?</legend>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {order.items.map((item, index) => {
              const max = allowed.get(index) ?? 0;
              const value = quantities[index] ?? 0;
              return (
                <li key={`${item.sku}-${index}`} className={cn('flex items-center gap-3 p-3', max === 0 && 'opacity-50')}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[rgb(var(--color-primary))]"
                    checked={value > 0}
                    disabled={max === 0}
                    onChange={(event) => setQuantities((current) => ({ ...current, [index]: event.target.checked ? 1 : 0 }))}
                    aria-label={`Return ${item.name}`}
                  />
                  {item.image ? (
                    <img src={item.image} alt="" className="h-14 w-11 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <span className="h-14 w-11 shrink-0 rounded-lg bg-surface" />
                  )}
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-medium">{item.name}</span>
                    <span className="text-xs text-ink-muted">
                      {item.color} · Size {item.size} · {formatPrice(item.price)} each
                      {max === 0 && ' · already being returned'}
                    </span>
                  </span>
                  {value > 0 && max > 1 && (
                    <select
                      value={value}
                      onChange={(event) => setQuantities((current) => ({ ...current, [index]: Number(event.target.value) }))}
                      className="h-9 rounded-lg border border-line bg-canvas px-2 text-sm"
                      aria-label={`How many of ${item.name}`}
                    >
                      {Array.from({ length: max }, (_, n) => n + 1).map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>

        <Select label="Reason" required value={reason} onChange={(event) => setReason(event.target.value)}>
          <option value="">Choose a reason…</option>
          {Object.entries(reasons).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </Select>

        <Textarea
          label="Anything we should know? (optional)"
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="E.g. the seam on the left sleeve is torn."
        />

        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
            Photos (optional, up to {maxPhotos})
          </p>
          <div className="flex flex-wrap gap-2">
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
                className="grid h-20 w-20 place-items-center rounded-xl border border-dashed border-line text-ink-muted transition-colors hover:border-ink-muted"
                aria-label="Add a photo"
              >
                {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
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
          <p className="mt-1.5 text-xs text-ink-subtle">Photos help us approve damaged or wrong items faster.</p>
        </div>

        {chosen.length > 0 && (
          <p className="rounded-xl bg-surface px-3 py-2.5 text-sm">
            Items value: <span className="font-semibold">{formatPrice(refundEstimate)}</span>
            <span className="block text-xs text-ink-muted">
              Once we receive and check your items, we refund you and you will see it here.
            </span>
          </p>
        )}

        {error && (
          <p role="alert" className="rounded-xl bg-danger/5 px-3 py-2.5 text-sm text-danger">{error}</p>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" isLoading={submit.isPending} disabled={uploading}>
            Send return request
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default OrderReturns;
