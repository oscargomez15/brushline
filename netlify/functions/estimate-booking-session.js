const calendar = require('./_google-calendar');
exports.handler = async event => {
  if (event.httpMethod !== 'POST') return calendar.json(405, { error: 'Method not allowed' });
  if (!calendar.sameSite(event)) return calendar.json(403, { error: 'Invalid request origin' });
  try {
    const connection = calendar.configured() && await calendar.store().get('connection', { type: 'json' });
    if (!connection) return calendar.json(503, { error: 'Online booking is unavailable. Request a call instead.' });
    return calendar.json(200, { bookingToken: calendar.issueBookingToken() });
  } catch { return calendar.json(503, { error: 'Online booking is unavailable. Request a call instead.' }); }
};
