const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { normalizeCostPlan, calculateJobCosts } = require('../src/utils/jobCosts');
const plan = () => ({ labor: [{ description: 'Painter', hours: 40, hourlyCost: 40 }], materials: 700, subcontractors: 300, otherCosts: 150, salesTax: 0, notes: 'Includes prep and cleanup', reviewed: true });

test('planned gross profit includes labor and all direct costs, excluding collected tax', () => {
  const normalized = normalizeCostPlan({ ...plan(), salesTax: '250.00' });
  assert.deepEqual(calculateJobCosts(normalized, 5250), { labor: 1600, totalCosts: 2750, revenue: 5000, profit: 2250, margin: 45 });
});
test('incomplete plans cannot appear as profitable and intentional zero costs can be reviewed', () => {
  assert.equal(calculateJobCosts({ ...plan(), reviewed: false }, 5000).profit, null);
  assert.throws(() => normalizeCostPlan({ ...plan(), materials: '' }), /every cost category/);
  assert.equal(calculateJobCosts({ ...plan(), materials: '', reviewed: true }, 5000).profit, null);
  assert.equal(calculateJobCosts(normalizeCostPlan({ ...plan(), labor: [], materials: 0, subcontractors: 0, otherCosts: 0 }), 100).margin, 100);
});
test('losses and zero revenue are handled without invalid percentages', () => {
  assert.equal(calculateJobCosts(plan(), 2000).profit, -750);
  assert.equal(calculateJobCosts(plan(), 2000).margin, -37.5);
  assert.equal(calculateJobCosts(plan(), 0).margin, null);
});
test('rejects unsafe amounts, invalid rows, excessive precision and oversized notes', () => {
  for (const materials of [-1, Infinity, NaN, {}, true, '1e3', 'oops', 1.234, 10000001]) assert.throws(() => normalizeCostPlan({ ...plan(), materials }));
  assert.throws(() => normalizeCostPlan({ ...plan(), labor: [null] }));
  assert.throws(() => normalizeCostPlan({ ...plan(), notes: 'a'.repeat(5001) }));
});

function endpoint() {
  const quote = { id: 'q1', quoteNumber: 'Q1', grandTotal: 5000, clientName: 'Test Client', status: 'approved', viewToken: 'private-token' };
  const writes = [];
  let record = null, failCompare = false;
  const store = {
    getWithMetadata: async () => record,
    setJSON: async (id, data, condition) => {
      if (failCompare) return { modified: false };
      assert.deepEqual(JSON.parse(JSON.stringify(condition)), record ? { onlyIfMatch: record.etag } : { onlyIfNew: true });
      writes.push({ id, data }); record = { data, etag: String(data.revision) }; return { modified: true };
    },
  };
  const sandbox = { exports: {}, console, process: { env: { NETLIFY_SITE_ID: 'test', NETLIFY_AUTH_TOKEN: 'test' } }, require: name => {
    if (name === '@netlify/blobs') return { getStore: name => {
      if (name === 'quotes') return { get: async id => id === 'q1' ? quote : null };
      assert.equal(name, 'quote_job_costs'); return store;
    } };
    if (name === './_quote-number') return { getQuoteNumber: q => q.quoteNumber };
    return require('../src/utils/jobCosts');
  } };
  vm.runInNewContext(fs.readFileSync('netlify/functions/quote-job-costs.js', 'utf8'), sandbox);
  return { quote, writes, conflict: () => { failCompare = true; }, call: async (method = 'GET', body, auth = true, id = 'q1') => {
    const result = await sandbox.exports.handler({ httpMethod: method, queryStringParameters: { id }, body: body === undefined ? undefined : JSON.stringify(body) }, auth ? { clientContext: { user: { sub: 'owner' } } } : {});
    return { status: result.statusCode, data: JSON.parse(result.body), headers: result.headers };
  } };
}
test('cost plans require login for reads and writes, and unknown quotes cannot get plans', async () => {
  const api = endpoint();
  assert.equal((await api.call('GET', undefined, false)).status, 401);
  assert.equal((await api.call('POST', { id: 'q1', revision: 0, plan: plan() }, false)).status, 401);
  assert.equal((await api.call('GET', undefined, true, 'missing')).status, 404);
  assert.equal((await api.call('DELETE')).status, 405);
  assert.equal(api.writes.length, 0);
});
test('approved estimate costs save and reload privately without editing the quote', async () => {
  const api = endpoint();
  const original = JSON.stringify(api.quote);
  const initial = await api.call();
  assert.equal(initial.data.revision, 0);
  assert.equal(initial.data.plan, null);
  assert.equal(initial.data.quote.viewToken, undefined);
  assert.equal(initial.headers['Cache-Control'], 'no-store');
  const saved = await api.call('POST', { id: 'q1', revision: 0, plan: plan(), grandTotal: 1 });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.summary.profit, 2250);
  assert.equal(saved.data.revision, 1);
  assert.equal((await api.call()).data.plan.materials, 700);
  assert.equal(JSON.stringify(api.quote), original);
  assert.equal((await api.call('POST', { id: 'q1', revision: 0, plan: plan() })).status, 409);
  api.conflict();
  assert.equal((await api.call('POST', { id: 'q1', revision: 1, plan: plan() })).status, 409);
  assert.equal(api.writes.length, 1);
});
test('invalid costs and tax exceeding the price are rejected before saving', async () => {
  const api = endpoint();
  assert.equal((await api.call('POST', { id: 'q1', revision: 0, plan: { ...plan(), materials: -1 } })).status, 400);
  assert.equal((await api.call('POST', { id: 'q1', revision: 0, plan: { ...plan(), salesTax: 6000 } })).status, 400);
  assert.equal(api.writes.length, 0);
});
