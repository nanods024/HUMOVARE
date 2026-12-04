import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth, optionalAuth } from '../middleware/auth.middleware.js';
import { authLimiter } from '../middleware/rateLimit.middleware.js';
import { googleSignInSchema } from '../validators/auth.validator.js';

/**
 * Customer sign-in is Google-only: there are no register, password-login,
 * forgot/reset or change-password routes.
 */
const router = Router();

router.post('/google', authLimiter, validate(googleSignInSchema), authController.google);
router.get('/providers', authController.providers);
router.post('/refresh', authController.refresh);
router.post('/logout', optionalAuth, authController.logout);
router.get('/me', requireAuth, authController.me);

export default router;
