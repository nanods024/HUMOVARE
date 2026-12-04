import { User } from '../models/User.js';
import { verifyGoogleCredential } from './googleAuth.js';
import { CUSTOMER_EMAIL_DOMAINS, ROLES } from '../constants/index.js';
import { notifyWelcome } from './email/notifications.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/token.js';

/**
 * Customer accounts sign in with Google only. There is no storefront password
 * to register, check, reset or change; the admin portal keeps its own
 * password sign-in in adminAuth.service.js.
 */

function issueTokens(user) {
  const payload = { sub: user._id.toString(), role: user.role };
  return {
    accessToken: signAccessToken(payload),
    refreshToken: signRefreshToken({ ...payload, ver: user.tokenVersion ?? 0 }),
  };
}

export async function googleSignIn(credential) {
  const identity = await verifyGoogleCredential(credential);
  const refused = ApiError.unauthorized('Google sign-in failed. Please try again.');
  if (!identity) throw refused;

  const { sub, email, name, emailVerified, hostedDomain } = identity;
  if (!sub || !email || !emailVerified) throw refused;

  const domain = email.split('@')[1];
  const googleOwnsAddress = domain === 'gmail.com' || (hostedDomain && hostedDomain === domain);

  let user = await User.findOne({ googleId: sub }).select('+tokenVersion');
  let created = false;

  if (!user) {
    const byEmail = await User.findOne({ email }).select('+tokenVersion');

    if (byEmail) {
      if (!googleOwnsAddress || (byEmail.googleId && byEmail.googleId !== sub)) {
        throw ApiError.conflict('This email is already linked to a different Google account.');
      }
      // Storefront admin-role accounts keep password sign-in only.
      if (byEmail.role !== ROLES.CUSTOMER) {
        throw ApiError.forbidden('Please sign in with your password.');
      }
      // Google has just proved who owns this address. Registration never
      // did, so a password or sessions already on the account may belong to
      // someone who signed up with this email first — both stop working.
      byEmail.googleId = sub;
      byEmail.passwordHash = undefined;
      byEmail.tokenVersion = (byEmail.tokenVersion ?? 0) + 1;
      user = byEmail;
    } else {
      if (!CUSTOMER_EMAIL_DOMAINS.includes(domain)) {
        throw ApiError.badRequest('Please use a Gmail account (ending in @gmail.com).');
      }
      user = new User({ name: (name || email.split('@')[0]).slice(0, 80), email, googleId: sub });
      created = true;
    }
  }

  if (!user.isActive) throw ApiError.forbidden('This account has been deactivated');
  if (user.role !== ROLES.CUSTOMER) throw ApiError.forbidden('Please sign in with your password.');

  user.lastLoginAt = new Date();
  await user.save();

  if (created) void notifyWelcome(user);

  return { user: user.toPublicJSON(), created, ...issueTokens(user) };
}

/** Which sign-in providers the storefront should offer. */
export function providers() {
  return { google: env.google.clientId ? { clientId: env.google.clientId } : null };
}

/**
 * Exchanges a refresh cookie for a fresh access token. `tokenVersion` lets a
 * password change or a "sign out everywhere" invalidate old refresh tokens.
 */
export async function refresh(refreshToken) {
  if (!refreshToken) throw ApiError.unauthorized('Session expired, please sign in again');

  const payload = verifyRefreshToken(refreshToken);
  const user = await User.findById(payload.sub).select('+tokenVersion');

  if (!user || !user.isActive) throw ApiError.unauthorized('Session is no longer valid');
  if ((payload.ver ?? 0) !== (user.tokenVersion ?? 0)) {
    throw ApiError.unauthorized('Session is no longer valid');
  }

  return { user: user.toPublicJSON(), ...issueTokens(user) };
}

export async function logoutEverywhere(userId) {
  await User.findByIdAndUpdate(userId, { $inc: { tokenVersion: 1 } });
  return { success: true };
}

export default {
  googleSignIn,
  providers,
  refresh,
  logoutEverywhere,
};
