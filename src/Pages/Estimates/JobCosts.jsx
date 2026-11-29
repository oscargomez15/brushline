import CrmLoading from "../../Components/CrmLoading";
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import netlifyIdentity from 'netlify-identity-widget';
import { calculateJobCosts, normalizeCostPlan } from '../../utils/jobCosts';
import { confirmAction } from '../../Components/CrmDialog';
import '../../Styling/JobCosts.css';

const money = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
const blankLabor = () => ({ description: '', hours: '', hourlyCost: '' });
const emptyPlan = () => ({ labor: [blankLabor()], materials: '', subcontractors: '', otherCosts: '', salesTax: 0, notes: '', reviewed: false });

export function JobCosts({ quoteId }) {
  const [data, setData] = useState(null);
  const [plan, setPlan] = useState(emptyPlan);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [dirty, setDirty] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [conflict, setConflict] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setData(null);
    (async () => {
      try {
        const token = await netlifyIdentity.currentUser()?.jwt();
        if (!token) throw new Error('Please log in first.');
        const response = await fetch(`/.netlify/functions/quote-job-costs?id=${encodeURIComponent(quoteId)}`, { headers: { Authorization: `Bearer ${token}` } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to load job costs.');
        if (active) { setData(result); setPlan(result.plan || emptyPlan()); setDirty(false); setConflict(false); setMessage(''); }
      } catch (failure) { if (active) setError(failure.message); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [quoteId, refresh]);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    // Protect cost drafts when navigating through the existing CRM links.
    const navigate = event => {
      const anchor = event.target.closest?.('a[href]');
      if (anchor && anchor.target !== '_blank' && !event.ctrlKey && !event.metaKey && !window.confirm('Leave without saving your job costs?')) {
        event.preventDefault(); event.stopPropagation();
      }
    };
    document.addEventListener('click', navigate, true);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', navigate, true); };
  }, [dirty]);
  const update = (key, value) => {
    setPlan(previous => ({ ...previous, [key]: value, reviewed: key === 'reviewed' ? value : key === 'notes' ? previous.reviewed : false }));
    setDirty(true); setMessage('');
  };
  async function save(event) {
    event.preventDefault();
    setError(''); setMessage('');
    let normalized;
    try { normalized = normalizeCostPlan(plan); } catch (failure) { setError(failure.message); return; }
    setSaving(true);
    try {
      const token = await netlifyIdentity.currentUser()?.jwt();
      if (!token) throw new Error('Please log in first.');
      const response = await fetch('/.netlify/functions/quote-job-costs', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ id: quoteId, revision: data.revision, plan: normalized }) });
      const result = await response.json();
      if (!response.ok) { setConflict(response.status === 409); throw new Error(result.error || 'Unable to save job costs.'); }
      setData(result); setPlan(result.plan); setDirty(false); setMessage('Job cost plan saved.');
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  }
  async function reload() {
    if (dirty && !await confirmAction('Discard your unsaved costs and load the latest saved plan?', { title: 'Reload job costs?', confirmLabel: 'Reload saved plan' })) return;
    setRefresh(value => value + 1);
  }
  if (loading) return <CrmLoading title="job costs" compact />;
  if (!data) return <div><p role="alert">{error}</p><button type="button" onClick={reload}>Try again</button></div>;
  let validPlan;
  try { validPlan = normalizeCostPlan(plan); } catch { validPlan = { ...plan, reviewed: false }; }
  const totals = calculateJobCosts(validPlan, data.quote.grandTotal);
  return <form className="job-costs" onSubmit={save}>
    <header className="jc-heading"><div><span className="jc-eyebrow">Internal cost planning</span><h2>Job Costs · #{data.quote.quoteNumber}</h2><p>{data.quote.clientName} · {data.quote.status === 'approved' ? 'Approved estimate' : 'Estimate'}</p></div><span className="jc-status">{dirty ? 'Unsaved changes' : data.updatedAt ? 'Saved cost plan' : 'New cost plan'}</span></header>
    <p className="jc-intro">Plan what this estimate will cost to deliver. These numbers stay internal and do not change the customer’s price. This plan covers this estimate only; change orders have separate cost plans.</p>
    <div className="jc-summary" aria-label="Estimated profitability">
      {[['Estimated revenue', money(totals.revenue)], ['Planned direct costs', money(totals.totalCosts)], ['Estimated gross profit', totals.profit === null ? 'Not reviewed' : money(totals.profit)], ['Estimated gross margin', totals.margin === null ? '—' : `${totals.margin}%`]].map(([label, value]) => <div key={label} className={label.includes('profit') && totals.profit < 0 ? 'jc-loss' : ''}><span>{label}</span><strong>{value}</strong></div>)}
    </div>
    <p className="jc-note">{totals.profit === null ? 'Review all cost categories to calculate estimated profit. Enter 0 where no cost is expected.' : 'Estimated revenue minus planned direct costs. This is a forecast before general business overhead, not actual profit.'}</p>
    <fieldset disabled={saving}>
      <section className="jc-section"><h3>Labor</h3><p>Use hours per worker and your hourly cost, including employer costs—not your customer billing rate. Include preparation, travel for the job, cleanup, and finishing time.</p>
        {plan.labor.map((row, index) => <div className="jc-labor-row" key={index}>
          <label>Worker or task {index + 1}<input maxLength={120} value={row.description} onChange={event => update('labor', plan.labor.map((item, i) => i === index ? { ...item, description: event.target.value } : item))} placeholder="Painter, prep, owner labor…" /></label>
          <label>Hours {index + 1}<input type="number" min="0" max="100000" step="0.01" value={row.hours ?? ''} onChange={event => update('labor', plan.labor.map((item, i) => i === index ? { ...item, hours: event.target.value } : item))} /></label>
          <label>Hourly cost {index + 1} ($)<input type="number" min="0" max="10000" step="0.01" value={row.hourlyCost ?? ''} onChange={event => update('labor', plan.labor.map((item, i) => i === index ? { ...item, hourlyCost: event.target.value } : item))} /></label>
          <button type="button" aria-label={`Remove labor entry ${index + 1}`} onClick={() => update('labor', plan.labor.filter((_, i) => i !== index))}>Remove</button>
        </div>)}
        <div className="jc-labor-footer"><button type="button" disabled={plan.labor.length >= 50} onClick={() => update('labor', [...plan.labor, blankLabor()])}>+ Add labor</button><strong>Planned labor: {money(totals.labor)}</strong></div>
      </section>
      <section className="jc-section"><h3>Other planned costs</h3><div className="jc-fields">
        {[['materials', 'Materials ($)', 'Paint, supplies, consumables, and applicable purchase tax.'], ['subcontractors', 'Subcontractors ($)', 'Outside crews or specialists. Avoid duplicating costs entered as labor.'], ['otherCosts', 'Other direct costs ($)', 'Job-specific rentals, delivery, disposal, and other direct expenses.'], ['salesTax', 'Sales tax included in estimate ($)', `Saved estimate total: ${money(data.quote.grandTotal)}. Included sales tax is excluded from estimated revenue.`]].map(([key, label, help]) => <label key={key}>{label}<input type="number" min="0" max={key === 'salesTax' ? data.quote.grandTotal : 10000000} step="0.01" value={plan[key] ?? ''} onChange={event => update(key, event.target.value)} /><small>{help}</small></label>)}
      </div></section>
      <label className="jc-notes">Planning notes<textarea rows={3} maxLength={5000} value={plan.notes} onChange={event => update('notes', event.target.value)} placeholder="Materials assumptions, labor allowance, supplier quotes…" /></label>
      <label className="jc-review"><input type="checkbox" checked={plan.reviewed} onChange={event => update('reviewed', event.target.checked)} />I have reviewed every cost category, including any zero costs.</label>
      {error && <p className="jc-error" role="alert">{error}</p>}
      {message && <p className="jc-success" role="status">{message}</p>}
      <div className="jc-actions"><button className="jc-save" type="submit" disabled={saving || conflict}>{saving ? 'Saving…' : 'Save cost plan'}</button>{conflict && <button type="button" onClick={reload}>Reload saved plan</button>}<span>Only saved costs are kept with this estimate.</span></div>
    </fieldset>
  </form>;
}

export default function JobCostsPage() {
  const { id } = useParams();
  useEffect(() => { document.title = 'Job Costs | Brushline CRM'; }, []);
  return <div className="jc-page"><Link className="jc-back" to="/crm/estimates/find">← Back to estimates</Link><JobCosts key={id} quoteId={id} /></div>;
}
