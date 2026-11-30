const crypto = require('node:crypto');
const { getStore } = require('@netlify/blobs');
const { POLICY } = require('./_appointment-policy');

const SCOPE = 'https://www.googleapis.com/auth/adwords';
const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
function config() {
  const key = process.env.GOOGLE_ADS_ENCRYPTION_KEY || '';
  const customerId = (process.env.GOOGLE_ADS_CUSTOMER_ID || '').replace(/[\s-]/g, '');
  const origin = process.env.GOOGLE_ADS_SITE_URL || 'https://brushlineservices.com';
  if (!/^[a-f0-9]{64}$/i.test(key) || !/^\d{10}$/.test(customerId) || !process.env.GOOGLE_ADS_CLIENT_ID || !process.env.GOOGLE_ADS_CLIENT_SECRET || new URL(origin).protocol !== 'https:') throw Error('Google Ads server setup is incomplete.');
  const loginCustomerId = (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '').replace(/[\s-]/g, '');
  if (loginCustomerId && !/^\d{10}$/.test(loginCustomerId)) throw Error('Google Ads manager account configuration is invalid.');
  return { key: Buffer.from(key, 'hex'), customerId, loginCustomerId, origin: new URL(origin).origin, clientId: process.env.GOOGLE_ADS_CLIENT_ID, clientSecret: process.env.GOOGLE_ADS_CLIENT_SECRET, redirectUri: new URL('/.netlify/functions/google-ads-callback', origin).href };
}
function configured() { try { config(); return true; } catch { return false; } }
const owner = context => Boolean(context?.clientContext?.user?.email && context.clientContext.user.email.toLowerCase() === (process.env.GOOGLE_ADS_OWNER_EMAIL || POLICY.calendarId).toLowerCase());
const store = () => getStore({ name: 'google_ads_private', siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_AUTH_TOKEN, consistency: 'strong' });
function sameSite(event) { try { return new URL(event.headers?.origin || '').origin === config().origin; } catch { return false; } }
function encrypt(value) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', config().key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decrypt(value) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', config().key, Buffer.from(value.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString());
}
async function tokenRequest(params) {
  const c = config();
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }), signal: AbortSignal.timeout(12000) });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw Error('Google authorization expired or was denied. Reconnect Google Ads.');
  return data;
}
async function accessToken(connection) { return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: decrypt(connection.tokens).refreshToken })).access_token; }
function apiError(data) {
  const codes = (data?.error?.details || []).flatMap(detail => (detail.errors || []).flatMap(e => Object.values(e.errorCode || {})));
  if (codes.includes('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION')) return 'Google Cloud needs Explorer or higher access to import live leads.';
  if (codes.some(code => ['USER_PERMISSION_DENIED', 'CUSTOMER_NOT_FOUND', 'CUSTOMER_NOT_ENABLED'].includes(code))) return 'This Google login cannot access the configured advertising account. Check account access and reconnect.';
  if (codes.includes('RESOURCE_EXHAUSTED') || data?.error?.code === 429) return 'Google rate limit reached. Try syncing again later.';
  return 'Google Ads could not return lead data. Check account access and API configuration, then retry.';
}
async function search(access, query) {
  const c = config(), rows = [];
  let pageToken;
  do {
    const response = await fetch(`https://googleads.googleapis.com/v26/customers/${c.customerId}/googleAds:search`, { method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json', ...(c.loginCustomerId ? { 'login-customer-id': c.loginCustomerId } : {}) }, body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }), signal: AbortSignal.timeout(15000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(apiError(result));
    rows.push(...(result.results || []));
    if (rows.length > 2000) throw Error('This import exceeds 2,000 records. A smaller import window is needed.');
    pageToken = result.nextPageToken;
  } while (pageToken);
  return rows;
}
async function account(access) {
  const rows = await search(access, 'SELECT customer.id, customer.descriptive_name, customer.time_zone FROM customer LIMIT 1');
  const customer = rows[0]?.customer;
  if (String(customer?.id) !== config().customerId || !customer.timeZone) throw Error('The configured Google Ads account could not be verified.');
  return customer;
}
module.exports = { SCOPE, json, config, configured, owner, sameSite, store, encrypt, decrypt, tokenRequest, accessToken, search, account, apiError };
