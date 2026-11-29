const {getStore}=require('@netlify/blobs');
const {getQuoteNumber}=require('./_quote-number');
const {jobPayment,jobStage,validateJob}=require('../../src/utils/jobPipeline');
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
async function all(store){const {blobs}=await store.list();const result=[];for(let i=0;i<blobs.length;i+=25)result.push(...await Promise.all(blobs.slice(i,i+25).map(b=>store.get(b.key,{type:'json',consistency:'strong'}))));return result.filter(Boolean);}
function card(quote,plan={},quotes,invoices){const documents=[quote,...quotes.filter(q=>q.parentQuoteId===quote.id&&q.status==='approved')];const payment=jobPayment(documents,invoices);return {id:quote.id,quoteNumber:getQuoteNumber(quote),clientName:quote.clientName||'Unnamed customer',projectAddress:quote.projectAddress||'',jobType:quote.jobType||'',grandTotal:documents.reduce((sum,q)=>sum+(Number(q.grandTotal)||0),0),stage:jobStage(plan,payment),revision:plan.revision||0,scheduledDate:plan.scheduledDate||'',crew:plan.crew||'',notes:plan.notes||'',startedAt:plan.startedAt||null,completedAt:plan.completedAt||null,payment,changeOrders:documents.slice(1).map(q=>({id:q.id,quoteNumber:getQuoteNumber(q)}))};}
exports.handler=async(event,context)=>{
 if(!context?.clientContext?.user)return json(401,{error:'Please log in to access jobs.'});
 if(!['GET','POST'].includes(event.httpMethod))return json(405,{error:'Method not allowed'});
 try{
  const options={siteID:process.env.NETLIFY_SITE_ID,token:process.env.NETLIFY_AUTH_TOKEN};if(!options.siteID||!options.token)return json(503,{error:'Job storage unavailable.'});
  const plans=getStore('job_pipeline',options);
  const [quotes,invoices]=await Promise.all([all(getStore('quotes',options)),all(getStore('invoices',options))]);
  const originals=quotes.filter(q=>q.id&&q.status==='approved'&&!q.parentQuoteId&&q.documentType!=='change_order');
  if(event.httpMethod==='GET'){const saved=await all(plans);const map=new Map(saved.map(p=>[p.id,p]));return json(200,{items:originals.sort((a,b)=>String(b.approvedAt||b.createdAt||'').localeCompare(String(a.approvedAt||a.createdAt||''))).map(q=>card(q,map.get(q.id),quotes,invoices))});}
  let body;try{body=JSON.parse(event.body||'{}');}catch{return json(400,{error:'Invalid JSON'});}
  if(typeof body?.id!=='string'||!Number.isInteger(body.revision)||body.revision<0)return json(400,{error:'A valid job ID and revision are required.'});
  const quote=originals.find(q=>q.id===body.id);if(!quote)return json(409,{error:'Only approved original estimates can enter the Jobs pipeline.'});
  const previous=await plans.getWithMetadata(body.id,{type:'json',consistency:'strong'});
  if((previous?.data.revision||0)!==body.revision)return json(409,{error:'Another session updated this job. Refresh before trying again.'});
  const current=card(quote,previous?.data,quotes,invoices);const now=new Date().toISOString();let fields;
  try{fields=validateJob(body,previous?.data,current.payment,now);}catch(e){return json(400,{error:e.message});}
  const saved={...fields,id:quote.id,revision:body.revision+1,updatedAt:now,updatedBy:context.clientContext.user.sub,history:[...(previous?.data.history||[]).slice(-49),{from:current.stage,to:fields.stage,at:now,by:context.clientContext.user.sub}]};
  const result=await plans.setJSON(body.id,saved,previous?{onlyIfMatch:previous.etag}:{onlyIfNew:true});if(!result.modified)return json(409,{error:'Another session updated this job. Refresh before trying again.'});
  return json(200,{item:card(quote,saved,quotes,invoices)});
 }catch(e){console.error('job-pipeline failed',e);return json(500,{error:'Unable to load or save jobs. Please try again.'});}
};
