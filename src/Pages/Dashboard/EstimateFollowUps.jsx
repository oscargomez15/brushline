import React, {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import netlifyIdentity from 'netlify-identity-widget';
import ListPagination,{useListPagination} from '../../Components/ListPagination';
async function request(body){const token=await netlifyIdentity.currentUser()?.jwt();if(!token)throw Error('Please log in first.');const r=await fetch('/.netlify/functions/estimate-follow-up-suggestions',{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok)throw Error(data.error||'Unable to load follow-up suggestions.');return data;}
export default function EstimateFollowUps(){
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{let live=true;request().then(d=>{if(live)setData(d);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
 const pagination=useListPagination(data?.items||[]);
 async function refresh(){setBusy(true);setError('');try{setData(await request());}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function mark(id,action){setBusy(true);setError('');setMessage('');try{await request({id,action});setData(old=>({...old,items:old.items.filter(item=>item.id!==id)}));setMessage(action==='replied'?'Client response recorded. Reminder dismissed until another estimate email is sent.':'Follow-up recorded. We’ll remind you again in two days if no response is recorded.');}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <section className="db-card db-follow-ups" aria-labelledby="estimate-follow-ups-title"><header><div><h3 id="estimate-follow-ups-title">Estimate follow-ups {data ? `(${data.items.length})` : ''}</h3><p>No response recorded for at least two days since the last estimate email or follow-up.</p></div><button type="button" disabled={busy} onClick={refresh}>Refresh</button></header>
 <p className="db-card-subtle">Suggestions only. Record replies and phone follow-ups here; inbox replies are not synced.</p>
 {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}{!data&&!error&&<p role="status">Checking estimates…</p>}
 {data?.items.length===0&&<p>No estimate follow-ups due right now.</p>}
 {pagination.pageItems.map(item=><article key={item.id}><div><strong>{item.clientName}</strong><p>{item.daysWaiting} days waiting · {new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(item.grandTotal)}</p><small>Estimate last sent {new Date(item.sentAt).toLocaleDateString()}</small></div><div className="db-follow-up-actions"><Link to={`/crm/estimates/edit/${encodeURIComponent(item.id)}`}>Review estimate</Link><button type="button" disabled={busy} onClick={()=>mark(item.id,'followed_up')}>Followed up</button><button type="button" disabled={busy} onClick={()=>mark(item.id,'replied')}>Client replied</button></div></article>)}
 <ListPagination {...pagination} label="follow-ups" />
 {data?.unknownSentCount>0&&<p className="db-card-subtle">{data.unknownSentCount} pending estimate(s) have no verified sent date and aren’t included.</p>}
 </section>;
}
