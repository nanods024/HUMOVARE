import { Router } from 'express';
import { z } from 'zod';
import * as returnController from '../controllers/return.controller.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { writeLimiter } from '../middleware/rateLimit.middleware.js';
import { objectId } from '../validators/common.validator.js';

/** A signed-in customer's own returns. Requests are made per order, under /api/orders/:id/returns. */
const router = Router();

router.use(requireAuth);

router.get('/', returnController.listMyReturns);
router.post('/photo-signature', writeLimiter, returnController.photoSignature);
router.post('/:id/cancel', writeLimiter, validate({ params: z.object({ id: objectId }) }), returnController.cancelReturn);

export default router;
