import { Order } from '../../models/Order.js';
import { User } from '../../models/User.js';
import { EMAIL_TYPES } from '../../models/EmailEvent.js';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { RETURN_REASONS } from '../../constants/index.js';
import { sendEmail } from './email.service.js';
import { renderTemplate } from './templates/index.js';
import { orderViewModel } from './notifications.js';

/**
 * Alerts to the store's own inbox (STORE_ALERT_EMAIL) for exactly three
 * events: a new order (COD when placed, online once paid), a customer
 * cancelling, and a customer asking for a return.
 *
 * Each goes once per event (keyed on it) and is never handed to the retry
 * worker, whose resend path is built for customer emails. Like every
 * notifier, these resolve and never reject, so callers fire and forget.
 */

const keys = {
  newOrder: (orderId) => `store:order:${orderId}:new`,
  cancelled: (orderId) => `store:order:${orderId}:cancelled`,
  returnRequested: (returnId) => `store:return:${returnId}:requested`,
};

const adminLink = (path) => `${env.adminPublicUrl}${path}`;

async function sendAlert({ type, key, orderId, build }) {
  const to = env.email.storeAlertEmail;
  if (!to) return { status: 'none' };
  try {
    const viewModel = await build();
    if (!viewModel) return { status: 'skipped', errorCategory: 'order_not_found' };
    return await sendEmail({
      type,
      to,
      idempotencyKey: key,
      orderId,
      retryable: false,
      render: () => renderTemplate(type, viewModel),
    });
  } catch (error) {
    logger.error('Store alert could not be sent', { type, key, message: error?.message });
    return { status: 'failed', errorCategory: 'internal' };
  }
}

const orderAlert = (type, key) => (orderOrId) => {
  const orderId = orderOrId?._id ?? orderOrId;
  return sendAlert({
    type,
    key: key(orderId),
    orderId,
    build: async () => {
      const order = await Order.findById(orderId).lean();
      if (!order) return null;
      const user = await User.findById(order.user).select('name email').lean();
      return {
        ...orderViewModel(order, user),
        customerEmail: user?.email ?? '',
        adminUrl: adminLink(`/orders/${order._id}`),
      };
    },
  });
};

/** A COD order once placed, or an online order once its payment is confirmed. */
export const notifyStoreNewOrder = orderAlert(EMAIL_TYPES.STORE_NEW_ORDER, keys.newOrder);

/** The customer cancelled the order themselves. */
export const notifyStoreOrderCancelled = orderAlert(EMAIL_TYPES.STORE_ORDER_CANCELLED, keys.cancelled);

/** The customer asked to return items. */
export function notifyStoreReturnRequested(request) {
  return sendAlert({
    type: EMAIL_TYPES.STORE_RETURN_REQUESTED,
    key: keys.returnRequested(request._id),
    orderId: request.order,
    build: async () => {
      const [user, order] = await Promise.all([
        User.findById(request.user).select('name email').lean(),
        Order.findById(request.order).select('shippingAddress').lean(),
      ]);
      return {
        returnNumber: request.returnNumber,
        orderNumber: request.orderNumber,
        reasonLabel: RETURN_REASONS[request.reason] ?? request.reason,
        note: request.note ?? '',
        photoCount: request.photos?.length ?? 0,
        itemsTotal: request.itemsTotal,
        units: request.items.reduce((sum, item) => sum + item.quantity, 0),
        items: request.items.map((item) => ({
          name: item.name,
          variant: [item.color, item.size].filter(Boolean).join(' · '),
          quantity: item.quantity,
          unitPrice: item.price,
          lineTotal: item.amount,
          image: item.image,
        })),
        customerName: user?.name ?? order?.shippingAddress?.name ?? '',
        customerEmail: user?.email ?? '',
        shippingAddress: order?.shippingAddress,
        adminUrl: adminLink(`/returns/${request._id}`),
      };
    },
  });
}

export default { notifyStoreNewOrder, notifyStoreOrderCancelled, notifyStoreReturnRequested };
