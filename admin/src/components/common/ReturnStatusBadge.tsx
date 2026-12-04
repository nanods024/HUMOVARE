import { Badge } from '@/components/ui';
import type { ReturnStatus } from '@/types';

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary';

// eslint-disable-next-line react-refresh/only-export-components
export const RETURN_STATUS_VIEW: Record<ReturnStatus, { label: string; tone: BadgeTone }> = {
  REQUESTED: { label: 'Requested', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'info' },
  PICKED_UP: { label: 'Picked up', tone: 'info' },
  RECEIVED: { label: 'Received', tone: 'primary' },
  REFUNDED: { label: 'Refunded', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Withdrawn', tone: 'neutral' },
};

export function ReturnStatusBadge({ status }: { status: ReturnStatus }) {
  const view = RETURN_STATUS_VIEW[status];
  return <Badge tone={view.tone}>{view.label}</Badge>;
}
