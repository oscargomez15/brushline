const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
test('public booking sessions require same-site POST and a connected calendar',async()=>{
  let connected = true;
  const calendar = {json:(statusCode,body)=>({statusCode,body}),sameSite:event=>event.origin==='allowed',configured:()=>true,store:()=>({get:async()=>connected}),issueBookingToken:()=> 'signed'};
  const sandbox={exports:{},require:()=>calendar};
  vm.runInNewContext(fs.readFileSync('netlify/functions/estimate-booking-session.js','utf8'),sandbox);
  const handler=sandbox.exports.handler;
  assert.equal((await handler({httpMethod:'GET',origin:'allowed'})).statusCode,405);
  assert.equal((await handler({httpMethod:'POST',origin:'other'})).statusCode,403);
  assert.equal((await handler({httpMethod:'POST',origin:'allowed'})).body.bookingToken,'signed');
  connected=false;
  assert.equal((await handler({httpMethod:'POST',origin:'allowed'})).statusCode,503);
});
