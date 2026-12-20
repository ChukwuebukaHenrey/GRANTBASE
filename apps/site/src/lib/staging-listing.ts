import type { PublicDoc } from '../../../../packages/catalogue/src/index.ts';

// Mirror the fee part of app.snapshot_risk for the public snapshot. Other
// risk scores and current publication checks still belong to staging /go.
const negatedFee = /\b(no|without|zero|free of|waived|waiver of|covers?|covered)\s+(?:(?:the|an?|any|your)\s+)?(?:(?:processing|registration|verification|application|admin|administrative)\s+)?fees?\b/gi;
const feeSignal = /\b(processing|registration|verification|application|admin(?:istrative)?)\s+fee\b|\bpay\s+(?:a\s+)?fee\b|\bfee\s+of\s+(?:₦|n|ngn)\s?[0-9]/i;

export function needsStagingFeeReview(d: Pick<PublicDoc, 'fee_required' | 'fee_note' | 'benefit' | 'summary' | 'evidence'>): boolean {
  const wording = [d.fee_note, d.benefit, d.summary, ...(d.evidence ?? []).map(e => e.quote)].filter(Boolean).join(' ');
  return d.fee_required || feeSignal.test(wording.replace(negatedFee, ' '));
}
