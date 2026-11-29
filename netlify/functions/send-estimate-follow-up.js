const {getStore}=require('@netlify/blobs');
const {Resend}=require('resend');
const {trackEmail}=require('./_customer-activity');
const {quoteExpiration}=require('../../src/utils/quoteExpiration');
const {getQuoteNumber}=require('./_quote-number');
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
exports.handler=async(event,context)=>{
 if(!context?.clientContext?.user)return json(401,{error:'Please log in first.'});
 if(!['GET','POST'].includes(event.httpMethod))return json(405,{error:'Method not allowed'});
 try{
  let body={};if(event.httpMethod==='POST'){try{body=JSON.parse(event.body||'{}');}catch{return json(400,{error:'Invalid JSON'});}}
  const id=event.httpMethod==='GET'?event.queryStringParameters?.id:body.id;
  if(typeof id!=='string'||!id||id.length>200)return json(400,{error:'An estimate ID is required.'});
  const options={siteID:process.env.NETLIFY_SITE_ID,token:process.env.NETLIFY_AUTH_TOKEN};
  if(!options.siteID||!options.token)return json(503,{error:'Follow-up storage unavailable.'});
  const store=name=>getStore(name,options);
  const [quote,plan,settings,reminder]=await Promise.all([store('quotes').get(id,{type:'json',consistency:'strong'}),store('estimate_pipeline').get(id,{type:'json',consistency:'strong'}),store('quote_follow_up_settings').get(id,{type:'json',consistency:'strong'}),store('estimate_follow_up_reminders').get(id,{type:'json',consistency:'strong'})]);
  if(!quote)return json(404,{error:'Estimate not found.'});
  if(!['awaiting_approval','pending','sent','viewed'].includes(quote.status)||!quoteExpiration(quote).canApprove||quote.parentQuoteId||quote.documentType==='change_order'||(plan?.stage&&plan.stage!=='sent')||['verbal','declined','paused','stopped'].includes(settings?.state))return json(409,{error:'This estimate is no longer eligible for a follow-up. Review its status or expiration first.'});
  const to=String(quote.email||quote.customer?.email||'').trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)||!quote.viewToken)return json(400,{error:'This estimate needs a valid client email and review link.'});
  const base=process.env.PUBLIC_QUOTE_BASE_URL||(process.env.URL?process.env.URL.replace(/\/$/,'')+'/quote':'');
  if(!base)return json(503,{error:'Estimate review URL is not configured.'});
  const url=new URL(base.replace(/\/$/,'')+'/'+encodeURIComponent(id));if(url.protocol!=='https:')return json(503,{error:'A secure estimate review URL is required.'});url.searchParams.set('t',quote.viewToken);
  const name=String(quote.customer?.firstName||quote.clientName||'there').split(/\s+/)[0];
  const company=quote.companyName||'Brushline Services';
  const subject=`Following up on estimate #${getQuoteNumber(quote)} — ${company}`;
  const text=`Hi ${name},\n\nI wanted to follow up on the estimate we sent${quote.projectAddress?` for ${quote.projectAddress}`:''}. Have you had a chance to review it?\n\nIf you have any questions or would like to discuss the scope or timing, just reply to this email. We’re happy to help.\n\nReview your estimate:\n${url}\n\nThank you,\n${company}`;
  if(event.httpMethod==='GET')return json(200,{to,subject,text});
  if(typeof body.requestId!=='string'||! /^[a-f0-9-]{36}$/i.test(body.requestId))return json(400,{error:'A valid send request is required.'});
  const sends=store('estimate_follow_up_sends');const key=id+'/'+body.requestId;
  let attempt=await sends.get(key,{type:'json',consistency:'strong'});
  if(attempt?.status==='accepted')return json(200,{ok:true,to:attempt.payload.to});
  if(attempt&&Date.now()-Date.parse(attempt.at)>23*3600000)return json(409,{error:'This send attempt has expired. Check customer activity before starting another follow-up.'});
  if(reminder?.action==='replied'){
   const activity=store('customer_activity');const {blobs}=await activity.list({prefix:encodeURIComponent(quote.customerId||'')+'/'});
   const events=await Promise.all(blobs.map(b=>activity.get(b.key,{type:'json',consistency:'strong'})));
   const latest=Math.max(Date.parse(quote.lastSentAt||quote.sentAt)||0,...events.filter(e=>e?.documentId===id&&e.type==='email'&&e.status==='accepted'&&['Quote email','Quote resend / forward','Estimate follow-up email'].includes(e.title)&&(Array.isArray(e.recipient)?e.recipient:[e.recipient]).some(r=>String(r).toLowerCase()===to.toLowerCase())).map(e=>Date.parse(e.at)||0));
   if(Date.parse(reminder.at)>=latest)return json(409,{error:'A client response has been recorded. Refresh the dashboard before sending.'});
  }
  const from=process.env.QUOTE_NOTIFY_FROM||process.env.APPROVAL_NOTIFY_FROM;
  if(!process.env.RESEND_API_KEY||!from)return json(503,{error:'Email sending is not configured.'});
  if(!attempt){
   // Freeze the reviewed payload so retrying a request cannot send a different email.
   if(body.preview?.to!==to||body.preview?.subject!==subject||body.preview?.text!==text)return json(409,{error:'The estimate changed. Close and reopen the preview before sending.'});
   const candidate={status:'pending',at:new Date().toISOString(),payload:{from,to,subject,text},quoteId:id,requestId:body.requestId};
   const claim=await sends.setJSON(key,candidate,{onlyIfNew:true});attempt=claim.modified?candidate:await sends.get(key,{type:'json',consistency:'strong'});
   if(!attempt)return json(409,{error:'Unable to reserve this send. Please retry.'});
  }
  const client=trackEmail(new Resend(process.env.RESEND_API_KEY),{customerId:quote.customerId,documentId:id,documentType:'quote',title:'Estimate follow-up email',actor:context.clientContext.user.email||'CRM user'});
  const result=await client.emails.send(attempt.payload,{idempotencyKey:'estimate-follow-up/'+body.requestId});
  if(result?.error)throw Error(result.error.message||'Email provider rejected the message.');
  const at=new Date().toISOString();let recorded=true;
  try{await sends.setJSON(key,{...attempt,status:'accepted',acceptedAt:at,emailId:result?.data?.id});}catch(e){recorded=false;console.error('Follow-up receipt persistence failed',e);}
  return json(200,{ok:true,to:attempt.payload.to,recorded});
 }catch(e){console.error('send-estimate-follow-up failed',e);return json(502,{error:'The send could not be confirmed. Retry from this preview to avoid duplicate emails.'});}
};
