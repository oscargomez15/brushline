const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {normalizeInstallPackages}=require('../netlify/functions/_install-packages');
const make=()=>({jobType:'general_install',selectedPackageKey:'best',scopePackages:[{key:'good',total:999,lineItems:[{title:'Install',description:'Standard fixture',price:200}]},{key:'best',total:1,lineItems:[{title:'Premium install',description:'Premium fixture and finishing',price:350}]}]});
test('installation packages use server-calculated totals and preserve the selected scope',()=>{const p=make();normalizeInstallPackages(p);assert.equal(p.grandTotal,350);assert.equal(p.scopePackages[0].total,200);assert.equal(p.lineItems[0].title,'Premium install');assert.equal(p.lineItems[0].excluded,false);const plain={jobType:'general_install',lineItems:[],grandTotal:100};normalizeInstallPackages(plain);assert.equal(plain.grandTotal,100);for(const price of [0,-10,NaN,150]){const bad=make();bad.scopePackages[1].lineItems[0].price=price;assert.throws(()=>normalizeInstallPackages(bad));}});
test('client package selection updates scope, total and index, rejects invalid access and locks approved jobs',async()=>{let quote={...make(),id:'q',viewToken:'secret',status:'awaiting_approval'};normalizeInstallPackages(quote);let index;const sandbox={exports:{},console,process:{env:{NETLIFY_SITE_ID:'s',NETLIFY_AUTH_TOKEN:'t'}},require:()=>({getStore:name=>({get:async()=>name==='quotes'?quote:{},setJSON:async(id,value)=>{if(name==='quotes')quote=value;else index=value;}})})};vm.runInNewContext(fs.readFileSync('netlify/functions/apply-package.js','utf8'),sandbox);const call=(key,t='secret')=>sandbox.exports.handler({httpMethod:'POST',body:JSON.stringify({id:'q',packageKey:key,t})},{});assert.equal((await call('good','wrong')).statusCode,403);assert.equal((await call('unknown')).statusCode,400);assert.equal((await call('good')).statusCode,200);assert.equal(quote.grandTotal,200);assert.equal(quote.lineItems[0].title,'Install');assert.equal(index.grandTotal,200);quote.status='approved';assert.equal((await call('best')).statusCode,409);assert.equal(quote.grandTotal,200);});

test('all quick estimate types support three tiers and reject overlapping prices',()=>{
  for (const jobType of ['interior','exterior','general_install','handyman','drywall']) {
    const payload={...make(),jobType,selectedPackageKey:'better'};
    payload.scopePackages.push({key:'better',lineItems:[{title:'Better',description:'Added preparation',price:275}]});
    normalizeInstallPackages(payload);
    assert.equal(payload.grandTotal,275);
    assert.equal(payload.lineItems[0].description,'Added preparation');
    payload.scopePackages[1].lineItems[0].price=350;
    assert.throws(()=>normalizeInstallPackages(payload));
  }
});
test('switching a measured upgrade back to Good restores original rooms and add-ons',async()=>{
  for (const jobType of ['interior','exterior']) {
    const scopeItems=[{areaName:'Entry',scope:['Walls','Trim'],extras:[{label:'Repair',price:50}]}];
    let quote={...make(),jobType,scopeItems,grandTotal:200,id:'q',viewToken:'secret',internalNotes:'private'};
    quote.scopePackages[0]={key:'good',measured:true};
    normalizeInstallPackages(quote);
    assert.equal(quote.grandTotal,350);
    assert.equal(quote.scopeItems.length,0);
    const sandbox={exports:{},console,process:{env:{NETLIFY_SITE_ID:'s',NETLIFY_AUTH_TOKEN:'t'}},require:()=>({getStore:name=>({get:async()=>name==='quotes'?quote:{},setJSON:async(id,value)=>{if(name==='quotes')quote=value;}})})};
    vm.runInNewContext(fs.readFileSync('netlify/functions/apply-package.js','utf8'),sandbox);
    const result=await sandbox.exports.handler({httpMethod:'POST',body:JSON.stringify({id:'q',packageKey:'good',t:'secret'})},{});
    assert.equal(result.statusCode,200);
    assert.equal(JSON.parse(result.body).quote.internalNotes,undefined);
    assert.equal(quote.grandTotal,200);
    assert.deepEqual(quote.scopeItems,scopeItems);
    assert.equal(quote.lineItems.length,0);
  }
});

test('measured estimates can be Best or Better without tying the original scope to the customer selection',()=>{
  for (const [base,other,price] of [['best','better',150],['better','good',100],['better','best',300]]) {
    const payload={jobType:'interior',grandTotal:200,scopeItems:[{areaName:'Entry',scope:['Walls']}],estimatePackageKey:base,selectedPackageKey:other,scopePackages:[{key:base,measured:true},{key:other,lineItems:[{title:'Option',description:'Alternate scope',price}]}]};
    normalizeInstallPackages(payload);
    assert.equal(payload.grandTotal,price);
    assert.equal(payload.estimatePackageKey,base);
    assert.equal(payload.scopePackages.find(p=>p.key===base).scopeItems[0].areaName,'Entry');
  }
});
