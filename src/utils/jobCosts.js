// Shared by the CRM and its private cost-plan endpoint.
const roundMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;

function normalizeCostPlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('A cost plan is required.');
  const number = (value, label, max = 10000000) => {
    if (value === '' || value == null) return null;
    if (!['number', 'string'].includes(typeof value) || (typeof value === 'string' && !/^\d+(\.\d{1,2})?$/.test(value))) throw new Error(`${label} must be a nonnegative number with up to two decimal places.`);
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max || Math.abs(n - roundMoney(n)) > 0.000001) throw new Error(`${label} is outside the allowed range.`);
    return n;
  };
  if (!Array.isArray(input.labor) || input.labor.length > 50) throw new Error('Use up to 50 labor entries.');
  const labor = input.labor.map(row => {
    if (!row || typeof row !== 'object') throw new Error('Invalid labor entry.');
    if (typeof row.description !== 'string' || row.description.length > 120) throw new Error('Labor descriptions must be 120 characters or fewer.');
    return { description: row.description.trim(), hours: number(row.hours, 'Labor hours', 100000), hourlyCost: number(row.hourlyCost, 'Hourly cost', 10000) };
  });
  const plan = { labor, materials: number(input.materials, 'Materials'), subcontractors: number(input.subcontractors, 'Subcontractors'), otherCosts: number(input.otherCosts, 'Other direct costs'), salesTax: number(input.salesTax, 'Included sales tax'), reviewed: input.reviewed === true, notes: input.notes || '' };
  if (typeof plan.notes !== 'string' || plan.notes.length > 5000) throw new Error('Notes must be 5,000 characters or fewer.');
  const complete = [plan.materials, plan.subcontractors, plan.otherCosts, plan.salesTax].every(v => v !== null) && labor.every(row => row.hours !== null && row.hourlyCost !== null);
  if (plan.reviewed && !complete) throw new Error('Enter every cost category, using 0 where none is expected, before marking the plan reviewed.');
  return plan;
}

function calculateJobCosts(plan, quoteTotal) {
  const labor = roundMoney(plan.labor.reduce((sum, row) => sum + roundMoney((Number(row.hours) || 0) * (Number(row.hourlyCost) || 0)), 0));
  const totalCosts = roundMoney(labor + (Number(plan.materials) || 0) + (Number(plan.subcontractors) || 0) + (Number(plan.otherCosts) || 0));
  const revenue = roundMoney(Number(quoteTotal) - (Number(plan.salesTax) || 0));
  const complete = [plan.materials, plan.subcontractors, plan.otherCosts, plan.salesTax].every(v => v !== null && v !== '') && plan.labor.every(row => row.hours !== null && row.hours !== '' && row.hourlyCost !== null && row.hourlyCost !== '');
  const ready = plan.reviewed && complete && Number.isFinite(revenue) && revenue >= 0;
  const profit = ready ? roundMoney(revenue - totalCosts) : null;
  return { labor, totalCosts, revenue, profit, margin: ready && revenue > 0 ? roundMoney(profit / revenue * 100) : null };
}

module.exports = { normalizeCostPlan, calculateJobCosts };
