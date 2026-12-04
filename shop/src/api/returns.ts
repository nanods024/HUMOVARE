import { api } from './client';
import type { ReturnEligibility, ReturnRequest } from '@/types';

export interface OrderReturnsView {
  eligibility: ReturnEligibility;
  returns: ReturnRequest[];
  /** Reason code → label shown to the customer. */
  reasons: Record<string, string>;
  maxPhotos: number;
}

export interface CreateReturnPayload {
  items: { index: number; quantity: number }[];
  reason: string;
  note?: string;
  photos?: { publicId: string; version: number; signature: string; format?: string }[];
}

export interface PhotoSignature {
  signature: string;
  timestamp: number;
  folder: string;
  transformation: string;
  apiKey: string;
  cloudName: string;
  allowedFormats: string[];
  maxBytes: number;
}

export const returnsApi = {
  forOrder: (orderId: string) => api.get<OrderReturnsView>(`/orders/${orderId}/returns`),
  create: (orderId: string, payload: CreateReturnPayload) =>
    api.post<{ return: ReturnRequest }>(`/orders/${orderId}/returns`, payload),
  mine: () => api.get<{ returns: ReturnRequest[] }>('/returns'),
  cancel: (returnId: string) => api.post<{ return: ReturnRequest }>(`/returns/${returnId}/cancel`),
  photoSignature: () => api.post<PhotoSignature>('/returns/photo-signature'),
};
