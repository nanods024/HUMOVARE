import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  ArrowLeft, Check, ExternalLink, IndianRupee, PackageCheck, RotateCcw, Search, ThumbsDown, ThumbsUp, Truck,
} from 'lucide-react';

import { returnsApi } from '@/api/endpoints';
import { getErrorMessage } from '@/api/client';
import { queryKeys } from '@/lib/queryKeys';
import { useTableQuery, useDebouncedSearch } from '@/hooks/useTableQuery';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS as P } from '@/permissions';
import { toast } from '@/store/toastStore';
import { formatPrice, formatDate, formatDateTime } from '@/utils/format';
import { cn } from '@/utils/cn';
import { PAGE_SIZE } from '@/lib/pagination';
import { RETURN_STATUS_VIEW, ReturnStatusBadge } from '@/components/common/ReturnStatusBadge';
import type { AdminReturn, RefundMethod, ReturnStatus, ReturnStatusInput } from '@/types';
import {
  PageHeader, Panel, Input, Select, Textarea, Checkbox, Button, Modal,
  TableSkeleton, Skeleton, EmptyState, ErrorState, Pagination,
} from '@/components/ui';

const FILTERS: ReturnStatus[] = ['REQUESTED', 'APPROVED', 'PICKED_UP', 'RECEIVED', 'REFUNDED', 'REJECTED', 'CANCELLED'];

