import React, { useState } from 'react';
import '../../../Styling/CrmLoading.css';

const money = amount => Number(amount || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function usePackageOptions(initial) {
  const [options, setOptions] = useState(() => {
    if (initial?.packageDraft) return initial.packageDraft;
    const packages = initial?.scopePackages || [];
    const tier = key => packages.find(p => p.key === key);
    const fields = key => ({ scope: tier(key)?.lineItems?.[0]?.description || '', price: String(tier(key)?.total ?? '') });
    return { enabled: !!tier('good'), middle: !!tier('better'), better: fields('better'), best: fields('best') };
  });
  const keys = options.middle ? ['better', 'best'] : ['best'];
  function valid(total) {
    if (!options.enabled) return true;
    let previous = Math.round(total * 100);
    return previous > 0 && keys.every(key => {
      const { scope, price } = options[key];
      const cents = Math.round(Number(price) * 100);
      const ok = scope.trim() && Number.isSafeInteger(cents) && cents > previous && /^\d+(\.\d{1,2})?$/.test(price);
      previous = cents;
      return ok;
    });
  }
  function build(base, fallback = {}) {
    if (!options.enabled) return { scopePackages: [], selectedPackageKey: null, packageBaseTotal: base.total, ...fallback };
    const scopePackages = [{ ...base, key: 'good', label: 'Good' }, ...keys.map(key => {
      const label = key === 'best' ? 'Best' : 'Better';
      const total = Number(options[key].price);
      return { key, label, total, lineItems: [{ id: 'package-' + key, title: label + ' package', description: options[key].scope.trim(), price: total, excluded: false, photos: [] }] };
    })];
    const selected = scopePackages.find(p => p.key === initial?.selectedPackageKey) || scopePackages[0];
    return { scopePackages, selectedPackageKey: selected.key, packageBaseTotal: selected.total, paintAdjustment: 0 };
  }
  return { options, setOptions, keys, valid, build };
}

export default function PackageOptions({ editor, total, measured = false }) {
  const { options, setOptions, keys, valid } = editor;
  const update = patch => setOptions(previous => ({ ...previous, ...patch }));
  return <section className="install-package-editor">
    <label><input type="checkbox" checked={options.enabled} onChange={e => update({ enabled: e.target.checked })} /> Offer Good / Best packages</label>
    <p>Start with two options: Good and Best. Add Better only if you want a third choice.</p>
    {options.enabled && <>
      <p><strong>Good · {money(total)}</strong> — {measured ? 'Uses the measured scope and selected paint. Custom tiers replace the automatic paint and scope choices.' : 'Uses the work items below.'}</p>
      <label><input type="checkbox" checked={options.middle} onChange={e => update({ middle: e.target.checked })} /> Include Better package</label>
      {keys.map(key => {
        const label = key === 'best' ? 'Best' : 'Better';
        const change = patch => update({ [key]: { ...options[key], ...patch } });
        return <div className="install-package-fields" key={key}>
          <label>{label} — complete scope<textarea rows={4} value={options[key].scope} onChange={e => change({ scope: e.target.value })} /></label>
          <label>{label} — total price ($)<input type="number" min="0" step="0.01" value={options[key].price} onChange={e => change({ price: e.target.value })} /></label>
        </div>;
      })}
      {!valid(total) && <p role="status">Enter a positive Good total and a complete scope for each upgrade. Each total must be higher than the previous one.</p>}
    </>}
  </section>;
}
