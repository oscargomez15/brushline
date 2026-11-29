const { getStore } = require('@netlify/blobs');
const { getQuoteNumber } = require('./_quote-number');
const { pipelineStage, validatePipeline } = require('../../src/utils/estimatePipeline');
const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });

async function readAll(store) {
  const { blobs } = await store.list();
  const rows = [];
  for (let i = 0; i < blobs.length; i += 25) {
    rows.push(...await Promise.all(blobs.slice(i, i + 25).map(async blob => ({ key: blob.key, data: await store.get(blob.key, { type: 'json', consistency: 'strong' }) }))));
  }
  return rows.filter(row => row.data);
}
function card(quote, plan = {}, followUp) {
  return {
    id: quote.id, quoteNumber: getQuoteNumber(quote), clientName: quote.clientName || 'Unnamed customer',
    projectAddress: quote.projectAddress || '', jobType: quote.jobType || '', status: quote.status,
    grandTotal: Number(quote.grandTotal) || 0, createdAt: quote.createdAt,
    stage: pipelineStage(quote, plan, followUp), revision: plan.revision || 0,
    nextAction: plan.nextAction || '', followUpDate: plan.followUpDate || '', notes: plan.notes || '',
    lostReason: plan.lostReason || '', updatedAt: plan.updatedAt || null,
  };
}
exports.handler = async (event, context) => {
  if (!context?.clientContext?.user) return json(401, { error: 'Please log in to access the pipeline.' });
  if (!['GET', 'POST'].includes(event.httpMethod)) return json(405, { error: 'Method not allowed' });
  try {
    const options = { siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_AUTH_TOKEN };
    if (!options.siteID || !options.token) return json(503, { error: 'Pipeline storage is unavailable.' });
    const plans = getStore('estimate_pipeline', options);
    const followUps = getStore('quote_follow_up_settings', options);
    if (event.httpMethod === 'GET') {
      const [quotes, saved, follow] = await Promise.all([readAll(getStore('quotes_index', options)), readAll(plans), readAll(followUps)]);
      const savedById = new Map(saved.map(row => [row.key, row.data]));
      const followById = new Map(follow.map(row => [row.key, row.data]));
      const items = quotes.filter(({ data }) => data.id && !data.parentQuoteId && data.documentType !== 'change_order').map(({ data }) => card(data, savedById.get(data.id), followById.get(data.id)));
      items.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) || a.id.localeCompare(b.id));
      return json(200, { items });
    }
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Invalid JSON' }); }
    if (typeof body?.id !== 'string' || !body.id.trim() || body.id.length > 200 || !Number.isInteger(body.revision) || body.revision < 0) return json(400, { error: 'A valid estimate ID and revision are required.' });
    let fields;
    try { fields = validatePipeline(body); } catch (error) { return json(400, { error: error.message }); }
    const quote = await getStore('quotes', options).get(body.id, { type: 'json', consistency: 'strong' });
    if (!quote) return json(404, { error: 'Estimate not found.' });
    if (quote.parentQuoteId || quote.documentType === 'change_order') return json(400, { error: 'Manage the original job in the pipeline. Change orders are separate estimates.' });
    const approved = String(quote.status).toLowerCase() === 'approved';
    if (fields.stage === 'won' && !approved) return json(409, { error: 'The customer must formally approve this estimate before it can be marked Approved / Won.' });
    if (approved && fields.stage !== 'won') return json(409, { error: 'This estimate is formally approved. Refresh the board to see it in Approved / Won.' });
    const previous = await plans.getWithMetadata(body.id, { type: 'json', consistency: 'strong' });
    if (body.revision !== (previous?.data.revision || 0)) return json(409, { error: 'Another session updated this job. Refresh the board before trying again.' });
    const follow = await followUps.get(body.id, { type: 'json', consistency: 'strong' });
    const now = new Date().toISOString();
    const saved = { ...fields, revision: body.revision + 1, updatedAt: now, updatedBy: context.clientContext.user.sub,
      history: [...(previous?.data.history || []).slice(-49), { from: pipelineStage(quote, previous?.data, follow), to: fields.stage, at: now, by: context.clientContext.user.sub }],
    };
    const result = await plans.setJSON(body.id, saved, previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true });
    if (!result.modified) return json(409, { error: 'Another session updated this job. Refresh the board before trying again.' });
    // Pipeline changes never approve a quote, modify pricing, or send customer messages.
    return json(200, { item: card(quote, saved, follow) });
  } catch (error) {
    console.error('estimate-pipeline failed', error);
    return json(500, { error: 'Unable to load or save the pipeline. Please try again.' });
  }
};
