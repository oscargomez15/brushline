import CrmLoading from "../../Components/CrmLoading";
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import netlifyIdentity from 'netlify-identity-widget';
import { DndContext, DragOverlay, PointerSensor, useSensor, useSensors, useDraggable, useDroppable, pointerWithin } from '@dnd-kit/core';
import CrmModal from '../../Components/CrmModal';
import ListPagination, { useListPagination } from '../../Components/ListPagination';
import { PIPELINE_STAGES, LOST_REASONS, validatePipeline } from '../../utils/estimatePipeline';
import { JOB_STAGES, validateJob } from '../../utils/jobPipeline';
import '../../Styling/EstimatePipeline.css';
import '../../Styling/JobCosts.css';

const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
async function request(body, production = false) {
  const token = await netlifyIdentity.currentUser()?.jwt();
  if (!token) throw new Error('Please log in first.');
  const response = await fetch(production ? '/.netlify/functions/job-pipeline' : '/.netlify/functions/estimate-pipeline', { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Unable to load or save the pipeline.');
  return result;
}
function JobCard({ job, busy, onMove, onEdit, production }) {
  const stages = production ? JOB_STAGES : PIPELINE_STAGES;
  const locked = production ? job.payment.fullyPaid : job.stage === 'won';
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: job.id, disabled: busy || locked });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return <article ref={setNodeRef} className={`ep-card ${isDragging ? 'ep-dragging' : ''}`}>
    <div className="ep-card-top"><span>#{job.quoteNumber}</span><button type="button" className="ep-handle" {...attributes} {...listeners} disabled={busy || locked} aria-label={`Drag ${job.clientName}`} title={locked ? (production ? 'Automatically closed: paid in full' : 'Formally approved') : 'Drag to a stage'}>⠿</button></div>
    <h3>{job.clientName}</h3><strong className="ep-price">{money(job.grandTotal)}</strong>
    {production && <p className={`ep-payment ${job.payment.fullyPaid ? 'ep-payment-paid' : job.payment.unknown ? 'ep-payment-review' : job.payment.paid > 0 ? 'ep-payment-partial' : 'ep-payment-unpaid'}`}>{job.payment.label}</p>}
    {!production && job.followUpDate && job.followUpDate <= today && !['won', 'lost'].includes(job.stage) && <p className="ep-due">Follow-up due</p>}
    <details className="ep-card-details"><summary>Details</summary>
    {production && locked && <p className="ep-auto-closed">Automatically closed because this job is paid in full.</p>}
    <p>{job.projectAddress || job.jobType || 'No job details'}</p>
    {production && <><p>Scheduled: {job.scheduledDate || 'Not set'}</p><p>Crew: {job.crew || 'Not assigned'}</p>{job.startedAt && <p>Started: {new Date(job.startedAt).toLocaleDateString()}</p>}{job.completedAt && <p>Completed: {new Date(job.completedAt).toLocaleDateString()}</p>}<p>Paid: {money(job.payment.paid)} · Balance: {money(job.payment.balance)}</p>{job.payment.unbilled > 0 && <p>{job.payment.unbilled} approved estimate(s) need an invoice.</p>}{job.payment.invoices.map(inv => <p key={inv.id}><Link to={`/crm/invoices/edit/${encodeURIComponent(inv.id)}`}>Invoice #{inv.invoiceNumber}</Link></p>)}{job.changeOrders.map(order => <p key={order.id}><Link to={`/quote/${encodeURIComponent(order.id)}`}>Change order #{order.quoteNumber}</Link></p>)}</>}
    {job.notes && <p>{job.notes}</p>}
    {job.nextAction && <p><b>Next:</b> {job.nextAction}</p>}
    {job.followUpDate && <p className={job.followUpDate <= today && !['won', 'lost'].includes(job.stage) ? 'ep-due' : ''}>Follow up: {job.followUpDate}{job.followUpDate < today && !['won', 'lost'].includes(job.stage) ? ' · Overdue' : ''}</p>}
    {job.lostReason && job.stage === 'lost' && <p>Reason: {job.lostReason}</p>}
    <label className="ep-stage-label">Stage<select aria-label={`Stage for ${job.clientName}`} value={job.stage} disabled={busy || locked} onChange={e => onMove(job, e.target.value)}>{stages.map(stage => <option key={stage.id} value={stage.id} disabled={stage.id === 'won' && !locked}>{stage.label}</option>)}</select></label>
    <div className="ep-card-links">{production || locked ? <Link to={`/quote/${encodeURIComponent(job.id)}`}>Estimate</Link> : <Link to={`/crm/estimates/edit/${encodeURIComponent(job.id)}`}>Estimate</Link>}<Link to={`/crm/estimates/costs/${encodeURIComponent(job.id)}`}>Job Costs</Link><button type="button" disabled={busy} onClick={() => onEdit(job)}>Edit details</button>{!production && locked && <Link to="/crm/jobs/pipeline">Jobs pipeline</Link>}</div></details>
  </article>;
}
function Column({ stage, jobs, search, busy, onMove, onEdit, production }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const pagination = useListPagination(jobs, search);
  return <section ref={setNodeRef} className={`ep-column ${isOver ? 'ep-over' : ''}`} style={{ '--stage-color': stage.color }} aria-label={stage.label}>
    <header><h2>{stage.label} <span>{jobs.length}</span></h2><p>{money(jobs.reduce((total, job) => total + job.grandTotal, 0))}</p></header>
    <div className="ep-cards">{pagination.pageItems.map(job => <JobCard key={job.id} {...{ job, busy, onMove, onEdit, production }} />)}{!jobs.length && <p className="ep-empty">No jobs in this stage</p>}</div>
    <ListPagination {...pagination} label={`${stage.label} jobs`} />
  </section>;
}
export default function EstimatePipeline({ production = false }) {
  const stages = production ? JOB_STAGES : PIPELINE_STAGES;
  const load = body => request(body, production);
  const [jobs, setJobs] = useState([]), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [search, setSearch] = useState('');
  const [draft, setDraft] = useState(null), [draftError, setDraftError] = useState(''), [active, setActive] = useState(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  useEffect(() => { let live = true; request(undefined, production).then(data => { if (live) setJobs(data.items); }).catch(e => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); }); return () => { live = false; }; }, [production]);
  async function refresh() { setLoading(true); setError(''); try { setJobs((await load()).items); } catch (e) { setError(e.message); } finally { setLoading(false); } }
  async function save(job) {
    let fields;
    try { fields = production ? validateJob(job, job, job.payment) : validatePipeline(job); } catch (e) { if (draft) setDraftError(e.message); else setError(e.message); return; }
    setBusy(true); setError(''); setDraftError(''); setMessage('');
    try { const { item } = await load({ ...fields, id: job.id, revision: job.revision }); setJobs(previous => previous.map(old => old.id === item.id ? item : old)); setDraft(null); setMessage(`${item.clientName} saved in ${stages.find(stage => stage.id === item.stage).label}.`); }
    catch (e) { if (draft) setDraftError(e.message); else setError(e.message); }
    finally { setBusy(false); }
  }
  function edit(job) { setDraftError(''); setDraft({ ...job }); }
  function move(job, stage) {
    if (busy || !job || job.stage === stage) return;
    if (!production && (stage === 'won' || job.stage === 'won')) { setError('Formal customer approval controls Approved / Won. Moving a card cannot approve an estimate.'); return; }
    if (production && job.payment.fullyPaid) { setError('Paid-in-full jobs are automatically Closed / Paid.'); return; }
    const next = { ...job, stage };
    if (production ? ['scheduled', 'started'].includes(stage) : stage === 'on_hold' || stage === 'lost') edit(next); else save(next);
  }
  const filtered = jobs.filter(job => `${job.clientName} ${job.quoteNumber} ${job.projectAddress} ${job.jobType}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="estimate-pipeline">
    <header className="ep-heading"><div><span>{production ? 'JOBS' : 'ESTIMATES'}</span><h1>{production ? 'Jobs pipeline' : 'Estimates pipeline'}</h1><p>Drag a card by its handle, or use its stage menu.</p></div><Link to={production ? '/crm/estimates/pipeline' : '/crm/jobs/pipeline'}>{production ? 'Estimates pipeline' : 'Jobs pipeline'}</Link><Link to="/crm/estimates/find">List view</Link><Link to="/crm/estimates/create">+ New Estimate</Link></header>
    <p className="ep-note">{production ? 'Approved jobs appear automatically. Schedule a crew, track progress, and record payments on linked invoices. Paid-in-full jobs move automatically to Closed / Paid when the board loads or refreshes.' : <>One card per original estimate; change orders remain with the job. Moving stages updates internal tracking only. Customer approval controls Approved / Won; moving cards does not send emails.</>}</p>
    <div className="ep-toolbar"><input type="search" aria-label="Search pipeline" placeholder="Search customer, estimate, or address" value={search} onChange={e => setSearch(e.target.value)} /><button type="button" onClick={refresh} disabled={busy || loading}>Refresh</button><span>{filtered.length} jobs · {money(filtered.reduce((sum, job) => sum + job.grandTotal, 0))}</span></div>
    {error && <p role="alert" className="ep-error">{error}</p>}{message && <p role="status">{message}</p>}
    {loading ? <CrmLoading title="pipeline" /> : <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={({ active }) => setActive(jobs.find(job => job.id === active.id))} onDragCancel={() => setActive(null)} onDragEnd={({ active, over }) => { setActive(null); if (over) move(jobs.find(job => job.id === active.id), over.id); }}>
      <div className="ep-board">{stages.map(stage => <Column key={stage.id} {...{ stage, search, busy, production }} jobs={filtered.filter(job => job.stage === stage.id)} onMove={move} onEdit={edit} />)}</div>
      <DragOverlay>{active ? <div className="ep-card ep-overlay" style={{ '--stage-color': stages.find(stage => stage.id === active.stage)?.color }}><h3>{active.clientName}</h3><strong>{money(active.grandTotal)}</strong></div> : null}</DragOverlay>
    </DndContext>}
    {draft && <CrmModal label="Pipeline details" onDismiss={() => !busy && setDraft(null)} onClick={() => !busy && setDraft(null)}><form className="ep-dialog" onSubmit={e => { e.preventDefault(); save(draft); }}><h2>{draft.clientName}</h2><p>{stages.find(stage => stage.id === draft.stage).label}</p>
      {draftError && <p role="alert" className="ep-error">{draftError}</p>}
      {draft.stage === 'lost' && <label>Lost reason<select required value={draft.lostReason} onChange={e => setDraft({ ...draft, lostReason: e.target.value })}><option value="">Choose a reason</option>{LOST_REASONS.map(reason => <option key={reason}>{reason}</option>)}</select></label>}
      {production ? <><label>Scheduled date<input type="date" required={['scheduled', 'started'].includes(draft.stage)} value={draft.scheduledDate} onChange={e => setDraft({ ...draft, scheduledDate: e.target.value })} /></label><label>Assigned crew<input maxLength={200} required={['scheduled', 'started'].includes(draft.stage)} value={draft.crew} placeholder="Worker names or crew name" onChange={e => setDraft({ ...draft, crew: e.target.value })} /></label></> : <><label>Next action<input maxLength={200} value={draft.nextAction} onChange={e => setDraft({ ...draft, nextAction: e.target.value })} /></label>
      <label>Follow-up date<input type="date" required={draft.stage === 'on_hold'} value={draft.followUpDate} onChange={e => setDraft({ ...draft, followUpDate: e.target.value })} /></label></>}
      <label>{draft.stage === 'on_hold' ? 'Reason for hold' : 'Notes'}<textarea maxLength={2000} required={draft.stage === 'on_hold' || (draft.stage === 'lost' && draft.lostReason === 'Other')} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label>
      <div><button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button></div>
    </form></CrmModal>}
  </div>;
}
