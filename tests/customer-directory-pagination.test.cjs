const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('directory can retrieve customers beyond 100 while existing pickers keep their limit and auth', async () => {
  const customers = Array.from({ length: 125 }, (_, i) => ({ id: String(i), searchText: `customer ${i}`, phoneDigits: '' }));
  const sandbox = { exports: {}, console, require: () => ({ safeStr: value => String(value || ''), requireAuth: context => context.user, getCustomersStore: () => ({}), listAllCustomers: async () => customers, normalizePhone: value => value.replace(/\D/g, '') }) };
  vm.runInNewContext(fs.readFileSync('netlify/functions/list-customers.js', 'utf8'), sandbox);
  const call = (queryStringParameters, context = { user: true }) => sandbox.exports.handler({ httpMethod: 'GET', queryStringParameters }, context);
  assert.equal(JSON.parse((await call({ all: 'true' })).body).items.length, 125);
  assert.equal(JSON.parse((await call({ limit: '100' })).body).items.length, 100);
  assert.equal(JSON.parse((await call({})).body).items.length, 20);
  assert.equal(JSON.parse((await call({ all: 'true', q: 'customer 124' })).body).items[0].id, '124');
  assert.equal((await call({ all: 'true' }, {})).statusCode, 401);
});
