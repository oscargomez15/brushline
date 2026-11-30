const ads = require('./_google-ads');
const { sync } = require('./_google-ads-leads');
exports.handler = async () => {
  if (!ads.configured()) return { statusCode: 200, body: 'Google Ads not configured' };
  const connection = await ads.store().get('connection', { type: 'json' });
  if (!connection?.tokens || !connection.autoSync) return { statusCode: 200, body: 'Automatic sync is off' };
  try { await sync({ scheduled: true }); return { statusCode: 200, body: 'Lead sync complete' }; }
  catch { return { statusCode: 500, body: 'Lead sync needs attention. Check CRM Settings.' }; }
};
