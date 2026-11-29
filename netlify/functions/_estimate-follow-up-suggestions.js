const TWO_DAYS=48*60*60*1000;
function followUpSuggestions(quotes,events,plans,settings,reminders,now=Date.now()) {
 const latest=new Map();
 for(const event of events){if(event.type!=='email'||event.status!=='accepted'||event.documentType!=='quote'||!['Quote email','Quote resend / forward','Estimate follow-up email'].includes(event.title))continue;const at=Date.parse(event.at);if(!Number.isFinite(at)||at>now)continue;const list=latest.get(event.documentId)||[];list.push(event);latest.set(event.documentId,list);}
 const items=[];let unknownSentCount=0;
 for(const q of quotes){
  if(!['awaiting_approval','pending','sent','viewed'].includes(q.status)||q.approvedAt||q.parentQuoteId||q.documentType==='change_order')continue;
  const plan=plans.get(q.id),setting=settings.get(q.id),reminder=reminders.get(q.id);
  if(plan?.stage&&plan.stage!=='sent')continue;
  if(['verbal','declined','paused','stopped'].includes(setting?.state))continue;
  const email=String(q.email||q.customer?.email||'').trim().toLowerCase();
  const sends=(latest.get(q.id)||[]).filter(e=>(Array.isArray(e.recipient)?e.recipient:[e.recipient]).some(r=>String(r).trim().toLowerCase()===email));
  const explicit=Date.parse(q.lastSentAt||q.sentAt);
  const sentAt=Math.max(Number.isFinite(explicit)&&explicit<=now?explicit:0,...sends.map(e=>Date.parse(e.at)));
  if(!sentAt){unknownSentCount++;continue;}
  if(reminder?.action==='replied'&&Date.parse(reminder.at)>=sentAt)continue;
  const contact=reminder?.action==='followed_up'?Date.parse(reminder.at):0;
  const waitingSince=Math.max(sentAt,Number.isFinite(contact)?contact:0);
  if(now-waitingSince<TWO_DAYS)continue;
  items.push({id:q.id,clientName:q.clientName||'Unnamed customer',grandTotal:Number(q.grandTotal)||0,sentAt:new Date(sentAt).toISOString(),waitingSince:new Date(waitingSince).toISOString(),daysWaiting:Math.floor((now-waitingSince)/86400000)});
 }
 items.sort((a,b)=>a.waitingSince.localeCompare(b.waitingSince)||a.id.localeCompare(b.id));return {items,unknownSentCount};
}
module.exports={followUpSuggestions};
