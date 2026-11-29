const { getStore } = require('@netlify/blobs');
const { getQuoteNumber } = require('./_quote-number');
const { normalizeCostPlan, calculateJobCosts } = require('../../src/utils/jobCosts');
const json = (statusCode, data) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(data) });

exports.handler = async (event, context) => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return json(405, { error: 'Method not allowed' });
  const user = context?.clientContext?.user;
  if (!user) return json(401, { error: 'Please log in to access job costs.' });
  let body = {};
  if (event.httpMethod === 'POST') {
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Invalid JSON' }); }
  }
  const id = event.httpMethod === 'GET' ? event.queryStringParameters?.id : body?.id;
  if (typeof id !== 'string' || !id.trim() || id.length > 200) return json(400, { error: 'A valid estimate ID is required.' });
  try {
    const { NETLIFY_SITE_ID: siteID, NETLIFY_AUTH_TOKEN: token } = process.env;
    if (!siteID || !token) return json(503, { error: 'Job cost storage is unavailable.' });
    const quote = await getStore('quotes', { siteID, token }).get(id, { type: 'json', consistency: 'strong' });
    if (!quote) return json(404, { error: 'Estimate not found.' });
    // Costs are kept outside quotes, indexes, invoices, PDFs, and customer-facing APIs.
    const store = getStore('quote_job_costs', { siteID, token });
    const current = await store.getWithMetadata(id, { type: 'json', consistency: 'strong' });
    const quoteInfo = { id: quote.id, quoteNumber: getQuoteNumber(quote), clientName: quote.clientName, grandTotal: Number(quote.grandTotal), status: quote.status, documentType: quote.documentType };
    if (!Number.isFinite(quoteInfo.grandTotal) || quoteInfo.grandTotal < 0) return json(422, { error: 'The estimate needs a valid price before costs can be planned.' });
    if (event.httpMethod === 'GET') return json(200, { quote: quoteInfo, plan: current?.data.plan || null, revision: current?.data.revision || 0, updatedAt: current?.data.updatedAt || null });
    let plan;
    try { plan = normalizeCostPlan(body.plan); } catch (error) { return json(400, { error: error.message }); }
    if ((plan.salesTax || 0) > quoteInfo.grandTotal) return json(400, { error: 'Included sales tax cannot exceed the estimate total.' });
    if (!Number.isInteger(body.revision) || body.revision !== (current?.data.revision || 0)) return json(409, { error: 'This cost plan changed in another session. Reload the saved plan before saving again.' });
    const saved = { plan, revision: body.revision + 1, updatedAt: new Date().toISOString(), updatedBy: user.sub };
    const result = await store.setJSON(id, saved, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (!result.modified) return json(409, { error: 'This cost plan changed in another session. Reload the saved plan before saving again.' });
    return json(200, { quote: quoteInfo, plan, revision: saved.revision, updatedAt: saved.updatedAt, summary: calculateJobCosts(plan, quoteInfo.grandTotal) });
  } catch (error) {
    console.error('quote-job-costs failed', error);
    return json(500, { error: 'Unable to access job costs. Please try again.' });
  }
};
