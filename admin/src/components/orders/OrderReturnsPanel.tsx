import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';

import { returnsApi } from '@/api/endpoints';
import { queryKeys } from '@/lib/queryKeys';
import { formatPrice, formatDate } from '@/utils/format';
import { Panel } from '@/components/ui';
import { ReturnStatusBadge } from '@/components/common/ReturnStatusBadge';

/** Returns raised against one order, each linking to its own page. Hidden when there are none. */
export function OrderReturnsPanel({ orderId, refundedAmount = 0 }: { orderId: string; refundedAmount?: number }) {
  const query = { order: orderId, limit: 20 };
  const { data } = useQuery({
    queryKey: queryKeys.returns.list(query),
    queryFn: () => returnsApi.list(query),
  });

  const returns = data?.returns ?? [];
  if (returns.length === 0) return null;

  return (
    <Panel
      title="Returns"
      description={refundedAmount > 0 ? `${formatPrice(refundedAmount)} refunded on this order` : undefined}
    >
      <ul className="divide-y divide-line">
        {returns.map((request) => (
          <li key={request._id}>
            <Link to={`/returns/${request._id}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-canvas/60">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{request.returnNumber}</p>
                <p className="text-xs text-ink-subtle">
                  {formatDate(request.createdAt)} · {request.items.reduce((sum, item) => sum + item.quantity, 0)} item(s) ·{' '}
                  {formatPrice(request.itemsTotal)}
                </p>
              </div>
              <ReturnStatusBadge status={request.status} />
              <ChevronRight className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default OrderReturnsPanel;
