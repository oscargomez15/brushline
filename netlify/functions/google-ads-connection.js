const crypto = require('node:crypto');
const ads = require('./_google-ads');
exports.handler = async (event, context) => {
  if (!ads.owner(context)) return ads.json(403, { error: 'Sign in as the CRM owner to manage Google Ads.' });
  if (!['GET', 'POST'].includes(event.httpMethod)) return ads.json(405, { error: 'Method not allowed' });
  try {
    if (event.httpMethod === 'GET') {
      const configured = ads.configured(), connection = configured ? await ads.store().get('connection', { type: 'json' }) : null;
      const status = configured ? await ads.store().get('sync-status', { type: 'json' }) : null;
      return ads.json(200, { configured, connected: Boolean(connection?.tokens && connection.customerId === ads.config().customerId), customerId: configured ? ads.config().customerId : null, accountName: connection?.accountName, connectedAt: connection?.connectedAt, autoSync: Boolean(connection?.autoSync), status });
    }
    if (!ads.configured()) return ads.json(503, { error: 'Google Ads server setup is incomplete.' });
    if (!ads.sameSite(event)) return ads.json(403, { error: 'Invalid request origin' });
    const { action, enabled } = JSON.parse(event.body || '{}'), store = ads.store();
    const saved = await store.getWithMetadata('connection', { type: 'json' });
    if (action === 'automatic') {
      if (!saved?.data.tokens || typeof enabled !== 'boolean') return ads.json(400, { error: 'Connect Google Ads first.' });
      const status = await store.get('sync-status', { type: 'json' });
      if (enabled && (!status?.lastSuccessAt || status.lastSuccessAt < saved.data.connectedAt)) return ads.json(400, { error: 'Run a successful manual import before enabling automatic importing.' });
      const result = await store.setJSON('connection', { ...saved.data, autoSync: enabled }, { onlyIfMatch: saved.etag });
      return ads.json(result.modified ? 200 : 409, result.modified ? { ok: true } : { error: 'Connection changed. Refresh and retry.' });
    }
    if (action === 'disconnect') {
      // Disable first; an overlapping sync checks this connection before each lead write.
      if (saved) {
        const result = await store.setJSON('connection', { customerId: saved.data.customerId, autoSync: false, disconnectedAt: new Date().toISOString() }, { onlyIfMatch: saved.etag });
        if (!result.modified) return ads.json(409, { error: 'Connection changed. Refresh and retry.' });
        if (saved.data.tokens) {
          const response = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: ads.decrypt(saved.data.tokens).refreshToken }), signal: AbortSignal.timeout(12000) });
          if (!response.ok && response.status !== 400) return ads.json(200, { disconnected: true, warning: 'Sync stopped. Remove this app from your Google account permissions to finish revoking access.' });
        }
      }
      return ads.json(200, { disconnected: true });
    }
    if (action !== 'connect') return ads.json(400, { error: 'Invalid action' });
    const state = crypto.randomBytes(32).toString('hex'), verifier = crypto.randomBytes(32).toString('base64url');
    await store.setJSON('oauth/' + state, { expires: Date.now() + 600000, used: false, connectionEtag: saved?.etag || null, verifier: ads.encrypt({ value: verifier }) });
    const c = ads.config(), url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, response_type: 'code', scope: ads.SCOPE, access_type: 'offline', prompt: 'consent', state, code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }).toString();
    return { ...ads.json(200, { url: url.href }), headers: { ...ads.json(200, {}).headers, 'Set-Cookie': `brushline_ads_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure` } };
  } catch { return ads.json(500, { error: 'Google Ads connection could not be updated. Please retry.' }); }
};
