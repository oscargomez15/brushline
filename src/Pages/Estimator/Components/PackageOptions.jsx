import React, { useState } from 'react';
import '../../../Styling/CrmLoading.css';

const labels = { good: 'Good', better: 'Better', best: 'Best' };
const order = Object.keys(labels);
const money = amount => Number(amount || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function restore(initial) {
  const draft = initial?.packageDraft;
  if (draft?.tiers) return draft;
  const packages = (initial?.scopePackages || []).filter(p => order.includes(p.key));
  const base = initial?.estimatePackageKey || packages.find(p => p.measured)?.key || 'good';
  const remaining = order.filter(key => key !== base);
  const alternate = [...remaining].reverse().find(key => packages.some(p => p.key === key)) || remaining[1];
  const third = remaining.find(key => key !== alternate);
  const fields = key => {
    const pkg = packages.find(p => p.key === key);
    return draft?.[key] || { scope: pkg?.lineItems?.[0]?.description || '', price: String(pkg?.total ?? '') };
  };
  const tiers = [base, alternate, third];
  return { enabled: draft?.enabled ?? !!packages.length, middle: draft?.middle ?? (packages.length === 3),
    tiers, selected: Math.max(0, tiers.indexOf(initial?.selectedPackageKey)), entries: [null, fields(alternate), fields(third)] };
}

export function usePackageOptions(initial) {
  const [options, setOptions] = useState(() => restore(initial));
  const slots = (options.middle ? [0, 1, 2] : [0, 1]).sort((a, b) => order.indexOf(options.tiers[a]) - order.indexOf(options.tiers[b]));
  function valid(total) {
    if (!options.enabled) return true;
    let previous = 0;
    return slots.every(slot => {
      const entry = options.entries[slot];
      if (entry && (!entry.scope.trim() || !/^\d+(\.\d{1,2})?$/.test(entry.price))) return false;
      const cents = Math.round(Number(entry ? entry.price : total) * 100);
      if (!Number.isSafeInteger(cents) || cents <= previous) return false;
      previous = cents;
      return true;
    });
  }
  function build(base, fallback = {}) {
    if (!options.enabled) return { scopePackages: [], estimatePackageKey: null, selectedPackageKey: null, packageBaseTotal: base.total, ...fallback };
    const scopePackages = slots.map(slot => {
      const key = options.tiers[slot], label = labels[key];
      if (!slot) return { ...base, key, label };
      const entry = options.entries[slot], total = Number(entry.price);
      return { key, label, total, lineItems: [{ id: 'package-' + key, title: label + ' package', description: entry.scope.trim(), price: total, excluded: false, photos: [] }] };
    });
    const selected = scopePackages.find(p => p.key === options.tiers[options.selected]) || scopePackages.find(p => p.key === options.tiers[0]);
    return { scopePackages, estimatePackageKey: options.tiers[0], selectedPackageKey: selected.key, packageBaseTotal: selected.total, paintAdjustment: 0 };
  }
  return { options, setOptions, slots, valid, build };
}

export default function PackageOptions({ editor, total, measured = false }) {
  const { options, setOptions, slots, valid } = editor;
  const update = patch => setOptions(previous => ({ ...previous, ...patch }));
  const assign = (slot, key) => {
    const tiers = [...options.tiers];
    const other = tiers.indexOf(key);
    [tiers[slot], tiers[other]] = [tiers[other], tiers[slot]];
    update({ tiers });
  };
  const selector = (slot, caption) => <label>{caption}
    <select value={options.tiers[slot]} onChange={e => assign(slot, e.target.value)}>
      {order.map(key => <option key={key} value={key}>{labels[key]}</option>)}
    </select>
  </label>;
  return <section className="install-package-editor">
    <label><input type="checkbox" checked={options.enabled} onChange={e => update({ enabled: e.target.checked })} /> Offer package choices</label>
    <p>Choose two or three tiers. Selecting a tier already in use swaps the labels and keeps each scope with its price.</p>
    {options.enabled && <>
      <div className="install-package-fields">
        {selector(0, 'This estimate’s tier')}
        <p><strong>{labels[options.tiers[0]]} · {money(total)}</strong> — {measured ? 'Uses the measured scope and selected paint. Custom tiers replace the automatic paint and scope choices.' : 'Uses the work items below.'}</p>
      </div>
      <label><input type="checkbox" checked={options.middle} onChange={e => update({ middle: e.target.checked })} /> Include a third package</label>
      {[1, 2].slice(0, slots.length - 1).map(slot => {
        const label = labels[options.tiers[slot]], entry = options.entries[slot];
        const change = patch => update({ entries: options.entries.map((item, i) => i === slot ? { ...item, ...patch } : item) });
        return <div className="install-package-fields" key={slot}>
          {selector(slot, slot === 1 ? 'Second option’s tier' : 'Third option’s tier')}
          <label>{label} — complete scope<textarea rows={4} value={entry.scope} onChange={e => change({ scope: e.target.value })} /></label>
          <label>{label} — total price ($)<input type="number" min="0" step="0.01" value={entry.price} onChange={e => change({ price: e.target.value })} /></label>
        </div>;
      })}
      {!valid(total) && <p role="status">Enter a complete scope and positive price for each option. Prices must increase in this order: {slots.map(slot => labels[options.tiers[slot]]).join(' → ')}.</p>}
    </>}
  </section>;
}
