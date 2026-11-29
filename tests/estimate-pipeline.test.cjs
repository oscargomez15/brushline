const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const policy = require('../src/utils/estimatePipeline');
function endpoint() {
 const quote = {id:'q1',clientName:'Client',status:'awaiting_approval',grandTotal:5000,viewToken:'secret'};
 const records = {}; const writes = [];
 const sandbox = {exports:{},console,process:{env:{NETLIFY_SITE_ID:'test',NETLIFY_AUTH_TOKEN:'test'}},require: name => {
  if(name === './_quote-number') return {getQuoteNumber:()=> 'Q1'};
  if(name !== '@netlify/blobs') return policy;
  return {getStore: name => ({
   list: async()=>({blobs: Object.keys(name==='quotes_index'?{q1:quote,co:{id:'co',parentQuoteId:'q1'}}:name==='estimate_pipeline'?records:{}).map(key=>({key}))}),
   get: async id => name==='quotes'||name==='quotes_index' ? id==='q1'?quote:{id:'co',parentQuoteId:'q1'} : name==='estimate_pipeline'?records[id]:null,
   getWithMetadata: async id=>records[id]?{data:records[id],etag:String(records[id].revision)}:null,
   setJSON: async(id,data,condition)=>{assert.equal(name,'estimate_pipeline'); assert.equal(condition.onlyIfNew || condition.onlyIfMatch === String(records[id].revision),true); records[id]=data;writes.push(data);return {modified:true};}
  })};
 }};
 vm.runInNewContext(fs.readFileSync('netlify/functions/estimate-pipeline.js','utf8'),sandbox);
 return {quote,writes,call:async(method='GET',body,auth=true)=>{const r=await sandbox.exports.handler({httpMethod:method,body:JSON.stringify(body)},auth?{clientContext:{user:{sub:'owner'}}}:{});return {status:r.statusCode,data:JSON.parse(r.body)};}};
}
test('board requires authentication and excludes private fields and change orders',async()=>{const api=endpoint();assert.equal((await api.call('GET',undefined,false)).status,401);const r=await api.call();assert.equal(r.data.items.length,1);assert.equal(r.data.items[0].stage,'sent');assert.equal(r.data.items[0].viewToken,undefined);});
test('moves persist privately with revisions and cannot formally approve',async()=>{const api=endpoint();const before=JSON.stringify(api.quote);assert.equal((await api.call('POST',{id:'q1',revision:0,stage:'won'})).status,409);assert.equal((await api.call('POST',{id:'q1',revision:0,stage:'verbal'})).status,200);assert.equal((await api.call()).data.items[0].stage,'verbal');assert.equal((await api.call('POST',{id:'q1',revision:0,stage:'sent'})).status,409);assert.equal(JSON.stringify(api.quote),before);assert.equal(api.writes.length,1);api.quote.status='approved';assert.equal((await api.call()).data.items[0].stage,'won');assert.equal((await api.call('POST',{id:'q1',revision:1,stage:'lost',lostReason:'Price'})).status,409);});
test('hold and lost details require actionable information and valid dates',()=>{assert.throws(()=>policy.validatePipeline({stage:'on_hold'}));assert.throws(()=>policy.validatePipeline({stage:'on_hold',notes:'Timing',followUpDate:'2026-02-30'}));assert.throws(()=>policy.validatePipeline({stage:'lost',lostReason:'Other'}));assert.equal(policy.validatePipeline({stage:'on_hold',notes:'Timing',followUpDate:'2026-12-15'}).notes,'Timing');});
