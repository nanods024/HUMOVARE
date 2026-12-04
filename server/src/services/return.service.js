import cloudinary from '../config/cloudinary.js';
import { env } from '../config/env.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { Return } from '../models/Return.js';
import { InventoryTransaction } from '../models/InventoryTransaction.js';
import { ApiError } from '../utils/ApiError.js';
import { parsePagination, buildPaginationMeta } from '../utils/pagination.js';
import { forgetPublicCache, productCacheKey } from '../utils/publicCache.js';
import { signFolderUpload, verifyUploadSignature } from './media.service.js';
import { notifyStoreReturnRequested } from './email/storeAlerts.js';
import {
  ORDER_STATUS,
  RETURN_STATUS,
  RETURN_TRANSITIONS,
  RETURN_OPEN_STATUSES,
  RETURN_WINDOW_DAYS,
  RETURN_MAX_PHOTOS,
} from '../constants/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PHOTO_FOLDER = 'returns';

/** RT-<base36 timestamp>-<4 random>, matching the order number's shape. */
function generateReturnNumber() {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `RT-${stamp}-${random}`;
}

/** When the parcel was delivered: the stored date, or the history entry for older orders. */
function deliveredAt(order) {
  if (order.deliveredAt) return new Date(order.deliveredAt);
  const event = [...(order.statusHistory ?? [])].reverse().find((entry) => entry.status === ORDER_STATUS.DELIVERED);
  return event ? new Date(event.at) : null;
}

/** Units of each order line already claimed by a return that has not been rejected or withdrawn. */
async function claimedByLine(orderId) {
  const open = await Return.find({ order: orderId, status: { $in: RETURN_OPEN_STATUSES } })
    .select('items.orderItemIndex items.quantity')
    .lean();
  const claimed = new Map();
  for (const request of open) {
    for (const item of request.items) {
      claimed.set(item.orderItemIndex, (claimed.get(item.orderItemIndex) ?? 0) + item.quantity);
    }
  }
  return claimed;
}

/**
 * Whether a return can be started on this order, and for how many of each
 * line. Used both to show the form and to check a submitted request, so the
 * two can never disagree.
 */
export async function returnEligibility(order) {
  const delivered = deliveredAt(order);
  const closesAt = delivered ? new Date(delivered.getTime() + RETURN_WINDOW_DAYS * DAY_MS) : null;

  let reason = null;
  if (order.orderStatus !== ORDER_STATUS.DELIVERED || !delivered) reason = 'Returns open once your order is delivered.';
  else if (Date.now() > closesAt.getTime()) reason = `The ${RETURN_WINDOW_DAYS}-day return window for this order has closed.`;

  const claimed = await claimedByLine(order._id);
  const lines = order.items.map((item, index) => ({
    index,
    returnable: Math.max(0, item.quantity - (claimed.get(index) ?? 0)),
  }));

  if (!reason && lines.every((line) => line.returnable === 0)) reason = 'Every item in this order already has a return.';

  return {
    eligible: !reason,
    reason,
    windowDays: RETURN_WINDOW_DAYS,
    closesAt,
    lines,
  };
}

/** What a customer may see of a return: the team's notes are written for them, ids are not. */
export function toCustomerReturn(doc) {
  if (!doc) return doc;
  const { statusHistory = [], photos = [], user: _user, ...rest } = doc;
  return {
    ...rest,
    photos: photos.map(({ url }) => ({ url })),
    statusHistory: statusHistory.map(({ status, note, at }) => ({ status, note, at })),
  };
}

// ── Customer ─────────────────────────────────────────────────────────────────

/** A signed upload for one return photo, into the customers' own folder. */
export function photoUploadSignature() {
  return signFolderUpload(PHOTO_FOLDER);
}

/**
 * Accepts only photos Cloudinary itself vouches for, uploaded into the
 * returns folder; the URL is rebuilt from the public id rather than trusted.
 */
function verifiedPhotos(photos = []) {
  if (photos.length > RETURN_MAX_PHOTOS) throw ApiError.badRequest(`Add at most ${RETURN_MAX_PHOTOS} photos.`);
  const prefix = `${env.cloudinary.folder}/${PHOTO_FOLDER}/`;

  return photos.map((photo) => {
    if (!String(photo.publicId).startsWith(prefix)) throw ApiError.badRequest('That photo could not be used.');
    verifyUploadSignature({ publicId: photo.publicId, version: photo.version, signature: photo.signature });
    return {
      publicId: photo.publicId,
      url: cloudinary.url(photo.publicId, { secure: true, version: photo.version, format: photo.format || undefined }),
    };
  });
}

