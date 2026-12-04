/**
 * Customer sign-in for the test scripts.
 *
 * Storefront accounts sign in with Google only, and the scripts have no Google
 * keys to sign ID tokens with. `installFakeGoogle()` swaps the verifier (via
 * the googleAuth.js test seam, which refuses in production) for one that reads
 * the identity straight out of the credential's middle segment and accepts
 * only the signature "valid". Everything after verification — account
 * creation, linking, the Gmail-only rule, deactivation, tokens and the
 * refresh cookie — is the real code.
 *
 * Import this module only after the script has set process.env: the seam is
 * loaded lazily so the server config reads the test environment.
 */

const DEFAULT_IDENTITY = { emailVerified: true, hostedDomain: null };

/** A credential that passes the validator (three base64url segments) and carries `identity`. */
export function fakeGoogleCredential(identity, signature = 'valid') {
  const email = String(identity.email || '').toLowerCase();
  const full = {
    ...DEFAULT_IDENTITY,
    // A stable Google account per address unless the test picks its own `sub`.
    sub: `g-${email.replace(/[^a-z0-9]/g, '-')}`,
    name: email.split('@')[0] || 'Test Shopper',
    ...identity,
    email,
  };
  return `fake.${Buffer.from(JSON.stringify(full)).toString('base64url')}.${signature}`;
}

/** Installs the fake verifier; returns a function that restores the real one. */
export async function installFakeGoogle() {
  const { setGoogleVerifier } = await import('../../src/services/googleAuth.js');
  setGoogleVerifier(async (credential) => {
    const [, body, signature] = String(credential).split('.');
    if (signature !== 'valid') throw new Error('Invalid token signature');
    return JSON.parse(Buffer.from(body, 'base64url').toString());
  });
  return () => setGoogleVerifier(null);
}

/** POST /api/auth/google with a raw credential. */
export async function postGoogleCredential(base, credential) {
  const res = await fetch(`${base}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  });
  const json = await res.json().catch(() => ({}));
  const setCookies = res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie')].filter(Boolean);
  const refreshRaw = setCookies.find((c) => c.startsWith('hv_refresh=')) ?? '';
  return {
    status: res.status,
    json,
    success: json.success === true,
    data: json.data,
    accessToken: json.data?.accessToken ?? null,
    user: json.data?.user ?? null,
    created: json.data?.created ?? null,
    /** Full Set-Cookie header for the refresh cookie (flags included). */
    setCookie: refreshRaw,
    /** `hv_refresh=…` ready to send back as a Cookie header. */
    refreshCookie: refreshRaw.split(';')[0],
  };
}

/**
 * Signs a customer in through (fake) Google. The first sign-in for a new
 * Gmail address creates the account (201, welcome email); later ones return
 * the same account (200). Returns { status, json, success, data, accessToken,
 * user, created, refreshCookie, setCookie }.
 */
export function signInCustomer(base, identity, { signature = 'valid' } = {}) {
  return postGoogleCredential(base, fakeGoogleCredential(identity, signature));
}

/** The customer password routes that no longer exist. */
export const REMOVED_CUSTOMER_AUTH_ROUTES = Object.freeze([
  ['POST', '/api/auth/register', { name: 'Gone Route', email: 'gone.route@gmail.com', password: 'Humovare@2025' }],
  ['POST', '/api/auth/login', { email: 'gone.route@gmail.com', password: 'Humovare@2025' }],
  ['POST', '/api/auth/forgot-password', { email: 'gone.route@gmail.com' }],
  ['POST', '/api/auth/reset-password', { token: 'f'.repeat(64), password: 'Humovare@2025' }],
  ['POST', '/api/auth/change-password', { currentPassword: 'Humovare@2025', newPassword: 'Humovare@2026' }],
]);

/** Status codes the removed routes answer with, keyed by path. */
export async function removedRouteStatuses(base, token) {
  const out = {};
  for (const [method, path, body] of REMOVED_CUSTOMER_AUTH_ROUTES) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${path}`, { method, headers, body: JSON.stringify(body) });
    out[path] = res.status;
  }
  return out;
}
