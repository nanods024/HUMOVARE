import mongoose from 'mongoose';
import {
  RETURN_STATUS,
  RETURN_STATUS_VALUES,
  RETURN_REASONS,
  REFUND_METHODS,
} from '../constants/index.js';

/**
 * A customer's request to send back items from one delivered order.
 *
 * Lines are copied from the order when the request is made, so the return
 * still reads correctly if the product is later renamed, repriced or deleted.
 * One order can have several returns (a second item sent back later), but the
 * service never lets the open ones claim more units than were bought.
 */
const returnItemSchema = new mongoose.Schema(
  {
    /** Position of the line in order.items, so check-in can mark it returned. */
    orderItemIndex: { type: Number, required: true, min: 0 },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, trim: true, default: '' },
    sku: { type: String, required: true, trim: true },
    image: { type: String, default: '' },
    size: { type: String, default: '' },
    color: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1 },
    /** Per unit, as paid on the order. */
    price: { type: Number, required: true, min: 0 },
    amount: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const returnEventSchema = new mongoose.Schema(
  {
    status: { type: String, enum: RETURN_STATUS_VALUES, required: true },
    /** Shown to the customer — the team writes it knowing that. */
    note: { type: String, trim: true, maxlength: 500, default: '' },
    at: { type: Date, default: Date.now },
    by: { type: String, enum: ['customer', 'admin', 'system'], default: 'admin' },
  },
  { _id: false },
);

const photoSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
  },
  { _id: false },
);

const returnSchema = new mongoose.Schema(
  {
    returnNumber: { type: String, required: true, unique: true, index: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    items: { type: [returnItemSchema], required: true, validate: (v) => v.length > 0 },
    reason: { type: String, enum: Object.keys(RETURN_REASONS), required: true },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    photos: { type: [photoSchema], default: [] },

    status: { type: String, enum: RETURN_STATUS_VALUES, default: RETURN_STATUS.REQUESTED, index: true },
    statusHistory: { type: [returnEventSchema], default: [] },

    /** Sum of the lines: what a full refund would be. */
    itemsTotal: { type: Number, required: true, min: 0 },

    /** Courier collecting the parcel, when the team arranges one. */
    pickup: {
      carrier: { type: String, trim: true, maxlength: 80, default: '' },
      trackingNumber: { type: String, trim: true, maxlength: 80, default: '' },
      trackingUrl: { type: String, trim: true, maxlength: 500, default: '' },
    },

    /** Set when the parcel is checked in; whether its units went back on sale. */
    restocked: { type: Boolean, default: false },
    receivedAt: { type: Date, default: null },

    /** Paid back outside the site, then recorded here. */
    refund: {
      amount: { type: Number, default: 0, min: 0 },
      method: { type: String, enum: [...REFUND_METHODS, ''], default: '' },
      reference: { type: String, trim: true, maxlength: 120, default: '' },
      refundedAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

returnSchema.index({ status: 1, createdAt: -1 });
returnSchema.index({ user: 1, createdAt: -1 });

returnSchema.methods.pushStatus = function pushStatus(status, note = '', by = 'admin') {
  this.status = status;
  this.statusHistory.push({ status, note, by, at: new Date() });
  return this;
};

export const Return = mongoose.model('Return', returnSchema);
export default Return;