export async function createReturn(userId, orderId, { items, reason, note = '', photos = [] }) {
  const order = await Order.findOne({ _id: orderId, user: userId });
  if (!order) throw ApiError.notFound('Order not found');

  const eligibility = await returnEligibility(order);
  if (!eligibility.eligible) throw ApiError.conflict(eligibility.reason);

  // One entry per line, quantities summed, so a line cannot be listed twice.
  const wanted = new Map();
  for (const { index, quantity } of items) wanted.set(index, (wanted.get(index) ?? 0) + quantity);

  const lines = [];
  for (const [index, quantity] of wanted) {
    const item = order.items[index];
    const allowed = eligibility.lines[index]?.returnable ?? 0;
    if (!item) throw ApiError.badRequest('One of the items is not part of this order.');
    if (quantity > allowed) {
      throw ApiError.conflict(
        allowed === 0
          ? `${item.name} already has a return.`
          : `You can return at most ${allowed} of ${item.name}.`,
      );
    }
    lines.push({
      orderItemIndex: index,
      product: item.product,
      variantId: item.variantId,
      name: item.name,
      slug: item.slug,
      sku: item.sku,
      image: item.image,
      size: item.size,
      color: item.color,
      quantity,
      price: item.price,
      amount: item.price * quantity,
    });
  }

  const request = new Return({
    returnNumber: generateReturnNumber(),
    order: order._id,
    orderNumber: order.orderNumber,
    user: userId,
    items: lines,
    reason,
    note,
    photos: verifiedPhotos(photos),
    itemsTotal: lines.reduce((sum, line) => sum + line.amount, 0),
  });
  request.pushStatus(RETURN_STATUS.REQUESTED, '', 'customer');
  await request.save();

  // Two requests racing for the same last unit: re-count now that ours is
  // stored, and withdraw ours if together they claim more than was bought.
  const claimed = await claimedByLine(order._id);
  const over = [...wanted.keys()].some((index) => (claimed.get(index) ?? 0) > order.items[index].quantity);
  if (over) {
    await request.deleteOne();
    throw ApiError.conflict('This item already has a return. Please refresh and try again.');
  }

  const created = request.toObject();
  // Tell the store; never holds up the customer.
  void notifyStoreReturnRequested(created);
  return created;
}

export async function listCustomerReturns(userId, orderId) {
  const filter = { user: userId };
  if (orderId) filter.order = orderId;
  const returns = await Return.find(filter).sort({ createdAt: -1 }).lean();
  return returns.map(toCustomerReturn);
}

/** A customer may withdraw a request only while the team has not acted on it. */
export async function cancelReturn(userId, returnId) {
  const request = await Return.findOneAndUpdate(
    { _id: returnId, user: userId, status: RETURN_STATUS.REQUESTED },
    {
      $set: { status: RETURN_STATUS.CANCELLED },
      $push: { statusHistory: { status: RETURN_STATUS.CANCELLED, note: 'Withdrawn by you', by: 'customer', at: new Date() } },
    },
    { new: true },
  ).lean();

  if (!request) {
    const exists = await Return.exists({ _id: returnId, user: userId });
    if (!exists) throw ApiError.notFound('Return not found');
    throw ApiError.conflict('This return is already being handled and can no longer be withdrawn.');
  }
  return toCustomerReturn(request);
}

// ── Admin ────────────────────────────────────────────────────────────────────

export async function adminListReturns(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.order) filter.order = query.order;
  if (query.search) {
    const safe = String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ returnNumber: new RegExp(safe, 'i') }, { orderNumber: new RegExp(safe, 'i') }];
  }

  const [returns, total, counts] = await Promise.all([
    Return.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('user', 'name email').lean(),
    Return.countDocuments(filter),
    Return.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);

  return {
    returns,
    counts: Object.fromEntries(counts.map((row) => [row._id, row.count])),
    pagination: buildPaginationMeta({ page, limit, total }),
  };
}

export async function adminGetReturn(id) {
  const request = await Return.findById(id).populate('user', 'name email').lean();
  if (!request) throw ApiError.notFound('Return not found');
  const order = await Order.findById(request.order)
    .select('orderNumber total refundedAmount paymentMethod paymentStatus shippingAddress deliveredAt')
    .lean();
  return { return: request, order };
}

/** Puts a returned line back on sale and writes it to the stock ledger. */
async function restockLine(line, reference) {
  const product = await Product.findOneAndUpdate(
    { _id: line.product, 'variants._id': line.variantId },
    { $inc: { 'variants.$.stock': line.quantity, stock: line.quantity, soldCount: -line.quantity } },
    { new: true, projection: { slug: 1, variants: { $elemMatch: { _id: line.variantId } } } },
  ).lean();
  // The product may have been deleted since; the return still completes.
  if (!product) return false;

  forgetPublicCache(productCacheKey(product.slug));
  await InventoryTransaction.create({
    product: line.product,
    variantId: line.variantId,
    sku: line.sku,
    type: 'return',
    delta: line.quantity,
    balanceAfter: product.variants?.[0]?.stock ?? 0,
    reason: `Return ${reference}`,
    reference,
  });
  return true;
}

/**
 * Moves a return one step along. Each move claims the current status
 * atomically, so two admins clicking at once cannot both restock or refund.
 */
