const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), crypto = require('node:crypto');
const ads = require('../netlify/functions/_google-ads');
const { googleDateToISO, mergeLead, upsertLead } = require('../netlify/functions/_google-ads-leads');
const google = { id: '9007199254740999', creationDateTime: '2026-11-29 10:30:00', contactDetails: { consumerName: 'Test Customer', phoneNumber: '+12395550100', phoneNumberExtension: '013' }, serviceId: 'interior_painting', leadStatus: 'NEW', leadType: 'PHONE_CALL', leadCharged: true };
function memoryStore() {
  const values = new Map(); let version = 0;
  return { values, get: async key => values.get(key)?.data || null, getWithMetadata: async key => values.get(key) || null,
    setJSON: async (key, data, options = {}) => { const old = values.get(key); if ((options.onlyIfNew && old) || (options.onlyIfMatch && options.onlyIfMatch !== old?.etag)) return { modified: false }; const etag = String(++version); values.set(key, { data: JSON.parse(JSON.stringify(data)), etag }); return { modified: true, etag }; } };
}
function handler(file, overrides, extra = {}) {
  const sandbox = { exports: {}, console, URL, URLSearchParams, Buffer, AbortSignal, Date, process, ...extra, require: name => overrides[name] || require(name) };
  vm.runInNewContext(fs.readFileSync(`netlify/functions/${file}.js`, 'utf8'), sandbox);
  return sandbox.exports.handler;
}
test('Google dates respect account timezone and DST', () => {
  assert.equal(googleDateToISO('2026-11-29 10:30:00', 'America/New_York'), '2026-11-29T15:30:00.000Z');
  assert.equal(googleDateToISO('2026-07-10 10:30:00', 'America/New_York'), '2026-07-10T14:30:00.000Z');
  assert.throws(() => googleDateToISO('not a date', 'America/New_York'));
});
test('lead mapping preserves phone extensions, CRM notes, status, and deleted records', () => {
  const mapped = mergeLead(null, google, '1063728437', 'America/New_York');
  assert.equal(mapped.id, 'lead_google_lsa_1063728437_9007199254740999');
  assert.equal(mapped.phoneExtension, '013');
  assert.equal(mapped.source, 'Google LSA');
  const old = { ...mapped, status: 'contacted', projectDetails: 'Owner notes', fullName: 'Corrected name' };
  const updated = mergeLead(old, { ...google, leadStatus: 'BOOKED' }, '1063728437', 'America/New_York');
  assert.equal(updated.status, 'contacted'); assert.equal(updated.projectDetails, 'Owner notes'); assert.equal(updated.fullName, 'Corrected name'); assert.equal(updated.googleLsa.status, 'BOOKED');
  const deleted = { ...old, deletedAt: 'today' }; assert.equal(mergeLead(deleted, google), deleted);
});
test('repeated imports deduplicate, retain deletions, and retry a concurrent edit', async () => {
  const store = memoryStore(), c = { customerId: '1063728437', timeZone: 'America/New_York' };
  assert.equal(await upsertLead(store, google, c, []), 'created');
  assert.equal(await upsertLead(store, google, c, []), 'updated'); assert.equal(store.values.size, 1);
  const key = [...store.values.keys()][0], original = store.setJSON;
  let conflict = true;
  store.setJSON = async (k, data, options) => { if (conflict) { conflict = false; await original(k, { ...(await store.get(k)), deletedAt: 'today' }); return { modified: false }; } return original(k, data, options); };
  assert.equal(await upsertLead(store, google, c, []), 'skipped'); assert.equal((await store.get(key)).deletedAt, 'today');
});
test('refresh credentials are authenticated-encrypted and tampering is rejected', () => {
  process.env.GOOGLE_ADS_CLIENT_ID = 'test'; process.env.GOOGLE_ADS_CLIENT_SECRET = 'test'; process.env.GOOGLE_ADS_CUSTOMER_ID = '106 372 8437'; process.env.GOOGLE_ADS_ENCRYPTION_KEY = 'a'.repeat(64);
  const cipher = ads.encrypt({ refreshToken: 'sensitive-test-token' });
  assert.equal(JSON.stringify(cipher).includes('sensitive-test-token'), false);
  assert.equal(ads.decrypt(cipher).refreshToken, 'sensitive-test-token');
  assert.throws(() => ads.decrypt({ ...cipher, tag: Buffer.alloc(16).toString('base64') }));
});
test('connection endpoints enforce owner and origin, hide secrets, and require manual sync before automatic', async () => {
  const store = memoryStore(); await store.setJSON('connection', { customerId: '1063728437', connectedAt: '2026-11-29T10:00:00Z', tokens: { hidden: 'secret' } });
  const mock = { ...ads, owner: c => Boolean(c?.owner), configured: () => true, sameSite: e => e.headers?.origin === 'https://brushlineservices.com', store: () => store };
  const run = handler('google-ads-connection', { './_google-ads': mock });
  assert.equal((await run({ httpMethod: 'GET' }, {})).statusCode, 403);
  const status = await run({ httpMethod: 'GET' }, { owner: true }); assert.equal(status.body.includes('secret'), false);
  assert.equal((await run({ httpMethod: 'POST', body: '{"action":"connect"}' }, { owner: true })).statusCode, 403);
  const event = { httpMethod: 'POST', headers: { origin: 'https://brushlineservices.com' }, body: '{"action":"automatic","enabled":true}' };
  assert.equal((await run(event, { owner: true })).statusCode, 400);
  await store.setJSON('sync-status', { lastSuccessAt: '2026-11-29T11:00:00Z' }); assert.equal((await run(event, { owner: true })).statusCode, 200);
  event.body = '{"action":"connect"}'; const connected = await run(event, { owner: true }); const url = new URL(JSON.parse(connected.body).url);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256'); assert.ok(url.searchParams.get('code_challenge')); assert.match(connected.headers['Set-Cookie'], /HttpOnly; SameSite=Lax/);
});
test('callback requires matching cookie, consumes state once and starts with auto import off', async () => {
  const store = memoryStore(), state = 'b'.repeat(64); let exchanged = 0;
  const mock = { ...ads, configured: () => true, store: () => store, tokenRequest: async params => { assert.equal(params.code_verifier, 'verifier'); exchanged++; return { access_token: 'test', refresh_token: 'refresh', scope: ads.SCOPE }; }, account: async () => ({ id: '1063728437', descriptiveName: 'Brushline', timeZone: 'America/New_York' }) };
  await store.setJSON('oauth/' + state, { expires: Date.now() + 10000, verifier: ads.encrypt({ value: 'verifier' }) });
  const run = handler('google-ads-callback', { './_google-ads': mock });
  const event = { httpMethod: 'GET', queryStringParameters: { state, code: 'code' }, headers: {} };
  assert.match((await run(event)).headers.Location, /invalid$/); assert.equal(exchanged, 0);
  event.headers.cookie = 'brushline_ads_state=' + state;
  assert.match((await run(event)).headers.Location, /connected$/);
  assert.equal((await store.get('connection')).autoSync, false);
  assert.match((await run(event)).headers.Location, /expired$/); assert.equal(exchanged, 1);
});
test('account access errors are actionable without exposing raw Google responses', () => {
  const data = { error: { message: 'sensitive diagnostic', details: [{ errors: [{ errorCode: { authorizationError: 'CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION' } }] }] } };
  assert.match(ads.apiError(data), /Explorer/); assert.equal(ads.apiError(data).includes('sensitive'), false);
});
