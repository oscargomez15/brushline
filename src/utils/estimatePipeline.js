const PIPELINE_STAGES = [
  { id: 'preparing', label: 'Preparing Estimate', color: '#64748b' },
  { id: 'sent', label: 'Estimate Sent', color: '#2563eb' },
  { id: 'discussing', label: 'Discussing / Revising', color: '#7c3aed' },
  { id: 'verbal', label: 'Verbal Yes', color: '#0891b2' },
  { id: 'won', label: 'Approved / Won', color: '#059669' },
  { id: 'on_hold', label: 'On Hold', color: '#b45309' },
  { id: 'lost', label: 'Lost', color: '#be123c' },
];
const LOST_REASONS = ['Price', 'Chose another contractor', 'Timing', 'Project canceled', 'No response after follow-up', 'Other'];
function pipelineStage(quote, plan, followUp) {
  if (String(quote.status).toLowerCase() === 'approved') return 'won';
  if (PIPELINE_STAGES.some(stage => stage.id === plan?.stage && stage.id !== 'won')) return plan.stage;
  if (['declined', 'rejected', 'cancelled', 'canceled'].includes(quote.status)) return 'lost';
  if (followUp?.state === 'verbal') return 'verbal';
  if (followUp?.state === 'declined') return 'lost';
  if (followUp?.state === 'paused') return 'on_hold';
  return quote.status === 'draft' ? 'preparing' : 'sent';
}
function validatePipeline(input) {
  if (!input || !PIPELINE_STAGES.some(stage => stage.id === input.stage)) throw new Error('Choose a valid pipeline stage.');
  const clean = (value, max, label) => {
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > max) throw new Error(`${label} is too long or invalid.`);
    return value.trim();
  };
  const result = { stage: input.stage, nextAction: clean(input.nextAction, 200, 'Next action'), followUpDate: clean(input.followUpDate, 10, 'Follow-up date'), notes: clean(input.notes, 2000, 'Notes'), lostReason: clean(input.lostReason, 100, 'Lost reason') };
  if (result.followUpDate && (!/^\d{4}-\d{2}-\d{2}$/.test(result.followUpDate) || !Number.isFinite(Date.parse(result.followUpDate)) || new Date(result.followUpDate).toISOString().slice(0, 10) !== result.followUpDate)) throw new Error('Enter a valid follow-up date.');
  if (result.stage === 'on_hold' && (!result.notes || !result.followUpDate)) throw new Error('Add a reason and a follow-up date for an on-hold job.');
  if (result.stage === 'lost' && !LOST_REASONS.includes(result.lostReason)) throw new Error('Choose a reason for losing this job.');
  if (result.stage === 'lost' && result.lostReason === 'Other' && !result.notes) throw new Error('Explain the lost reason in the notes.');
  if (result.stage !== 'lost') result.lostReason = '';
  return result;
}
module.exports = { PIPELINE_STAGES, LOST_REASONS, pipelineStage, validatePipeline };
