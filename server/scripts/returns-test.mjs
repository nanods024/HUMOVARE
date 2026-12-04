/**
 * End-to-end test for customer returns.
 *
 *   node scripts/returns-test.mjs
 *
 * Boots the real Express app against an in-memory MongoDB (never the
 * MONGODB_URI in server/.env) and walks a return from the customer's request
 * through the admin's approve → pickup → check-in → refund, then checks the
 * dashboard nets the refund and returned units out of its figures.
 *
 * Cloudinary is never called: the keys below are fake, and the only work the
 * returns code does with them (signature checks, URL building) is local.
 */
import { MongoMemoryServer } from 'mongodb-memory-server';
import crypto from 'node:crypto';

let pass = 0;
let fail = 0;
const failures = [];

function check(name, condition, extra = '') {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    failures.push(`${name} ${extra}`);
    console.log(`  FAIL  ${name} ${extra}`);
  }
}

const mongo = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
const FAKE_CLOUDINARY_SECRET = crypto.randomBytes(16).toString('hex');

Object.assign(process.env, {
  NODE_ENV: 'development',
  MONGODB_URI: mongo.getUri('humovare'),
  JWT_ACCESS_SECRET: crypto.randomBytes(32).toString('hex'),
  JWT_REFRESH_SECRET: crypto.randomBytes(32).toString('hex'),
  ADMIN_JWT_ACCESS_SECRET: crypto.randomBytes(32).toString('hex'),
  ADMIN_JWT_REFRESH_SECRET: crypto.randomBytes(32).toString('hex'),
  // Never the network: server/.env may hold a live Resend key.
  EMAIL_TRANSPORT: 'memory',
  EMAIL_RETRY_WORKER: 'false',
  // Never the real gateway.
  PHONEPE_ENV: '',
  PHONEPE_CLIENT_ID: '',
  PHONEPE_CLIENT_SECRET: '',
  PAYMENT_RECONCILER: 'false',
  // Fake Cloudinary account: signing and URL building are local, nothing is uploaded.
  CLOUDINARY_CLOUD_NAME: 'returns-test',
  CLOUDINARY_API_KEY: '000000000000000',
  CLOUDINARY_API_SECRET: FAKE_CLOUDINARY_SECRET,
  CLOUDINARY_FOLDER: 'humovare',
  CLIENT_URL: 'http://localhost:5173',
  ADMIN_URL: 'http://localhost:5174',
  DISABLE_RATE_LIMIT: 'true',
  LOG_LEVEL: 'error',
  SEED_SUPER_ADMIN_EMAIL: 'owner@humovare.test',
  SEED_SUPER_ADMIN_PASSWORD: 'Humovare@Admin2025',
});

console.log('── Seeding ──');
const { connectDB, disconnectDB } = await import('../src/config/db.js');
await connectDB({ autoIndex: false });

const { seedDatabase } = await import('../src/seed/seed.js');
const seedResult = await seedDatabase({ fresh: true });
check('catalogue seeded', seedResult.products > 0);

const { Order } = await import('../src/models/Order.js');
const { Product } = await import('../src/models/Product.js');
const { Return } = await import('../src/models/Return.js');
const { InventoryTransaction } = await import('../src/models/InventoryTransaction.js');
const { AdminUser } = await import('../src/models/AdminUser.js');

const { createApp } = await import('../src/app.js');
const server = await new Promise((resolve) => {
  const s = createApp().listen(5599, () => resolve(s));
});
const BASE = 'http://127.0.0.1:5599';

// ── Request helpers ──────────────────────────────────────────────────────────
let adminCookies = '';
let csrfToken = '';

function mergeCookies(existing, setCookie) {
  if (!setCookie) return existing;
  const jar = new Map(
    existing
      .split('; ')
      .filter(Boolean)
      .map((pair) => [pair.split('=')[0], pair]),
  );
  for (const raw of setCookie) {
    const pair = raw.split(';')[0];
    jar.set(pair.split('=')[0], pair);
  }
  return [...jar.values()].join('; ');
}

