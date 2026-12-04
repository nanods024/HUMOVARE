import { z } from 'zod';
import { objectId } from './common.validator.js';
import {
  RETURN_REASONS,
  RETURN_STATUS_VALUES,
  RETURN_MAX_PHOTOS,
  REFUND_METHODS,
} from '../constants/index.js';

const photo = z.object({
  publicId: z.string().trim().min(1).max(300),
  version: z.coerce.number().int().positive(),
  signature: z.string().trim().min(10).max(200),
  format: z.string().trim().max(10).optional(),
});

export const createReturnSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    items: z
      .array(z.object({ index: z.number().int().min(0).max(200), quantity: z.number().int().min(1).max(50) }))
      .min(1, 'Choose at least one item to return'),
    reason: z.enum(Object.keys(RETURN_REASONS)),
    note: z.string().trim().max(1000).optional().default(''),
    photos: z.array(photo).max(RETURN_MAX_PHOTOS).optional().default([]),
  }),
};

const pickup = z.object({
  carrier: z.string().trim().max(80).optional(),
  trackingNumber: z.string().trim().max(80).optional(),
  trackingUrl: z.string().trim().url().max(500).optional().or(z.literal('')),
});

export const adminListReturnsSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    status: z.enum(RETURN_STATUS_VALUES).optional(),
    order: objectId.optional(),
    search: z.string().trim().max(60).optional(),
  }),
};

export const adminUpdateReturnStatusSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    status: z.enum(RETURN_STATUS_VALUES),
    note: z.string().trim().max(500).optional().default(''),
    pickup: pickup.optional(),
    restock: z.boolean().optional(),
    refund: z
      .object({
        amount: z.coerce.number().positive().max(10_000_000),
        method: z.enum(REFUND_METHODS),
        reference: z.string().trim().max(120).optional().default(''),
      })
      .optional(),
  }),
};

export const adminUpdatePickupSchema = {
  params: z.object({ id: objectId }),
  body: pickup,
};
