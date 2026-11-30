const ads = require('./_google-ads');
exports.handler = async event => {
  if (event.httpMethod !== 'GET') return ads.json(405, { error: 'Method not allowed' });
  if (!ads.configured()) return ads.json(503, { error: 'Google Ads server setup is incomplete.' });
  const redirect = status => ({ statusCode: 302, headers: { Location: ads.config().origin + '/crm/settings?adsConnection=' + status, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': 'brushline_ads_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure' }, body: '' });
  try {
    const { state, code, error } = event.queryStringParameters || {};
    const cookie = String(event.headers?.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('brushline_ads_state='))?.split('=')[1];
    if (!/^[a-f0-9]{64}$/.test(state || '') || state !== cookie) return redirect('invalid');
    const store = ads.store(), saved = await store.getWithMetadata('oauth/' + state, { type: 'json' });
    if (!saved || saved.data.used || saved.data.expires < Date.now()) return redirect('expired');
    if (!(await store.setJSON('oauth/' + state, { ...saved.data, used: true }, { onlyIfMatch: saved.etag })).modified) return redirect('expired');
    if (error || !code) return redirect('cancelled');
    const tokens = await ads.tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: ads.config().redirectUri, code_verifier: ads.decrypt(saved.data.verifier).value });
    if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(ads.SCOPE)) return redirect('permissions');
    let customer;
    try { customer = await ads.account(tokens.access_token); } catch { return redirect('account_access'); }
    const result = await store.setJSON('connection', { customerId: String(customer.id), accountName: customer.descriptiveName || 'Brushline', timeZone: customer.timeZone, connectedAt: new Date().toISOString(), autoSync: false, tokens: ads.encrypt({ refreshToken: tokens.refresh_token }) }, saved.data.connectionEtag ? { onlyIfMatch: saved.data.connectionEtag } : { onlyIfNew: true });
    return redirect(result.modified ? 'connected' : 'changed');
  } catch { return redirect('failed'); }
};
