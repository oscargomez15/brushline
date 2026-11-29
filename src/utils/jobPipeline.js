const JOB_STAGES = [
 {id:'ready',label:'Ready to Schedule',color:'#64748b'},
 {id:'scheduled',label:'Scheduled',color:'#2563eb'},
 {id:'started',label:'In Progress',color:'#7c3aed'},
 {id:'completed',label:'Completed',color:'#0891b2'},
 {id:'closed',label:'Closed / Paid',color:'#059669'},
];
const cents = value => typeof value === 'boolean' || value == null || value === '' || !Number.isFinite(Number(value)) || Number(value)<0 ? null : Math.round(Number(value)*100);
function jobPayment(documents, invoices) {
 let paid=0, balance=0, unbilled=0, unknown=false, extraPayment=false;
 const linked=[];
 for(const doc of documents) {
  const matches=invoices.filter(inv=> !['void','voided','cancelled','canceled'].includes(inv.status) && (inv.sourceQuoteId===doc.id || inv.linkedQuoteId===doc.id || inv.id===doc.linkedInvoiceId));
  if(!matches.length) {
   unbilled++;
   let deposit=cents(doc.depositPaid);
   if(doc.depositPaid===true || doc.depositStatus==='paid') { deposit=cents(doc.depositRequired); if(deposit===null || deposit===0) unknown=true; }
   paid+=deposit || 0; balance+=Math.max(0,(cents(doc.grandTotal)||0)-(deposit||0));
  } else for(const inv of matches) {
   linked.push({id:inv.id,invoiceNumber:inv.invoiceNumber||inv.id});
   const total=cents(inv.grandTotal), credit=cents(inv.depositPaid), due=cents(inv.balanceDue);
   if(total===null || credit===null || due===null) unknown=true;
   paid+=credit||0; balance+=Math.max(due||0,(total||0)-(credit||0),0);
   if((inv.payments||[]).some(payment=>Number(payment.amount)>0)) extraPayment=true;
  }
 }
 const fullyPaid=!unbilled&&!unknown&&balance===0&&linked.length>0;
 return {paid:paid/100,balance:balance/100,unbilled,unknown,fullyPaid,invoices:linked,label:unknown?'Payment needs review':fullyPaid?'Paid in Full':paid>0?(extraPayment?'Partially Paid':'Deposit Paid'):'Unpaid'};
}
function jobStage(plan,payment) { if(payment.fullyPaid) return 'closed'; const stage=JOB_STAGES.some(s=>s.id===plan?.stage)?plan.stage:'ready'; return stage==='closed'&&!payment.fullyPaid?'completed':stage; }
function validateJob(input,previous={},payment,now=new Date().toISOString()) {
 if(!JOB_STAGES.some(s=>s.id===input?.stage)) throw Error('Choose a valid job stage.');
 const clean=(key,max)=>{const value=input[key]??'';if(typeof value!=='string'||value.length>max)throw Error(`Invalid ${key}.`);return value.trim();};
 const result={stage:input.stage,scheduledDate:clean('scheduledDate',10),crew:clean('crew',200),notes:clean('notes',2000),startedAt:previous.startedAt||null,completedAt:previous.completedAt||null};
 if(result.scheduledDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(result.scheduledDate)||!Number.isFinite(Date.parse(result.scheduledDate))||new Date(result.scheduledDate).toISOString().slice(0,10)!==result.scheduledDate))throw Error('Enter a valid scheduled date.');
 if(['scheduled','started'].includes(result.stage)&&(!result.scheduledDate||!result.crew))throw Error('Add a scheduled date and assigned crew.');
 if(result.stage==='started') { result.startedAt ||= now; result.completedAt=null; }
 if(result.stage==='completed') {if(!result.startedAt)throw Error('Mark this job In Progress before completing it.');result.completedAt ||= now;}
 if(result.stage==='closed'&&!payment.fullyPaid)throw Error('Fully pay all linked invoices, including approved change orders, before closing this job.');
 if(payment.fullyPaid&&result.stage!=='closed')throw Error('Paid-in-full jobs are automatically Closed / Paid. Update the linked payments before changing the stage.');
 if(['ready','scheduled'].includes(result.stage)){result.startedAt=null;result.completedAt=null;}
 return result;
}
module.exports={JOB_STAGES,jobPayment,jobStage,validateJob};
