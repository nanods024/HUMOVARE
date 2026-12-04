import * as returnService from '../services/return.service.js';
import * as orderService from '../services/order.service.js';
import { RETURN_REASONS, RETURN_MAX_PHOTOS } from '../constants/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess, sendCreated } from '../utils/response.js';

/** The return form for one order: what can still be sent back, plus its existing returns. */
export const getOrderReturns = asyncHandler(async (req, res) => {
  const order = await orderService.getOrder(req.user._id, req.params.id);
  const [eligibility, returns] = await Promise.all([
    returnService.returnEligibility(order),
    returnService.listCustomerReturns(req.user._id, order._id),
  ]);
  return sendSuccess(res, {
    message: 'Returns fetched',
    data: { eligibility, returns, reasons: RETURN_REASONS, maxPhotos: RETURN_MAX_PHOTOS },
  });
});

export const createReturn = asyncHandler(async (req, res) => {
  const created = await returnService.createReturn(req.user._id, req.params.id, req.body);
  return sendCreated(res, {
    message: 'Return requested. We will review it shortly.',
    data: { return: returnService.toCustomerReturn(created) },
  });
});

export const listMyReturns = asyncHandler(async (req, res) => {
  const returns = await returnService.listCustomerReturns(req.user._id);
  return sendSuccess(res, { message: 'Returns fetched', data: { returns } });
});

export const cancelReturn = asyncHandler(async (req, res) => {
  const updated = await returnService.cancelReturn(req.user._id, req.params.id);
  return sendSuccess(res, { message: 'Return withdrawn', data: { return: updated } });
});

export const photoSignature = asyncHandler(async (_req, res) =>
  sendSuccess(res, { message: 'Upload signature issued', data: returnService.photoUploadSignature() }),
);