async function adminApi(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (adminCookies) headers.Cookie = adminCookies;
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const res = await fetch(`${BASE}/api/admin${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) adminCookies = mergeCookies(adminCookies, setCookie);
  return { status: res.status, json: await res.json().catch(() => ({})), setCookie };
}

async function publicApi(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

// ── Accounts ─────────────────────────────────────────────────────────────────
console.log('\n── Accounts ──');
await AdminUser.updateOne({ email: 'owner@humovare.test' }, { $set: { mustChangePassword: false } });
const login = await adminApi('POST', '/auth/login', { email: 'owner@humovare.test', password: 'Humovare@Admin2025' });
check('admin signs in', login.status === 200, `status ${login.status}`);
adminCookies = mergeCookies('', login.setCookie);
csrfToken = login.json?.data?.csrfToken ?? '';

const { installFakeGoogle, signInCustomer } = await import('./lib/customer.mjs');
await installFakeGoogle();
const alice = await signInCustomer(BASE, { name: 'Alice Returns', email: 'alice.returns@gmail.com' });
const bob = await signInCustomer(BASE, { name: 'Bob Other', email: 'bob.other.returns@gmail.com' });
check('two customers sign in (Google)', Boolean(alice.accessToken && bob.accessToken), `status ${alice.status}/${bob.status}`);
const A = alice.accessToken;
const B = bob.accessToken;

// ── Orders ───────────────────────────────────────────────────────────────────
const catalogue = (await publicApi('GET', '/api/products?limit=60')).json.data.products;
const product = (await publicApi('GET', `/api/products/${catalogue[0].slug}`)).json.data.product;
const variant = product.variants.find((v) => v.stock > 10);
check('found a product with stock to order', Boolean(variant));

const address = await publicApi('POST', '/api/users/me/addresses', {
  name: 'Alice Returns', phone: '9876543210', addressLine1: '1 Test Street',
  city: 'Visakhapatnam', state: 'Andhra Pradesh', postalCode: '530016', country: 'India',
}, A);
const addressId = address.json?.data?.address?._id;

async function placeOrder(token, quantity, addrId) {
  await publicApi('POST', '/api/cart/items', { productId: product._id, variantId: variant._id, quantity }, token);
  const placed = await publicApi('POST', '/api/orders', { addressId: addrId, paymentMethod: 'COD' }, token);
  return placed.json?.data?.order;
}

async function deliver(orderId) {
  const statuses = [];
  for (const status of ['PROCESSING', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
    statuses.push((await adminApi('PUT', `/orders/${orderId}/status`, { status })).status);
  }
  return statuses;
}

async function variantStock() {
  const doc = await Product.findById(product._id).lean();
  return { variant: doc.variants.find((v) => String(v._id) === String(variant._id)).stock, product: doc.stock };
}

const order = await placeOrder(A, 3, addressId);
check('customer places a COD order for 3 units', order?.items?.[0]?.quantity === 3);
const orderId = order._id;
const unitPrice = order.items[0].price;

// ── Eligibility ──────────────────────────────────────────────────────────────
console.log('\n── Eligibility ──');
const early = await publicApi('GET', `/api/orders/${orderId}/returns`, null, A);
check('returns view answers for an undelivered order', early.status === 200, `status ${early.status}`);
check('…not eligible before delivery', early.json?.data?.eligibility?.eligible === false
  && /delivered/i.test(early.json.data.eligibility.reason ?? ''));
check('…and lists the reasons and photo limit', Boolean(early.json?.data?.reasons?.DAMAGED) && early.json.data.maxPhotos === 3);

const earlyCreate = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 0, quantity: 1 }], reason: 'DAMAGED' }, A);
check('a return cannot be requested before delivery', earlyCreate.status === 409, `status ${earlyCreate.status}`);

const steps = await deliver(orderId);
check('admin moves the order to DELIVERED', steps.every((s) => s === 200), `statuses ${steps}`);

const ready = await publicApi('GET', `/api/orders/${orderId}/returns`, null, A);
const eligibility = ready.json?.data?.eligibility;
check('eligible once delivered', eligibility?.eligible === true && eligibility.reason === null);
check('…with every unit returnable per line', eligibility?.lines?.[0]?.index === 0 && eligibility.lines[0].returnable === 3);
check('…and a 7-day window closing in the future', eligibility?.windowDays === 7 && new Date(eligibility.closesAt) > new Date());

// ── Validation and photos ────────────────────────────────────────────────────
console.log('\n── Validation and photos ──');
const badReason = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 0, quantity: 1 }], reason: 'BORED' }, A);
check('an unknown reason is refused', [400, 422].includes(badReason.status), `status ${badReason.status}`);
const noItems = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [], reason: 'DAMAGED' }, A);
check('a return with no items is refused', [400, 422].includes(noItems.status), `status ${noItems.status}`);
const badLine = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 5, quantity: 1 }], reason: 'DAMAGED' }, A);
check('a line that is not on the order is refused', badLine.status === 400, `status ${badLine.status}`);
const tooMany = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 0, quantity: 4 }], reason: 'DAMAGED' }, A);
check('more units than were bought is refused', tooMany.status === 409, `status ${tooMany.status}`);
const dupLines = await publicApi('POST', `/api/orders/${orderId}/returns`, {
  items: [{ index: 0, quantity: 2 }, { index: 0, quantity: 2 }], reason: 'DAMAGED',
}, A);
check('listing one line twice cannot exceed what was bought', dupLines.status === 409, `status ${dupLines.status}`);

const forged = await publicApi('POST', `/api/orders/${orderId}/returns`, {
  items: [{ index: 0, quantity: 1 }], reason: 'DAMAGED',
  photos: [{ publicId: 'humovare/returns/forged-shot', version: 1700000000, signature: 'f'.repeat(40) }],
}, A);
check('a forged photo signature is rejected (400)', forged.status === 400, `status ${forged.status}`);
const wrongFolder = await publicApi('POST', `/api/orders/${orderId}/returns`, {
  items: [{ index: 0, quantity: 1 }], reason: 'DAMAGED',
  photos: [{ publicId: 'humovare/products/someone-elses', version: 1700000000, signature: 'f'.repeat(40) }],
}, A);
check('a photo outside the returns folder is rejected (400)', wrongFolder.status === 400, `status ${wrongFolder.status}`);
check('…and neither created a return', (await Return.countDocuments({})) === 0);

const sig = await publicApi('POST', '/api/returns/photo-signature', null, A);
check('customer gets a signed upload for the returns folder', sig.status === 200 && sig.json?.data?.folder === 'humovare/returns');
check('photo signature needs sign-in', (await publicApi('POST', '/api/returns/photo-signature')).status === 401);

// ── Create and withdraw ──────────────────────────────────────────────────────
console.log('\n── Create and withdraw ──');
const { v2: cloudinary } = await import('cloudinary');
const goodPhoto = { publicId: 'humovare/returns/real-shot', version: 1700000001, format: 'jpg' };
goodPhoto.signature = cloudinary.utils.api_sign_request(
  { public_id: goodPhoto.publicId, version: goodPhoto.version }, FAKE_CLOUDINARY_SECRET,
);

const first = await publicApi('POST', `/api/orders/${orderId}/returns`, {
  items: [{ index: 0, quantity: 1 }], reason: 'SIZE_TOO_SMALL', note: 'Runs small', photos: [goodPhoto],
}, A);
const r1 = first.json?.data?.return;
check('customer requests a return for 1 unit', first.status === 201 && r1?.status === 'REQUESTED', `status ${first.status}`);
check('…with a return number and items total', /^RT-/.test(r1?.returnNumber ?? '') && r1.itemsTotal === unitPrice);
check('…a correctly signed photo is kept, URL rebuilt server-side', r1?.photos?.length === 1
  && r1.photos[0].url.includes('/returns-test/') && r1.photos[0].url.includes('humovare/returns/real-shot') && !('publicId' in r1.photos[0]));
check('…and no account id is exposed', !('user' in (r1 ?? {})));

const bobCancel = await publicApi('POST', `/api/returns/${r1._id}/cancel`, null, B);
check('another customer cannot withdraw it (404)', bobCancel.status === 404, `status ${bobCancel.status}`);

const withdrawn = await publicApi('POST', `/api/returns/${r1._id}/cancel`, null, A);
check('customer withdraws a REQUESTED return', withdrawn.status === 200 && withdrawn.json?.data?.return?.status === 'CANCELLED');
check('…withdrawal is in its history', withdrawn.json?.data?.return?.statusHistory?.at(-1)?.status === 'CANCELLED');
const again = await publicApi('POST', `/api/returns/${r1._id}/cancel`, null, A);
check('withdrawing twice is refused (409)', again.status === 409, `status ${again.status}`);
const freed = (await publicApi('GET', `/api/orders/${orderId}/returns`, null, A)).json?.data?.eligibility;
check('a withdrawn return frees its units', freed?.lines?.[0]?.returnable === 3);

const second = await publicApi('POST', `/api/orders/${orderId}/returns`, {
  items: [{ index: 0, quantity: 2 }], reason: 'DAMAGED', note: 'Seam split',
}, A);
const r2 = second.json?.data?.return;
check('customer requests a return for 2 of 3 units', second.status === 201 && r2?.items?.[0]?.quantity === 2 && r2.itemsTotal === unitPrice * 2);

const over = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 0, quantity: 2 }], reason: 'DAMAGED' }, A);
check('a second request cannot exceed the remaining unit (409)', over.status === 409 && /at most 1/.test(over.json?.message ?? ''), `status ${over.status}`);
const remaining = (await publicApi('GET', `/api/orders/${orderId}/returns`, null, A)).json?.data;
check('remaining returnable is 1', remaining?.eligibility?.lines?.[0]?.returnable === 1 && remaining.eligibility.eligible === true);
check('the order\'s returns list shows both requests', remaining?.returns?.length === 2);

const bobView = await publicApi('GET', `/api/orders/${orderId}/returns`, null, B);
check('another customer cannot see the order\'s returns (404)', bobView.status === 404, `status ${bobView.status}`);
const bobCreate = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 0, quantity: 1 }], reason: 'DAMAGED' }, B);
check('another customer cannot request a return on it', [403, 404].includes(bobCreate.status), `status ${bobCreate.status}`);
const bobList = await publicApi('GET', '/api/returns', null, B);
check('another customer\'s own returns list is empty', bobList.status === 200 && bobList.json?.data?.returns?.length === 0);
check('returns need sign-in', (await publicApi('GET', `/api/orders/${orderId}/returns`)).status === 401);

// ── Admin workflow ───────────────────────────────────────────────────────────
console.log('\n── Admin workflow ──');
const list = await adminApi('GET', '/returns');
check('admin lists returns with counts', list.status === 200 && list.json?.data?.counts?.REQUESTED === 1 && list.json.data.counts.CANCELLED === 1);
check('…and the customer populated', list.json?.data?.returns?.some((r) => r.user?.email === 'alice.returns@gmail.com'));
const requestedOnly = await adminApi('GET', '/returns?status=REQUESTED');
check('status filter returns only REQUESTED', requestedOnly.json?.data?.returns?.length === 1 && requestedOnly.json.data.returns[0]._id === r2._id);
const cancelledOnly = await adminApi('GET', '/returns?status=CANCELLED');
check('status filter returns only CANCELLED', cancelledOnly.json?.data?.returns?.length === 1 && cancelledOnly.json.data.returns[0]._id === r1._id);
check('an unknown status filter is refused', [400, 422].includes((await adminApi('GET', '/returns?status=NOPE')).status));
const searched = await adminApi('GET', `/returns?search=${encodeURIComponent(r2.returnNumber)}`);
check('search by return number', searched.json?.data?.returns?.length === 1);
const detail = await adminApi('GET', `/returns/${r2._id}`);
check('admin return detail includes the order', detail.status === 200 && detail.json?.data?.order?.orderNumber === order.orderNumber);

const setStatus = (id, body) => adminApi('PUT', `/returns/${id}/status`, body);

const skip = await setStatus(r2._id, { status: 'RECEIVED' });
check('REQUESTED → RECEIVED is refused (409)', skip.status === 409, `status ${skip.status}`);
const rejectNoNote = await setStatus(r2._id, { status: 'REJECTED' });
check('reject without a note is refused (400)', rejectNoNote.status === 400, `status ${rejectNoNote.status}`);
const earlyRefund = await setStatus(r2._id, { status: 'REFUNDED', refund: { amount: 1, method: 'UPI' } });
check('refund before check-in is refused (409)', earlyRefund.status === 409, `status ${earlyRefund.status}`);

const approved = await setStatus(r2._id, {
  status: 'APPROVED', note: 'Pickup booked',
  pickup: { carrier: 'Delhivery', trackingNumber: 'RTN123', trackingUrl: 'https://www.delhivery.com/track/RTN123' },
});
check('admin approves with pickup details', approved.status === 200 && approved.json?.data?.return?.status === 'APPROVED'
  && approved.json.data.return.pickup?.carrier === 'Delhivery');

const lateCancel = await publicApi('POST', `/api/returns/${r2._id}/cancel`, null, A);
check('customer cannot withdraw after approval (409)', lateCancel.status === 409, `status ${lateCancel.status}`);

const pickupEdit = await adminApi('PUT', `/returns/${r2._id}/pickup`, { trackingNumber: 'RTN124' });
check('pickup details can be edited while approved', pickupEdit.status === 200
  && pickupEdit.json?.data?.return?.pickup?.trackingNumber === 'RTN124' && pickupEdit.json.data.return.pickup.carrier === 'Delhivery');

const pickedUp = await setStatus(r2._id, { status: 'PICKED_UP' });
check('admin marks it PICKED_UP', pickedUp.status === 200 && pickedUp.json?.data?.return?.status === 'PICKED_UP');

const dash0 = (await adminApi('GET', '/dashboard')).json?.data;
check('dashboard answers', Boolean(dash0?.totals));
check('dashboard: 1 return in progress, 0 waiting', dash0?.returns?.inProgress === 1 && dash0.returns.requested === 0,
  JSON.stringify(dash0?.returns));
const top0 = dash0?.charts?.topProducts?.find((p) => String(p._id) === String(product._id));

const stockBefore = await variantStock();
const received = await setStatus(r2._id, { status: 'RECEIVED', restock: true, note: 'Checked in' });
check('admin checks it in (RECEIVED, restock)', received.status === 200 && received.json?.data?.return?.restocked === true
  && Boolean(received.json.data.return.receivedAt));
const stockAfter = await variantStock();
check('variant stock goes up by 2', stockAfter.variant === stockBefore.variant + 2, `${stockBefore.variant} → ${stockAfter.variant}`);
check('product stock goes up by 2', stockAfter.product === stockBefore.product + 2, `${stockBefore.product} → ${stockAfter.product}`);
const orderAfterReceive = await Order.findById(orderId).lean();
check('order line returnedQuantity is 2', orderAfterReceive.items[0].returnedQuantity === 2);
const ledger = await InventoryTransaction.findOne({ type: 'return', reference: r2.returnNumber }).lean();
check('restock written to the stock ledger', ledger?.delta === 2 && ledger.balanceAfter === stockAfter.variant);

const overRefund = await setStatus(r2._id, { status: 'REFUNDED', refund: { amount: r2.itemsTotal + 1, method: 'UPI' } });
check('refund above the items total is refused (400)', overRefund.status === 400, `status ${overRefund.status}`);
const noRefund = await setStatus(r2._id, { status: 'REFUNDED' });
check('refund without an amount is refused (400)', noRefund.status === 400, `status ${noRefund.status}`);
check('…the return is still RECEIVED', (await Return.findById(r2._id).lean()).status === 'RECEIVED');

const refundAmount = r2.itemsTotal - 50;
const refunded = await setStatus(r2._id, {
  status: 'REFUNDED', note: 'Refunded less return shipping',
  refund: { amount: refundAmount, method: 'UPI', reference: 'UPI-REF-1' },
});
check('admin records the refund', refunded.status === 200 && refunded.json?.data?.return?.status === 'REFUNDED'
  && refunded.json.data.return.refund?.amount === refundAmount);
const orderAfterRefund = await Order.findById(orderId).lean();
check('order.refundedAmount is the refund', orderAfterRefund.refundedAmount === refundAmount, `${orderAfterRefund.refundedAmount}`);
const refundTwice = await setStatus(r2._id, { status: 'REFUNDED', refund: { amount: 1, method: 'UPI' } });
check('a refunded return is final (409)', refundTwice.status === 409, `status ${refundTwice.status}`);
check('…order refund unchanged', (await Order.findById(orderId).lean()).refundedAmount === refundAmount);

const audit = await adminApi('GET', '/audit-logs?limit=30');
const actions = (audit.json?.data?.logs ?? audit.json?.data?.items ?? []).map((l) => l.action);
check('return moves and the refund are audited', actions.includes('RETURN_STATUS_CHANGED') && actions.includes('RETURN_REFUNDED'));

// ── Dashboard ────────────────────────────────────────────────────────────────
console.log('\n── Dashboard ──');
const dash1 = (await adminApi('GET', '/dashboard')).json?.data;
const t0 = dash0.totals;
const t1 = dash1.totals;
check('net revenue = gross − refunded', t1.revenue === t1.grossRevenue - t1.refunded);
check('gross revenue unchanged by the refund', t1.grossRevenue === t0.grossRevenue);
check('revenue drops by the refund', t0.revenue - t1.revenue === refundAmount, `${t0.revenue} → ${t1.revenue}`);
check('totals.refunded reflects the refund', t1.refunded - t0.refunded === refundAmount);
check('itemsReturned reflects the 2 units', t1.itemsReturned - t0.itemsReturned === 2 && dash1.returns.itemsReturned === t1.itemsReturned);
check('itemsSold is net of returns', t0.itemsSold - t1.itemsSold === 2);
check('returns.refundedAmount matches totals.refunded', dash1.returns.refundedAmount === t1.refunded);
check('no returns waiting or in progress once refunded', dash1.returns.requested === 0 && dash1.returns.inProgress === 0);
const top1 = dash1.charts.topProducts.find((p) => String(p._id) === String(product._id));
check('topProducts units are net of returns', top0 && top1 && top0.unitsSold - top1.unitsSold === 2 && top1.unitsReturned - (top0.unitsReturned ?? 0) === 2,
  `${top0?.unitsSold} → ${top1?.unitsSold}`);
check('topProducts revenue is net of returned units', top0 && top1 && top0.revenue - top1.revenue === unitPrice * 2);

// The last unit: requested (counts as waiting), then rejected (frees it).
const third = await publicApi('POST', `/api/orders/${orderId}/returns`, { items: [{ index: 0, quantity: 1 }], reason: 'CHANGED_MIND' }, A);
check('customer requests the last unit', third.status === 201);
const dash2 = (await adminApi('GET', '/dashboard')).json?.data;
check('dashboard counts 1 return waiting', dash2?.returns?.requested === 1 && dash2.returns.inProgress === 0);
const allClaimed = (await publicApi('GET', `/api/orders/${orderId}/returns`, null, A)).json?.data?.eligibility;
check('with every unit claimed the order is no longer eligible', allClaimed?.eligible === false && allClaimed.lines[0].returnable === 0);
const rejected = await setStatus(third.json.data.return._id, { status: 'REJECTED', note: 'Outside our policy for worn items' });
check('admin rejects with a note', rejected.status === 200 && rejected.json?.data?.return?.status === 'REJECTED');
const afterReject = (await publicApi('GET', `/api/orders/${orderId}/returns`, null, A)).json?.data?.eligibility;
check('a rejected return frees its unit', afterReject?.eligible === true && afterReject.lines[0].returnable === 1);

// ── Return window ────────────────────────────────────────────────────────────
console.log('\n── Return window ──');
const oldOrder = await placeOrder(A, 1, addressId);
await deliver(oldOrder._id);
await Order.updateOne({ _id: oldOrder._id }, { $set: { deliveredAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });
const closed = (await publicApi('GET', `/api/orders/${oldOrder._id}/returns`, null, A)).json?.data?.eligibility;
check('past the 7-day window: not eligible', closed?.eligible === false && /window/i.test(closed.reason ?? ''), JSON.stringify(closed));
const lateCreate = await publicApi('POST', `/api/orders/${oldOrder._id}/returns`, { items: [{ index: 0, quantity: 1 }], reason: 'DAMAGED' }, A);
check('…and a request is refused (409)', lateCreate.status === 409, `status ${lateCreate.status}`);
await Order.updateOne({ _id: oldOrder._id }, { $set: { deliveredAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000) } });
const stillOpen = (await publicApi('GET', `/api/orders/${oldOrder._id}/returns`, null, A)).json?.data?.eligibility;
check('6 days after delivery it is still open', stillOpen?.eligible === true);

// ── Customer tracking ────────────────────────────────────────────────────────
console.log('\n── Customer tracking ──');
const tracking = (await publicApi('GET', `/api/orders/${orderId}/returns`, null, A)).json?.data;
const tracked = tracking?.returns?.find((r) => r._id === r2._id);
check('customer sees the refunded return', tracked?.status === 'REFUNDED');
check('…its full status history', JSON.stringify(tracked?.statusHistory?.map((e) => e.status))
  === JSON.stringify(['REQUESTED', 'APPROVED', 'PICKED_UP', 'RECEIVED', 'REFUNDED']));
check('…with the team\'s notes and no internal fields', tracked?.statusHistory?.[1]?.note === 'Pickup booked'
  && tracked.statusHistory.every((e) => !('by' in e)));
check('…and the refund', tracked?.refund?.amount === refundAmount && tracked.refund.method === 'UPI' && Boolean(tracked.refund.refundedAt));
check('…and the pickup', tracked?.pickup?.trackingNumber === 'RTN124');
const myReturns = await publicApi('GET', '/api/returns', null, A);
check('GET /api/returns lists all the customer\'s returns', myReturns.status === 200 && myReturns.json?.data?.returns?.length === 3);
const myOrder = (await publicApi('GET', `/api/orders/${orderId}`, null, A)).json?.data?.order;
check('the order shows refundedAmount and returned units', myOrder?.refundedAmount === refundAmount && myOrder.items[0].returnedQuantity === 2);

// ── Store inbox alerts ───────────────────────────────────────────────────────
console.log('\n── Store inbox alerts ──');
const { memoryTransport } = await import('../src/services/email/transport.js');
const STORE_INBOX = 'humovare.in@gmail.com';
const settle = () => new Promise((resolve) => { setTimeout(resolve, 400); });
const toStore = () => memoryTransport.outbox.filter((m) => String(m.to).toLowerCase().includes(STORE_INBOX));
await settle();

const newOrderAlerts = toStore().filter((m) => m.subject.startsWith(`New order #${order.orderNumber}`));
check('a COD order emails the store inbox once', newOrderAlerts.length === 1, `got ${newOrderAlerts.length}`);
check('…with the total, payment method and an admin link', /Cash on delivery/.test(newOrderAlerts[0]?.subject ?? '') && (newOrderAlerts[0]?.text ?? '').includes(`/orders/${orderId}`));
const returnAlerts = toStore().filter((m) => m.subject.includes(r1?.returnNumber ?? '¤'));
check('a return request emails the store inbox once', returnAlerts.length === 1, `got ${returnAlerts.length}`);
check('…with the reason, note and a link to review it', /Size too small|small/i.test(returnAlerts[0]?.text ?? '') && (returnAlerts[0]?.text ?? '').includes('Runs small') && (returnAlerts[0]?.text ?? '').includes(`/returns/${r1?._id}`));
check('admin status moves and refunds send nothing to the store inbox', toStore().every((m) => /^New order|cancelled by customer|^Return requested/.test(m.subject)), toStore().map((m) => m.subject).join(' | '));
check('the customer never receives a store alert', memoryTransport.outbox.every((m) => String(m.to).toLowerCase().includes(STORE_INBOX) || !/^New order|cancelled by customer|^Return requested/.test(m.subject)));

const toCancel = await placeOrder(A, 1, addressId);
const cancelRes = await publicApi('POST', `/api/orders/${toCancel?._id}/cancel`, { reason: 'Ordered by mistake' }, A);
await settle();
check('customer cancels a fresh order', cancelRes.status === 200, `status=${cancelRes.status}`);
const cancelAlerts = toStore().filter((m) => m.subject === `Order #${toCancel?.orderNumber} cancelled by customer`);
check('a customer cancel emails the store inbox once', cancelAlerts.length === 1, `got ${cancelAlerts.length}`);
check('…and the new-order alert for it went too', toStore().filter((m) => m.subject.startsWith(`New order #${toCancel?.orderNumber}`)).length === 1);

const replay = await publicApi('POST', `/api/orders/${toCancel?._id}/cancel`, { reason: 'again' }, A);
await settle();
check('cancelling again is refused and sends no second alert', replay.status === 409 && toStore().filter((m) => m.subject.includes(`#${toCancel?.orderNumber} cancelled`)).length === 1);

// ── Summary ──────────────────────────────────────────────────────────────────
server.close();
await disconnectDB();
await mongo.stop();

console.log(`\n${'='.repeat(50)}`);
console.log(`PASSED: ${pass}   FAILED: ${fail}`);
if (failures.length) {
  console.log('\nFailures:');
  failures.forEach((f) => console.log(`  - ${f}`));
}
console.log('='.repeat(50));
process.exit(fail === 0 ? 0 : 1);