const REFUND_METHODS: { value: RefundMethod; label: string }[] = [
  { value: 'UPI', label: 'UPI' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer' },
  { value: 'PHONEPE', label: 'PhonePe refund' },
  { value: 'CASH', label: 'Cash' },
  { value: 'OTHER', label: 'Other' },
];

// ── List ─────────────────────────────────────────────────────────────────────

const ROW_COLUMNS = 'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_7rem]';

export function ReturnsPage() {
  const { params, page, setParam, setPage } = useTableQuery();
  const [searchInput, setSearchInput] = useDebouncedSearch(params.search, setParam);
  const query = { page, limit: PAGE_SIZE, search: params.search, status: params.status };

  const { data, isLoading, isError, refetch, isPlaceholderData } = useQuery({
    queryKey: queryKeys.returns.list(query),
    queryFn: () => returnsApi.list(query),
    placeholderData: keepPreviousData,
  });

  if (isError) return <ErrorState title="Could not load returns" onRetry={() => refetch()} />;

  const returns = data?.returns ?? [];
  const counts = data?.counts ?? {};
  const pagination = data?.pagination;
  const activeStatus = params.status ?? '';

  return (
    <>
      <PageHeader
        title="Returns"
        description="Customer return requests. Approve, track the pickup, check items in and record the refund."
        breadcrumbs={[{ label: 'Operations' }, { label: 'Returns' }]}
      />

      <Panel>
        <div className="space-y-3 border-b border-line px-3 py-3 sm:px-5 sm:py-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
            <Input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search return no. or order no."
              aria-label="Search returns"
              className="h-11 rounded-xl pl-9 sm:h-10"
            />
          </div>
          <div
            role="radiogroup"
            aria-label="Filter by status"
            className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] sm:-mx-5 sm:flex-wrap sm:overflow-visible sm:px-5 [&::-webkit-scrollbar]:hidden"
          >
            {(['', ...FILTERS] as const).map((status) => {
              const active = activeStatus === status;
              const count = status ? counts[status] ?? 0 : undefined;
              return (
                <button
                  key={status || 'all'}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setParam('status', status || undefined)}
                  className={cn(
                    'shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors',
                    active ? 'border-primary bg-primary text-white' : 'border-line bg-panel text-ink-muted hover:border-ink/30 hover:text-ink',
                  )}
                >
                  {status ? RETURN_STATUS_VIEW[status].label : 'All'}
                  {count ? <span className="ml-1.5 tabular opacity-80">{count}</span> : null}
                </button>
              );
            })}
          </div>
        </div>

        {isLoading ? (
          <TableSkeleton rows={6} cols={4} />
        ) : returns.length === 0 ? (
          <EmptyState icon={RotateCcw} title="No returns match those filters" />
        ) : (
          <div className={cn(isPlaceholderData && 'opacity-60 transition-opacity')}>
            <div className={cn('hidden gap-4 border-b border-line bg-canvas/50 px-5 py-2.5 text-xs font-medium text-ink-muted lg:grid', ROW_COLUMNS)}>
              <span>Return</span>
              <span>Customer</span>
              <span>Status</span>
              <span className="text-right">Value</span>
            </div>
            <ul className="divide-y divide-line">
              {returns.map((request) => {
                const units = request.items.reduce((sum, item) => sum + item.quantity, 0);
                return (
                  <li
                    key={request._id}
                    className={cn(
                      'group relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-4 transition-colors hover:bg-canvas/60 sm:px-5 lg:items-center lg:gap-4 lg:py-3.5',
                      ROW_COLUMNS,
                    )}
                  >
                    <div className="min-w-0">
                      <Link
                        to={`/returns/${request._id}`}
                        className="block truncate text-sm font-semibold text-ink after:absolute after:inset-0 group-hover:text-primary"
                      >
                        {request.returnNumber}
                      </Link>
                      <p className="mt-0.5 text-xs text-ink-subtle">
                        Order {request.orderNumber} · {formatDate(request.createdAt)} · {units} {units === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                    <p className="tabular text-right text-sm font-semibold text-ink lg:order-4">{formatPrice(request.itemsTotal)}</p>
                    <div className="col-span-2 min-w-0 lg:order-2 lg:col-span-1">
                      <p className="truncate text-sm text-ink">{request.user?.name ?? 'Account deleted'}</p>
                      <p className="truncate text-xs text-ink-subtle">{data?.reasons[request.reason] ?? request.reason}</p>
                    </div>
                    <div className="col-span-2 lg:order-3 lg:col-span-1">
                      <ReturnStatusBadge status={request.status} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {pagination && (
          <Pagination
            pageSize={PAGE_SIZE}
            page={pagination.currentPage}
            totalPages={pagination.totalPages}
            total={pagination.totalItems}
            onChange={setPage}
          />
        )}
      </Panel>
    </>
  );
}

// ── Detail ───────────────────────────────────────────────────────────────────

/** Which modal is open: each step asks for something different. */
type Step = 'APPROVED' | 'REJECTED' | 'PICKED_UP' | 'RECEIVED' | 'REFUNDED' | null;

export function ReturnDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const { can } = usePermission();
  const canUpdate = can(P.ORDERS_UPDATE);
  const [step, setStep] = useState<Step>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: queryKeys.returns.detail(id),
    queryFn: () => returnsApi.get(id),
    enabled: Boolean(id),
  });

  const move = useMutation({
    mutationFn: (payload: ReturnStatusInput) => returnsApi.updateStatus(id, payload),
    onSuccess: (_, payload) => {
      toast.success(`Return marked ${RETURN_STATUS_VIEW[payload.status].label.toLowerCase()}`);
      setStep(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.returns.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.all });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Could not update this return')),
  });

  if (isError) return <ErrorState title="Could not load this return" onRetry={() => refetch()} />;
  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const request = data.return;
  const order = data.order;
  const status = request.status;
  const reasonLabel = data.reasons[request.reason] ?? request.reason;

  return (
    <>
      <PageHeader
        title={`Return ${request.returnNumber}`}
        description={`Requested ${formatDateTime(request.createdAt)} by ${request.user?.name ?? 'a deleted account'}`}
        breadcrumbs={[{ label: 'Operations' }, { label: 'Returns', to: '/returns' }, { label: request.returnNumber }]}
        actions={
          <Link to="/returns" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All returns
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Panel title="Items" actions={<ReturnStatusBadge status={status} />}>
            <ul className="divide-y divide-line">
              {request.items.map((item) => (
                <li key={item.orderItemIndex} className="flex items-center gap-3 px-5 py-3">
                  {item.image ? (
                    <img src={item.image} alt="" className="h-14 w-11 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <span className="h-14 w-11 shrink-0 rounded-lg bg-canvas" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{item.name}</p>
                    <p className="text-xs text-ink-subtle">
                      {item.sku} · {item.color} · Size {item.size} · {item.quantity} × {formatPrice(item.price)}
                    </p>
                  </div>
                  <p className="tabular text-sm font-semibold">{formatPrice(item.amount)}</p>
                </li>
              ))}
            </ul>
            <div className="flex justify-between border-t border-line px-5 py-3 text-sm">
              <span className="text-ink-muted">Items value</span>
              <span className="tabular font-semibold">{formatPrice(request.itemsTotal)}</span>
            </div>
          </Panel>

          <Panel title="Customer's reason">
            <div className="space-y-3 px-5 py-4 text-sm">
              <p className="font-medium text-ink">{reasonLabel}</p>
              {request.note ? <p className="whitespace-pre-line text-ink-muted">{request.note}</p> : <p className="text-ink-subtle">No note.</p>}
              {request.photos.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {request.photos.map((photo, index) => (
                    <a key={photo.publicId} href={photo.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded-xl border border-line">
                      <img src={photo.url} alt={`Customer photo ${index + 1}`} className="h-28 w-28 object-cover" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </Panel>

          <Panel title="History">
            <ol className="space-y-3 px-5 py-4">
              {request.statusHistory.map((event, index) => (
                <li key={`${event.status}-${index}`} className="flex gap-3 text-sm">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  <div>
                    <p className="text-ink">
                      <span className="font-medium">{RETURN_STATUS_VIEW[event.status].label}</span>
                      <span className="text-ink-subtle"> · {formatDateTime(event.at)} · by {event.by}</span>
                    </p>
                    {event.note && <p className="text-ink-muted">{event.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Next step">
            <div className="space-y-3 px-5 py-4">
              {!canUpdate ? (
                <p className="text-sm text-ink-muted">You can view returns but not change them.</p>
              ) : status === 'REQUESTED' ? (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setStep('APPROVED')}><ThumbsUp className="h-4 w-4" /> Approve</Button>
                  <Button variant="outline" onClick={() => setStep('REJECTED')}><ThumbsDown className="h-4 w-4" /> Reject</Button>
                </div>
              ) : status === 'APPROVED' ? (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setStep('PICKED_UP')}><Truck className="h-4 w-4" /> Mark picked up</Button>
                  <Button variant="outline" onClick={() => setStep('RECEIVED')}><PackageCheck className="h-4 w-4" /> Mark received</Button>
                </div>
              ) : status === 'PICKED_UP' ? (
                <Button onClick={() => setStep('RECEIVED')}><PackageCheck className="h-4 w-4" /> Mark received</Button>
              ) : status === 'RECEIVED' ? (
                <Button onClick={() => setStep('REFUNDED')}><IndianRupee className="h-4 w-4" /> Record refund</Button>
              ) : (
                <p className="flex items-center gap-2 text-sm text-ink-muted">
                  <Check className="h-4 w-4" aria-hidden="true" /> Nothing left to do.
                </p>
              )}
              {status === 'RECEIVED' && (
                <p className="text-xs text-ink-subtle">
                  Pay the customer outside the site (UPI, bank transfer…), then record it here. Revenue drops by the refunded amount.
                </p>
              )}
            </div>
          </Panel>

          {(status === 'APPROVED' || status === 'PICKED_UP' || request.pickup?.trackingNumber) && (
            <PickupPanel request={request} editable={canUpdate && (status === 'APPROVED' || status === 'PICKED_UP')} />
          )}

          {(request.receivedAt || request.refund?.refundedAt) && (
            <Panel title="Check-in & refund">
              <dl className="space-y-2 px-5 py-4 text-sm">
                {request.receivedAt && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-muted">Received</dt>
                    <dd>{formatDateTime(request.receivedAt)} · {request.restocked ? 'restocked' : 'not restocked'}</dd>
                  </div>
                )}
                {request.refund?.refundedAt && (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-muted">Refunded</dt>
                      <dd className="tabular font-semibold text-success">{formatPrice(request.refund.amount)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-muted">Method</dt>
                      <dd>{REFUND_METHODS.find((m) => m.value === request.refund?.method)?.label ?? request.refund.method}</dd>
                    </div>
                    {request.refund.reference && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-muted">Reference</dt>
                        <dd className="break-all">{request.refund.reference}</dd>
                      </div>
                    )}
                  </>
                )}
              </dl>
            </Panel>
          )}

          {order && (
            <Panel title="Order">
              <dl className="space-y-2 px-5 py-4 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">Order</dt>
                  <dd>
                    <Link to={`/orders/${order._id}`} className="font-medium text-primary hover:underline">{order.orderNumber}</Link>
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">Paid</dt>
                  <dd className="tabular">{formatPrice(order.total)} · {order.paymentMethod === 'COD' ? 'COD' : 'PhonePe'}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">Refunded so far</dt>
                  <dd className="tabular">{formatPrice(order.refundedAmount ?? 0)}</dd>
                </div>
                {order.deliveredAt && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-muted">Delivered</dt>
                    <dd>{formatDate(order.deliveredAt)}</dd>
                  </div>
                )}
                {order.shippingAddress && (
                  <div className="border-t border-line pt-2 text-ink-muted">
                    <p className="font-medium text-ink">{order.shippingAddress.name}</p>
                    <p>{[order.shippingAddress.addressLine1, order.shippingAddress.addressLine2].filter(Boolean).join(', ')}</p>
                    <p>{[order.shippingAddress.city, order.shippingAddress.state, order.shippingAddress.postalCode].filter(Boolean).join(', ')}</p>
                    {order.shippingAddress.phone && <p>Ph: {order.shippingAddress.phone}</p>}
                  </div>
                )}
              </dl>
            </Panel>
          )}
        </div>
      </div>

      {step && (
        <StepModal
          step={step}
          request={request}
          maxRefund={Math.min(request.itemsTotal, Math.max(0, (order?.total ?? request.itemsTotal) - (order?.refundedAmount ?? 0)))}
          isSaving={move.isPending}
          onClose={() => setStep(null)}
          onSubmit={(payload) => move.mutate(payload)}
        />
      )}
    </>
  );
}

function PickupPanel({ request, editable }: { request: AdminReturn; editable: boolean }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    carrier: request.pickup?.carrier ?? '',
    trackingNumber: request.pickup?.trackingNumber ?? '',
    trackingUrl: request.pickup?.trackingUrl ?? '',
  });
  const save = useMutation({
    mutationFn: () => returnsApi.updatePickup(request._id, form),
    onSuccess: () => {
      toast.success('Pickup details saved');
      queryClient.invalidateQueries({ queryKey: queryKeys.returns.all });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Could not save pickup details')),
  });

  if (!editable) {
    const pickup = request.pickup;
    return (
      <Panel title="Pickup">
        <p className="px-5 py-4 text-sm">
          {pickup?.carrier || 'Courier'} · {pickup?.trackingNumber}
          {pickup?.trackingUrl && (
            <a href={pickup.trackingUrl} target="_blank" rel="noreferrer noopener" className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
              Track <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Pickup" description="Shown to the customer on their order.">
      <form
        className="space-y-3 px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <Input label="Courier" value={form.carrier} maxLength={80} onChange={(e) => setForm({ ...form, carrier: e.target.value })} />
        <Input label="Tracking number" value={form.trackingNumber} maxLength={80} onChange={(e) => setForm({ ...form, trackingNumber: e.target.value })} />
        <Input label="Tracking link" type="url" value={form.trackingUrl} maxLength={500} placeholder="https://" onChange={(e) => setForm({ ...form, trackingUrl: e.target.value })} />
        <Button type="submit" variant="outline" size="sm" isLoading={save.isPending}>Save pickup details</Button>
      </form>
    </Panel>
  );
}

const STEP_COPY: Record<Exclude<Step, null>, { title: string; confirm: string; noteLabel: string; noteHint: string }> = {
  APPROVED: {
    title: 'Approve return',
    confirm: 'Approve',
    noteLabel: 'Message to the customer (optional)',
    noteHint: 'E.g. our courier will collect it within 2 days — keep the tags on.',
  },
  REJECTED: {
    title: 'Reject return',
    confirm: 'Reject',
    noteLabel: 'Why? (shown to the customer)',
    noteHint: 'Required. Be specific so the customer understands.',
  },
  PICKED_UP: { title: 'Mark picked up', confirm: 'Mark picked up', noteLabel: 'Note (optional)', noteHint: '' },
  RECEIVED: {
    title: 'Mark received',
    confirm: 'Mark received',
    noteLabel: 'Note (optional)',
    noteHint: 'The units count as returned from now on: they leave revenue and bestsellers.',
  },
  REFUNDED: { title: 'Record refund', confirm: 'Record refund', noteLabel: 'Note (optional)', noteHint: '' },
};

function StepModal({
  step,
  request,
  maxRefund,
  isSaving,
  onClose,
  onSubmit,
}: {
  step: Exclude<Step, null>;
  request: AdminReturn;
  maxRefund: number;
  isSaving: boolean;
  onClose: () => void;
  onSubmit: (payload: ReturnStatusInput) => void;
}) {
  const copy = STEP_COPY[step];
  const [note, setNote] = useState('');
  const [restock, setRestock] = useState(true);
  const [pickup, setPickup] = useState({
    carrier: request.pickup?.carrier ?? '',
    trackingNumber: request.pickup?.trackingNumber ?? '',
    trackingUrl: request.pickup?.trackingUrl ?? '',
  });
  const [refund, setRefund] = useState({ amount: String(maxRefund), method: 'UPI' as RefundMethod, reference: '' });
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const payload: ReturnStatusInput = { status: step, note: note.trim() };
    if (step === 'REJECTED' && !payload.note) return setError('Tell the customer why.');
    if (step === 'APPROVED' || step === 'PICKED_UP') {
      if (pickup.carrier || pickup.trackingNumber || pickup.trackingUrl) payload.pickup = pickup;
    }
    if (step === 'RECEIVED') payload.restock = restock;
    if (step === 'REFUNDED') {
      const amount = Number(refund.amount);
      if (!(amount > 0)) return setError('Enter the amount you refunded.');
      if (amount > maxRefund) return setError(`The refund cannot be more than ${formatPrice(maxRefund)}.`);
      payload.refund = { amount, method: refund.method, reference: refund.reference.trim() };
    }
    setError(null);
    onSubmit(payload);
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={copy.title}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={step === 'REJECTED' ? 'danger' : 'primary'} onClick={submit} isLoading={isSaving}>
            {copy.confirm}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {(step === 'APPROVED' || step === 'PICKED_UP') && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Pickup courier (optional)" value={pickup.carrier} maxLength={80} onChange={(e) => setPickup({ ...pickup, carrier: e.target.value })} />
            <Input label="Tracking number (optional)" value={pickup.trackingNumber} maxLength={80} onChange={(e) => setPickup({ ...pickup, trackingNumber: e.target.value })} />
            <Input
              label="Tracking link (optional)"
              type="url"
              placeholder="https://"
              containerClassName="sm:col-span-2"
              value={pickup.trackingUrl}
              maxLength={500}
              onChange={(e) => setPickup({ ...pickup, trackingUrl: e.target.value })}
            />
          </div>
        )}

        {step === 'RECEIVED' && (
          <Checkbox
            label="Put the items back in stock"
            description="Untick if they came back damaged and cannot be sold again."
            checked={restock}
            onChange={(e) => setRestock(e.target.checked)}
          />
        )}

        {step === 'REFUNDED' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Amount refunded (₹)"
              type="number"
              min={1}
              max={maxRefund}
              step="0.01"
              required
              value={refund.amount}
              hint={`Up to ${formatPrice(maxRefund)}`}
              onChange={(e) => setRefund({ ...refund, amount: e.target.value })}
            />
            <Select label="Paid by" value={refund.method} onChange={(e) => setRefund({ ...refund, method: e.target.value as RefundMethod })}>
              {REFUND_METHODS.map((method) => (
                <option key={method.value} value={method.value}>{method.label}</option>
              ))}
            </Select>
            <Input
              label="Transaction reference (optional)"
              containerClassName="sm:col-span-2"
              value={refund.reference}
              maxLength={120}
              placeholder="UTR / UPI ref"
              onChange={(e) => setRefund({ ...refund, reference: e.target.value })}
            />
          </div>
        )}

        <Textarea
          label={copy.noteLabel}
          hint={copy.noteHint || undefined}
          rows={3}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />

        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}

export default ReturnsPage;