export async function adminUpdateReturnStatus(id, { status, note = '', pickup, restock = true, refund }) {
  const request = await Return.findById(id);
  if (!request) throw ApiError.notFound('Return not found');

  const before = request.status;
  if (!(RETURN_TRANSITIONS[before] ?? []).includes(status)) {
    throw ApiError.conflict(`A ${before.toLowerCase().replace(/_/g, ' ')} return cannot be moved to ${status.toLowerCase().replace(/_/g, ' ')}.`);
  }
  if (status === RETURN_STATUS.REJECTED && !note.trim()) {
    throw ApiError.badRequest('Tell the customer why the return was rejected.');
  }

  const set = { status };
  if (pickup) set.pickup = { ...request.pickup?.toObject?.(), ...pickup };

  let refundAmount = 0;
  if (status === RETURN_STATUS.REFUNDED) {
    refundAmount = Math.round(Number(refund?.amount ?? 0) * 100) / 100;
    if (!(refundAmount > 0)) throw ApiError.badRequest('Enter the amount you refunded.');
    if (refundAmount > request.itemsTotal) {
      throw ApiError.badRequest(`The refund cannot be more than the returned items' value (₹${request.itemsTotal}).`);
    }
    set.refund = {
      amount: refundAmount,
      method: refund?.method ?? '',
      reference: refund?.reference ?? '',
      refundedAt: new Date(),
    };
  }
  if (status === RETURN_STATUS.RECEIVED) {
    set.receivedAt = new Date();
    set.restocked = Boolean(restock);
  }

  // Claim the move: only one request gets past here for this step.
  const claimed = await Return.findOneAndUpdate(
    { _id: request._id, status: before },
    {
      $set: set,
      $push: { statusHistory: { status, note: note.trim(), by: 'admin', at: new Date() } },
    },
    { new: true },
  );
  if (!claimed) throw ApiError.conflict('This return has just changed. Please refresh and try again.');

  if (status === RETURN_STATUS.RECEIVED) {
    // Count the units as returned on the order, so revenue and bestsellers net them out.
    const inc = {};
    for (const line of claimed.items) inc[`items.${line.orderItemIndex}.returnedQuantity`] = line.quantity;
    await Order.updateOne({ _id: claimed.order }, { $inc: inc });
    if (claimed.restocked) {
      await Promise.allSettled(claimed.items.map((line) => restockLine(line, claimed.returnNumber)));
    }
  }

  if (status === RETURN_STATUS.REFUNDED) {
    // Never record more refunded than the order took in.
    const updated = await Order.updateOne(
      { _id: claimed.order, $expr: { $lte: [{ $add: [{ $ifNull: ['$refundedAmount', 0] }, refundAmount] }, '$total'] } },
      { $inc: { refundedAmount: refundAmount } },
    );
    if (!updated.modifiedCount) {
      // Put the return back where it was; nothing about the order changed.
      await Return.updateOne(
        { _id: claimed._id, status: RETURN_STATUS.REFUNDED },
        { $set: { status: before, refund: request.refund }, $pop: { statusHistory: 1 } },
      );
      throw ApiError.badRequest('That refund would take the order past what the customer paid.');
    }
  }

  return { return: claimed.toObject(), before, after: status };
}

/** Courier details for the pickup, editable without moving the return on. */
export async function adminUpdatePickup(id, pickup) {
  const request = await Return.findById(id);
  if (!request) throw ApiError.notFound('Return not found');
  if (![RETURN_STATUS.APPROVED, RETURN_STATUS.PICKED_UP].includes(request.status)) {
    throw ApiError.conflict('Pickup details can only be changed while the return is approved or picked up.');
  }
  request.pickup = { ...request.pickup.toObject(), ...pickup };
  await request.save();
  return request.toObject();
}

/** Open return requests and refunds, for the dashboard. */
export async function returnSummary(match = {}) {
  const [byStatus, refunded] = await Promise.all([
    Return.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Return.aggregate([
      { $match: { ...match, status: RETURN_STATUS.REFUNDED } },
      { $group: { _id: null, amount: { $sum: '$refund.amount' }, count: { $sum: 1 } } },
    ]),
  ]);
  const counts = Object.fromEntries(byStatus.map((row) => [row._id, row.count]));
  return {
    requested: counts[RETURN_STATUS.REQUESTED] ?? 0,
    inProgress:
      (counts[RETURN_STATUS.APPROVED] ?? 0) + (counts[RETURN_STATUS.PICKED_UP] ?? 0) + (counts[RETURN_STATUS.RECEIVED] ?? 0),
    refundedCount: refunded[0]?.count ?? 0,
    refundedAmount: refunded[0]?.amount ?? 0,
    total: byStatus.reduce((sum, row) => sum + row.count, 0),
  };
}

export default {
  returnEligibility,
  toCustomerReturn,
  photoUploadSignature,
  createReturn,
  listCustomerReturns,
  cancelReturn,
  adminListReturns,
  adminGetReturn,
  adminUpdateReturnStatus,
  adminUpdatePickup,
  returnSummary,
};
