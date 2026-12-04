import * as returnService from '../services/return.service.js';
import { recordAudit } from '../services/audit.service.js';
import { AUDIT_ACTIONS } from '../constants/permissions.js';
import { RETURN_REASONS, RETURN_STATUS } from '../constants/index.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

/** Returns, for the admin. Every move is written to the audit log. */

export const listReturns = asyncHandler(async (req, res) => {
  const data = await returnService.adminListReturns(req.validatedQuery ?? {});
  return sendSuccess(res, { message: 'Returns fetched', data: { ...data, reasons: RETURN_REASONS } });
});

export const getReturn = asyncHandler(async (req, res) => {
  const data = await returnService.adminGetReturn(req.params.id);
  return sendSuccess(res, { message: 'Return fetched', data: { ...data, reasons: RETURN_REASONS } });
});

export const updateReturnStatus = asyncHandler(async (req, res) => {
  const { return: updated, before, after } = await returnService.adminUpdateReturnStatus(req.params.id, req.body);
  const refunded = after === RETURN_STATUS.REFUNDED;

  await recordAudit({
    req,
    action: refunded ? AUDIT_ACTIONS.RETURN_REFUNDED : AUDIT_ACTIONS.RETURN_STATUS_CHANGED,
    resource: 'return',
    resourceId: updated._id,
    description: refunded
      ? `Return ${updated.returnNumber} (order ${updated.orderNumber}): refunded ₹${updated.refund.amount} by ${updated.refund.method}`
      : `Return ${updated.returnNumber} (order ${updated.orderNumber}): ${before} → ${after}`,
    before: { status: before },
    after: refunded ? { status: after, refund: updated.refund } : { status: after, restocked: updated.restocked },
  });

  return sendSuccess(res, { message: 'Return updated', data: { return: updated } });
});

export const updateReturnPickup = asyncHandler(async (req, res) => {
  const updated = await returnService.adminUpdatePickup(req.params.id, req.body);
  await recordAudit({
    req,
    action: AUDIT_ACTIONS.RETURN_STATUS_CHANGED,
    resource: 'return',
    resourceId: updated._id,
    description: `Return ${updated.returnNumber}: pickup details updated`,
    after: { pickup: updated.pickup },
  });
  return sendSuccess(res, { message: 'Pickup details saved', data: { return: updated } });
});
