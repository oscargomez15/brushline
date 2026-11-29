const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function dashboard(items) {
  const sandbox = {
    exports: {}, console,
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : ['2026-11-28T17:00:00Z'])); }
      static now() { return new Date('2026-11-28T17:00:00Z').getTime(); }
    },
    process: { env: { NETLIFY_SITE_ID: 'test-site', NETLIFY_AUTH_TOKEN: 'test-token' } },
    require: name => {
      assert.equal(name, '@netlify/blobs');
      return { getStore: store => ({
        list: async () => ({ blobs: store === 'quotes_index' ? items.map((_, i) => ({ key: String(i) })) : [] }),
        get: async key => items[Number(key)],
      }) };
    },
  };
  vm.runInNewContext(fs.readFileSync('netlify/functions/dashboard-stats.js', 'utf8'), sandbox);
  const result = await sandbox.exports.handler({ httpMethod: 'GET' }, { clientContext: { user: { sub: 'owner' } } });
  assert.equal(result.statusCode, 200);
  return JSON.parse(result.body);
}

test('average uses approved values and approval year, independent of creation year', async () => {
  const stats = await dashboard([
    { status: 'approved', createdAt: '2025-08-01', approvedAt: '2026-01-15', grandTotal: '1200.50' },
    { status: ' Approved ', createdAt: '2026-05-01', approvedAt: '2026-05-03', grandTotal: 2800.25 },
    { status: 'approved', approvedAt: '2025-12-15', grandTotal: 90000 },
    { status: 'approved', approvedAt: '2027-01-15', grandTotal: 90000 },
    ...['draft', 'pending', 'declined', 'awaiting_approval'].map(status => ({ status, approvedAt: '2026-06-01', grandTotal: 90000 })),
    { status: 'approved', grandTotal: 90000 },
    { status: 'approved', approvedAt: 'invalid', grandTotal: 90000 },
  ]);
  assert.equal(stats.year, 2026);
  assert.equal(stats.approvedQuotesYTD, 2);
  assert.equal(stats.approvedRevenueYTD, 4000.75);
  assert.equal(stats.avgApprovedQuote, 2000.38);
});

test('no approved jobs yields a finite zero average', async () => {
  const stats = await dashboard([{ status: 'pending', createdAt: '2026-01-15', grandTotal: 500 }]);
  assert.equal(stats.approvedQuotesYTD, 0);
  assert.equal(stats.avgApprovedQuote, 0);
});
