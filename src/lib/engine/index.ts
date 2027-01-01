import type { DeterministicEngine } from "@/lib/contracts";
import {
  resolveDecision,
  updateItemManually,
  updateRecommendationStatus,
} from "./commands";
import { compileArtifacts } from "./compiler";
import { propagateDependencies } from "./dependencies";
import { verifyEvidence } from "./evidence";
import { validateExtraction } from "./extraction";
import { detectGaps } from "./gaps";
import { validateProjectState } from "./integrity";
import {
  applyProposal,
  buildProposalFromReply,
  validateProposal,
} from "./proposal";
import { prioritizeDecisions } from "./scopeguard";
import { createProjectState } from "./state";

/**
 * Complete deterministic requirements assurance engine conforming to the
 * shared `DeterministicEngine` contract.
 */
export const engine: DeterministicEngine = {
  verifyEvidence,
  validateExtraction,
  detectGaps,
  createProjectState,
  validateProjectState,
  buildProposalFromReply,
  validateProposal,
  applyProposal,
  resolveDecision,
  propagateDependencies,
  prioritizeDecisions,
  compileArtifacts,
  updateItemManually,
  updateRecommendationStatus,
};

export {
  findAllExactOccurrences,
  recoverEvidenceQuote,
  verifyEvidence,
  verifyEvidenceWithRecovery,
} from "./evidence";
export type {
  EvidenceRecoveryKind,
  EvidenceRecoveryRecord,
  RecoveredEvidenceResult,
} from "./evidence";
export { validateExtraction } from "./extraction";
export { createProjectState } from "./state";
export { validateProjectState } from "./integrity";
export { detectGaps } from "./gaps";
export {
  getOpenQuoteBlockers,
  isDecisionRelevantToCurrentScope,
  prioritizeDecisions,
} from "./scopeguard";
export { compileArtifacts } from "./compiler";
export {
  hasDependencyCycle,
  isConditionSatisfied,
  propagateDependencies,
} from "./dependencies";
export {
  applyProposal,
  authorizeProposalPendingChanges,
  buildProposalFromReply,
  validateProposal,
} from "./proposal";
export {
  applyIndependentChangesWithHold,
  partitionProposalByAuthorization,
  rebindHeldProposal,
} from "./partition";
export type {
  ApplyIndependentWithHoldInput,
  ApplyIndependentWithHoldResult,
  HeldDependencyGroup,
  PartitionProposalInput,
  ProposalPartition,
  RebindHeldProposalInput,
} from "./partition";
export {
  applyAuthorizedBatch,
  buildBuilderAuthorizationBinding,
  clearConditionalScope,
  reactivateItemManually,
  removeItem,
  reopenDecision,
  resolveDecision,
  updateItemManually,
  updateRecommendationStatus,
} from "./commands";
export type {
  ApplyAuthorizedBatchInput,
  AuthorizedBatchApproval,
  RemoveItemInput,
  ReopenDecisionInput,
} from "./commands";
export { inferProjectDomain } from "./templates/domains";
export type { ProjectDomain } from "./templates/types";
export {
  canBeClientConfirmed,
  classifyReviewFlagKind,
  ensureSourceSequences,
  fingerprintItemSemantics,
  fingerprintOperation,
  getBudgetConflictStatus,
  getItemConflictStatus,
  getSourceSequenceMap,
  nextSourceSequence,
  resolveEditedProvenance,
} from "./shared";
export type { ContextualSignal, ContextualSignalKind } from "./shared";
