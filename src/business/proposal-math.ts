// Proposal (quote) helpers shared with the renderer. Totals reuse invoice-math's computeTotals.

import type { ProposalDisplayStatus, ProposalSection, ProposalStatus } from './types';

/** The sections a new proposal starts with; the user can rename, reorder or remove them. */
export const DEFAULT_SECTIONS: readonly ProposalSection[] = [
  { heading: 'Introduction', body: '' },
  { heading: 'Scope', body: '' },
  { heading: 'Timeline', body: '' },
  { heading: 'Terms', body: '' },
];

export const MAX_SECTIONS = 20;

/** A draft or sent proposal whose valid-until date has passed is expired. Answered ones never are. */
export function proposalStatus(p: { status: ProposalStatus; validUntil: string }, today: string): ProposalDisplayStatus {
  return (p.status === 'draft' || p.status === 'sent') && p.validUntil < today ? 'expired' : p.status;
}

/** Still waiting for an answer and not expired. */
export const isOpenProposal = (p: { status: ProposalStatus; validUntil: string }, today: string): boolean =>
  (p.status === 'draft' || p.status === 'sent') && p.validUntil >= today;
