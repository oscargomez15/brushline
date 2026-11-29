import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import netlifyIdentity from 'netlify-identity-widget';
import { DndContext, DragOverlay, PointerSensor, useSensor, useSensors, useDraggable, useDroppable, pointerWithin } from '@dnd-kit/core';
import CrmModal from '../../Components/CrmModal';
import ListPagination, { useListPagination } from '../../Components/ListPagination';
import { PIPELINE_STAGES, LOST_REASONS, validatePipeline } from '../../utils/estimatePipeline';
import '../../Styling/EstimatePipeline.css';

const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
async function request(body) {
  const token = await netlifyIdentity.currentUser()?.jwt();
  if (!token) throw new Error('Please log in first.');
  const response = await fetch('/.netlify/functions/estimate-pipeline', { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Unable to load or save the pipeline.');
  return result;
}
function JobCard({ job, busy, onMove, onEdit }) {
  const locked = job.stage === 'won';
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: job.id, disabled: busy || locked });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return <article ref={setNodeRef} className={`ep-card ${isDragging ? 'ep-dragging' : ''}`}>
    <div className="ep-card-top"><span>#{job.quoteNumber}</span><button type="button" className="ep-handle" {...attributes} {...listeners} disabled={busy || locked} aria-label={`Drag ${job.clientName}`} title={locked ? 'Formally approved' : 'Drag to a stage'}>⠿</button></div>
    <h3>{job.clientName}</h3><strong className="ep-price">{money(job.grandTotal)}</strong>
    <p>{job.projectAddress || job.jobType || 'No job details'}</p>
    {job.nextAction && <p><b>Next:</b> {job.nextAction}</p>}
    {job.followUpDate && <p className={job.followUpDate <= today && !['won', 'lost'].includes(job.stage) ? 'ep-due' : ''}>Follow up: {job.followUpDate}{job.followUpDate < today && !['won', 'lost'].includes(job.stage) ? ' · Overdue' : ''}</p>}
    {job.lostReason && job.stage === 'lost' && <p>Reason: {job.lostReason}</p>}
    <label className="ep-stage-label">Stage<select aria-label={`Stage for ${job.clientName}`} value={job.stage} disabled={busy || locked} onChange={e => onMove(job, e.target.value)}>{PIPELINE_STAGES.map(stage => <option key={stage.id} value={stage.id} disabled={stage.id === 'won' && !locked}>{stage.label}</option>)}</select></label>
    <div className="ep-card-links">{!locked && <Link to={`/crm/estimates/edit/${encodeURIComponent(job.id)}`}>Estimate</Link>}<Link to={`/crm/estimates/costs/${encodeURIComponent(job.id)}`}>Job Costs</Link><button type="button" disabled={busy} onClick={() => onEdit(job)}>Details</button></div>
  </article>;
}
function Column({ stage, jobs, search, busy, onMove, onEdit }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const pagination = useListPagination(jobs, search);
  return <section ref={setNodeRef} className={`ep-column ${isOver ? 'ep-over' : ''}`} style={{ '--stage-color': stage.color }} aria-label={stage.label}>
    <header><h2>{stage.label} <span>{jobs.length}</span></h2><p>{money(jobs.reduce((total, job) => total + job.grandTotal, 0))}</p></header>
    <div className="ep-cards">{pagination.pageItems.map(job => <JobCard key={job.id} {...{ job, busy, onMove, onEdit }} />)}{!jobs.length && <p className="ep-empty">No jobs in this stage</p>}</div>
    <ListPagination {...pagination} label={`${stage.label} jobs`} />
  </section>;
}
export default function EstimatePipeline() {
  const [jobs, setJobs] = useState([]), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [search, setSearch] = useState('');
  const [draft, setDraft] = useState(null), [draftError, setDraftError] = useState(''), [active, setActive] = useState(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  useEffect(() => { let live = true; request().then(data => { if (live) setJobs(data.items); }).catch(e => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); }); return () => { live = false; }; }, []);
  async function refresh() { setLoading(true); setError(''); try { setJobs((await request()).items); } catch (e) { setError(e.message); } finally { setLoading(false); } }
  async function save(job) {
    let fields;
    try { fields = validatePipeline(job); } catch (e) { setDraftError(e.message); return; }
    setBusy(true); setError(''); setDraftError(''); setMessage('');
    try { const { item } = await request({ ...fields, id: job.id, revision: job.revision }); setJobs(previous => previous.map(old => old.id === item.id ? item : old)); setDraft(null); setMessage(`${item.clientName} saved in ${PIPELINE_STAGES.find(stage => stage.id === item.stage).label}.`); }
    catch (e) { if (draft) setDraftError(e.message); else setError(e.message); }
    finally { setBusy(false); }
  }
  function edit(job) { setDraftError(''); setDraft({ ...job }); }
  function move(job, stage) {
    if (busy || !job || job.stage === stage) return;
    if (stage === 'won' || job.stage === 'won') { setError('Formal customer approval controls Approved / Won. Moving a card cannot approve an estimate.'); return; }
    const next = { ...job, stage };
    if (stage === 'on_hold' || stage === 'lost') edit(next); else save(next);
  }
  const filtered = jobs.filter(job => `${job.clientName} ${job.quoteNumber} ${job.projectAddress} ${job.jobType}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="estimate-pipeline">
    <header className="ep-heading"><div><span>ESTIMATES</span><h1>Job pipeline</h1><p>Drag a card by its handle, or use its stage menu.</p></div><Link to="/crm/estimates/find">List view</Link><Link to="/crm/estimates/create">+ New Estimate</Link></header>
    <p className="ep-note">One card per original estimate; change orders remain with the job. Moving stages updates internal tracking only. Customer approval controls Approved / Won; moving cards does not send emails.</p>
    <div className="ep-toolbar"><input type="search" aria-label="Search pipeline" placeholder="Search customer, estimate, or address" value={search} onChange={e => setSearch(e.target.value)} /><button type="button" onClick={refresh} disabled={busy || loading}>Refresh</button><span>{filtered.length} jobs · {money(filtered.reduce((sum, job) => sum + job.grandTotal, 0))}</span></div>
    {error && <p role="alert" className="ep-error">{error}</p>}{message && <p role="status">{message}</p>}
    {loading ? <p role="status">Loading pipeline…</p> : <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={({ active }) => setActive(jobs.find(job => job.id === active.id))} onDragCancel={() => setActive(null)} onDragEnd={({ active, over }) => { setActive(null); if (over) move(jobs.find(job => job.id === active.id), over.id); }}>
      <div className="ep-board">{PIPELINE_STAGES.map(stage => <Column key={stage.id} {...{ stage, search, busy }} jobs={filtered.filter(job => job.stage === stage.id)} onMove={move} onEdit={edit} />)}</div>
      <DragOverlay>{active ? <div className="ep-card ep-overlay"><h3>{active.clientName}</h3><strong>{money(active.grandTotal)}</strong></div> : null}</DragOverlay>
    </DndContext>}
    {draft && <CrmModal label="Pipeline details" onDismiss={() => !busy && setDraft(null)} onClick={() => !busy && setDraft(null)}><form className="ep-dialog" onSubmit={e => { e.preventDefault(); save(draft); }}><h2>{draft.clientName}</h2><p>{PIPELINE_STAGES.find(stage => stage.id === draft.stage).label}</p>
      {draftError && <p role="alert" className="ep-error">{draftError}</p>}
      {draft.stage === 'lost' && <label>Lost reason<select required value={draft.lostReason} onChange={e => setDraft({ ...draft, lostReason: e.target.value })}><option value="">Choose a reason</option>{LOST_REASONS.map(reason => <option key={reason}>{reason}</option>)}</select></label>}
      <label>Next action<input maxLength={200} value={draft.nextAction} onChange={e => setDraft({ ...draft, nextAction: e.target.value })} /></label>
      <label>Follow-up date<input type="date" required={draft.stage === 'on_hold'} value={draft.followUpDate} onChange={e => setDraft({ ...draft, followUpDate: e.target.value })} /></label>
      <label>{draft.stage === 'on_hold' ? 'Reason for hold' : 'Notes'}<textarea maxLength={2000} required={draft.stage === 'on_hold' || (draft.stage === 'lost' && draft.lostReason === 'Other')} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label>
      <div><button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button></div>
    </form></CrmModal>}
  </div>;
}
