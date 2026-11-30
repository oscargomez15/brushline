const ads = require('./_google-ads');
const { sync } = require('./_google-ads-leads');
exports.handler = async (event, context) => {
  if (event.httpMethod !== 'POST') return ads.json(405, { error: 'Method not allowed' });
  if (!ads.owner(context)) return ads.json(403, { error: 'Sign in as the CRM owner to import leads.' });
  if (!ads.configured()) return ads.json(503, { error: 'Google Ads server setup is incomplete.' });
  if (!ads.sameSite(event)) return ads.json(403, { error: 'Invalid request origin' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return ads.json(400, { error: 'Invalid JSON' }); }
  if (!['preview', 'sync'].includes(body.action)) return ads.json(400, { error: 'Invalid action' });
  try { return ads.json(200, await sync({ preview: body.action === 'preview' })); }
  catch (error) { return ads.json(502, { error: error.message }); }
};
