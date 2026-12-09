import React, { useState } from 'react';
import CrmModal from '../../../Components/CrmModal';
import '../../../Styling/LaborPriceCalculator.css';

const money = value => value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function LaborPriceCalculator({ onApply }) {
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState('');
  const [rate, setRate] = useState('');
  const [materials, setMaterials] = useState('');
  const [margin, setMargin] = useState('45');
  const labor = Number(hours) * Number(rate);
  const cost = labor + Number(materials);
  const price = Math.round(cost / (1 - Number(margin) / 100) * 100) / 100;
  const valid = [hours, rate, materials].every(value => Number.isFinite(Number(value)) && Number(value) >= 0)
    && (Number(hours) === 0 || (rate !== '' && Number(rate) > 0))
    && Number(margin) >= 35 && Number(margin) <= 55 && Number.isFinite(price) && price > 0;

  return <>
    <button type="button" className="labor-calculator-trigger" onClick={() => setOpen(true)}>Calculate price</button>
    {open && <CrmModal label="Labor and materials calculator" onMouseDown={() => setOpen(false)}>
      <div className="labor-calculator-modal">
        <h2>Labor & materials calculator</h2>
        <p>Enter costs for this work item. Total labor hours include everyone on the crew: 2 people × 8 hours = 16 hours.</p>
        <div className="labor-calculator-fields">
          <label>Total labor hours<input type="number" min="0" step="0.25" value={hours} onChange={e => setHours(e.target.value)} /></label>
          <label>Labor cost per hour ($)<input type="number" min="0" step="0.01" value={rate} onChange={e => setRate(e.target.value)} /></label>
          <label>Material cost ($)<input type="number" min="0" step="0.01" value={materials} onChange={e => setMaterials(e.target.value)} /></label>
          <label>Profit margin (%)<input type="number" min="35" max="55" step="1" value={margin} onChange={e => setMargin(e.target.value)} /></label>
        </div>
        <p>Choose a margin from 35% to 55%. Selling price = (labor + materials) ÷ (1 − margin).</p>
        <div className="labor-calculator-results" aria-live="polite">
          <span>Labor cost <strong>{money(Number.isFinite(labor) ? labor : 0)}</strong></span>
          <span>Total cost <strong>{money(Number.isFinite(cost) ? cost : 0)}</strong></span>
          <span>Profit <strong>{valid ? money(price - cost) : '—'}</strong></span>
          <span>Selling price <strong>{valid ? money(price) : '—'}</strong></span>
        </div>
        <div className="crm-dialog-actions">
          <button type="button" className="crm-dialog-secondary" onClick={() => setOpen(false)}>Close</button>
          <button type="button" className="crm-dialog-primary" disabled={!valid} onClick={() => { onApply(price.toFixed(2)); setOpen(false); }}>Use price for this item</button>
        </div>
      </div>
    </CrmModal>}
  </>;
}
