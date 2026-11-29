const {getStore}=require('@netlify/blobs');
const {followUpSuggestions}=require('./_estimate-follow-up-suggestions');
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
async function all(store){const {blobs}=await store.list();const rows=[];for(let i=0;i<blobs.length;i+=25)rows.push(...await Promise.all(blobs.slice(i,i+25).map(async b=>({key:b.key,data:await store.get(b.key,{type:'json',consistency:'strong'})}))));return rows.filter(r=>r.data);}
exports.handler=async(event,context)=>{
 if(!context?.clientContext?.user)return json(401,{error:'Please log in first.'});
 if(!['GET','POST'].includes(event.httpMethod))return json(405,{error:'Method not allowed'});
 try{
  const options={siteID:process.env.NETLIFY_SITE_ID,token:process.env.NETLIFY_AUTH_TOKEN};if(!options.siteID||!options.token)return json(503,{error:'Follow-up storage unavailable.'});
  const store=name=>getStore(name,options);const reminders=store('estimate_follow_up_reminders');
  if(event.httpMethod==='POST'){
   let body;try{body=JSON.parse(event.body||'{}');}catch{return json(400,{error:'Invalid JSON'});}
   if(typeof body?.id!=='string'||!body.id||!['replied','followed_up'].includes(body.action))return json(400,{error:'Choose a valid estimate and action.'});
   const quote=await store('quotes').get(body.id,{type:'json',consistency:'strong'});if(!quote)return json(404,{error:'Estimate not found.'});
   await reminders.setJSON(body.id,{action:body.action,at:new Date().toISOString(),by:context.clientContext.user.sub});return json(200,{ok:true});
  }
  const [quotes,events,plans,settings,saved,sends]=await Promise.all(['quotes','customer_activity','estimate_pipeline','quote_follow_up_settings','estimate_follow_up_reminders','estimate_follow_up_sends'].map(name=>all(store(name))));
  const map=rows=>new Map(rows.map(r=>[r.key,r.data]));
  return json(200,followUpSuggestions(quotes.map(r=>r.data),[...events.map(r=>r.data),...sends.filter(r=>r.data.status==='accepted').map(({data:s})=>({documentId:s.quoteId,documentType:'quote',type:'email',status:'accepted',title:'Estimate follow-up email',recipient:s.payload.to,at:s.acceptedAt}))],map(plans),map(settings),map(saved)));
 }catch(e){console.error('estimate follow-up suggestions failed',e);return json(500,{error:'Unable to load or update follow-up suggestions.'});}
};
