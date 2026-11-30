const ads = require('./_google-ads');
const { getLeadsStore, safeStr } = require('./_leads');

function googleDateToISO(value, timeZone) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value || '')) throw Error('Google returned an invalid lead date.');
  const wall = Date.parse(value.replace(' ', 'T') + 'Z');
  let instant = wall;
  for (let i = 0; i < 3; i++) {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(new Date(instant)).find(p => p.type === 'timeZoneName').value;
    const m = part.match(/GMT([+-])(\d{2}):(\d{2})/);
    const offset = m ? (m[1] === '+' ? 1 : -1) * (Number(m[2]) * 60 + Number(m[3])) * 60000 : 0;
    instant = wall - offset;
  }
  return new Date(instant).toISOString();
}
function mergeLead(existing, google, customerId, timeZone, conversations = [], now = new Date().toISOString()) {
  if (existing?.deletedAt) return existing;
  const id = String(google.id);
  if (!/^\d+$/.test(id)) throw Error('Invalid Google lead identifier.');
  const contact = google.contactDetails || {};
  const imported = {
    id: `lead_google_lsa_${customerId}_${id}`, createdAt: googleDateToISO(google.creationDateTime, timeZone), updatedAt: now,
    status: 'new', source: 'Google LSA', fullName: safeStr(contact.consumerName, 140) || 'Google LSA inquiry',
    phone: safeStr(contact.phoneNumber, 60), phoneExtension: safeStr(contact.phoneNumberExtension, 10), email: '', address: '',
    service: safeStr(google.serviceId || google.categoryId, 200).replace(/^xcat:service_area_business_/, '').replace(/_/g, ' ') || 'Local service inquiry',
    projectDetails: safeStr(google.note?.description, 3000), serviceAreaStatus: 'unknown',
    preferredContact: google.leadType === 'PHONE_CALL' ? 'Phone' : google.leadType === 'MESSAGE' ? 'Google message' : '',
  };
  // Keep CRM edits and status. Google-owned data stays in its own namespace.
  return { ...imported, ...existing, updatedAt: now, googleLsa: {
    customerId, id, campaign: safeStr(google.campaign, 200), serviceId: safeStr(google.serviceId, 200), categoryId: safeStr(google.categoryId, 200),
    status: google.leadStatus, type: google.leadType, charged: Boolean(google.leadCharged), creditState: google.creditDetails?.creditState || 'UNSPECIFIED',
    contact: { name: imported.fullName, phone: imported.phone, extension: imported.phoneExtension },
    note: imported.projectDetails, creationDateTime: google.creationDateTime, timeZone, syncedAt: now,
    conversations: conversations.slice(-80).map(c => ({ id: safeStr(c.id, 80), channel: safeStr(c.conversationChannel, 50), participant: safeStr(c.participantType, 50), occurredAt: c.eventDateTime ? googleDateToISO(c.eventDateTime, timeZone) : null, text: safeStr(c.messageDetails?.text, 3000), callDurationSeconds: Math.round(Number(c.phoneCallDetails?.callDurationMillis || 0) / 1000) })),
  } };
}
async function upsertLead(store, google, connection, conversations) {
  const key = `lead_google_lsa_${connection.customerId}_${google.id}`;
  for (let tries = 0; tries < 3; tries++) {
    const previous = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
    if (previous?.data.deletedAt) return 'skipped';
    const merged = mergeLead(previous?.data, google, connection.customerId, connection.timeZone, conversations);
    const result = await store.setJSON(key, merged, previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true });
    if (result.modified) return previous ? 'updated' : 'created';
  }
  throw Error('A lead changed during import. Retry sync to finish safely.');
}
async function fetchLeads(access, now = Date.now()) {
  const since = new Date(now - 90 * 86400000).toISOString().slice(0, 10);
  const rows = await ads.search(access, `SELECT local_services_lead.id, local_services_lead.campaign, local_services_lead.contact_details, local_services_lead.creation_date_time, local_services_lead.category_id, local_services_lead.service_id, local_services_lead.lead_type, local_services_lead.lead_status, local_services_lead.lead_charged, local_services_lead.credit_details.credit_state, local_services_lead.note.description FROM local_services_lead WHERE local_services_lead.creation_date_time >= '${since}' ORDER BY local_services_lead.creation_date_time DESC`);
  return { since, leads: rows.map(r => r.localServicesLead).filter(Boolean) };
}
async function sync({ preview = false, scheduled = false } = {}) {
  const store = ads.store(), snapshot = await store.getWithMetadata('connection', { type: 'json' });
  const connection = snapshot?.data;
  if (!connection?.tokens || connection.customerId !== ads.config().customerId) throw Error('Connect Google Ads before importing leads.');
  if (scheduled && !connection.autoSync) return { skipped: true };
  const lock = await store.getWithMetadata('sync-lock', { type: 'json' });
  if (lock?.data.expires > Date.now()) throw Error('A sync is already running. Please retry shortly.');
  const claimed = await store.setJSON('sync-lock', { expires: Date.now() + 180000 }, lock ? { onlyIfMatch: lock.etag } : { onlyIfNew: true });
  if (!claimed.modified) throw Error('A sync is already running. Please retry shortly.');
  try {
    const access = await ads.accessToken(connection), { since, leads } = await fetchLeads(access);
    if (preview) return { total: leads.length, since, sample: leads.slice(0, 5).map(lead => { const mapped = mergeLead(null, lead, connection.customerId, connection.timeZone); return { fullName: mapped.fullName, service: mapped.service, createdAt: mapped.createdAt, type: mapped.googleLsa.type }; }) };
    let rows = [];
    if (leads.length) rows = await ads.search(access, `SELECT local_services_lead_conversation.id, local_services_lead_conversation.lead, local_services_lead_conversation.conversation_channel, local_services_lead_conversation.participant_type, local_services_lead_conversation.event_date_time, local_services_lead_conversation.message_details.text, local_services_lead_conversation.phone_call_details.call_duration_millis FROM local_services_lead_conversation WHERE local_services_lead.creation_date_time >= '${since}' ORDER BY local_services_lead_conversation.event_date_time ASC`);
    const byLead = new Map();
    for (const row of rows) { const c = row.localServicesLeadConversation; if (!c) continue; const id = c.lead?.split('/').pop(); if (!byLead.has(id)) byLead.set(id, []); byLead.get(id).push(c); }
    const leadsStore = getLeadsStore(), result = { created: 0, updated: 0, skipped: 0, total: leads.length, since };
    for (let i = 0; i < leads.length; i += 8) {
      const current = await store.getWithMetadata('connection', { type: 'json' });
      if (current?.etag !== snapshot.etag) throw Error('The Google connection changed. Sync stopped; retry after reconnecting.');
      const outcomes = await Promise.all(leads.slice(i, i + 8).map(lead => upsertLead(leadsStore, lead, connection, byLead.get(String(lead.id)) || [])));
      for (const outcome of outcomes) result[outcome]++;
    }
    await store.setJSON('sync-status', { ...result, lastSuccessAt: new Date().toISOString(), error: null });
    return result;
  } catch (error) {
    if (!preview) { const prior = await store.get('sync-status', { type: 'json' }); await store.setJSON('sync-status', { ...prior, lastAttemptAt: new Date().toISOString(), error: error.message }); }
    throw error;
  } finally { await store.setJSON('sync-lock', { expires: 0 }, { onlyIfMatch: claimed.etag }); }
}
module.exports = { googleDateToISO, mergeLead, upsertLead, fetchLeads, sync };
