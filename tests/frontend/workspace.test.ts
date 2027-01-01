import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/lib/storage';
import {
  applyAuthorizedBatch,
  applyProposal,
  authorizeProposalPendingChanges,
  buildBuilderAuthorizationBinding,
  buildProposalFromReply,
  clearConditionalScope,
  compileArtifacts,
  createProjectState,
  getOpenQuoteBlockers,
  reactivateItemManually,
  removeItem,
  reopenDecision,
  resolveDecision,
  updateItemManually,
} from '@/lib/engine';
import {
  briefSampleReplyDraft,
  briefSampleReplyText,
  briefSampleState,
  briefSampleText,
  briefSampleUncertainReplyText,
  exampleReplySource,
} from '@/features/workspace/example';
import {
  deleteProjectState,
  detectCrossTabVersionConflict,
  formatProjectJson,
  isVersionConflictError,
  listAllSavedProjects,
  loadProjectStateById,
  loadSessionNavState,
  parseImportedProject,
  reconcileNavState,
  saveProjectState,
  saveSessionNavState,
} from '@/features/workspace/persistence';
import {
  PRIORITY_META,
  PRIORITY_OPTIONS,
} from '@/features/workspace/PrioritySelector';
import {
  addAppWarnings,
  addProjectWarnings,
  advisoryReviewFlags,
  buildChecklistCopyText,
  buildFilteredProposal,
  buildHighlightSegments,
  buildStructuredBrief,
  canManuallyReactivateItem,
  classifyRequirementType,
  clearAppWarnings,
  clearProjectWarnings,
  computeReadiness,
  conditionalScopeEntries,
  conditionalScopeItemIds,
  confirmedItems,
  createScopedWarningStore,
  dashboardReadinessStatus,
  describePendingOperation,
  explainAmbiguity,
  formatStateChangeLabel,
  groupProposalChanges,
  hasVerifiedSourceLink,
  highPriorityReason,
  highlightsForSource,
  inactiveItems,
  itemColumnKind,
  migrateProjectWarnings,
  missingDecisions,
  orderedChecklistRows,
  persistentReviewGates,
  resolveDecisionPriority,
  resolvedSpecifications,
  suggestionGuidanceForMissing,
  summarizeWarnings,
  supersededItems,
  unclearItems,
  warningsForProject,
} from '@/features/workspace/selectors';

function createMemoryStorage(): StorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe('BriefReady frontend selectors & source highlighting', () => {
  it('highlights exact confirmed and unclear phrases without inventing missing highlights', () => {
    const project = briefSampleState('proj-highlight-test');
    const source = project.sources[0]!;
    expect(source.text).toBe(briefSampleText);

    const spans = highlightsForSource(project, source);
    const segments = buildHighlightSegments(source.text, spans);

    // Reconstructed text must match original request verbatim, character for character
    expect(segments.map((s) => s.text).join('')).toBe(briefSampleText);

    const confirmedTexts = segments
      .filter((s) => s.highlight?.kind === 'confirmed')
      .map((s) => s.text);
    const unclearTexts = segments
      .filter((s) => s.highlight?.kind === 'unclear')
      .map((s) => s.text);

    expect(confirmedTexts).toEqual([
      'restaurant website',
      'product catalogue',
      'contact form',
    ]);
    expect(unclearTexts).toEqual(['modern', 'ASAP']);

    // Missing decisions must never appear in highlight spans
    const missingIds = new Set(missingDecisions(project).map((d) => d.id));
    for (const span of spans) {
      expect(missingIds.has(span.itemId)).toBe(false);
    }
  });

  it('classifies three Kanban columns accurately and keeps Missing guidance clean', () => {
    const project = briefSampleState('proj-kanban-test');
    expect(confirmedItems(project).map((i) => i.title)).toEqual([
      'Restaurant website',
      'Product catalogue',
      'Contact form',
    ]);
    expect(unclearItems(project).map((i) => i.title)).toEqual([
      'Design style',
      'Delivery timeline',
    ]);

    const missing = missingDecisions(project);
    expect(missing.length).toBeGreaterThanOrEqual(3);
    for (const dec of missing) {
      const guidance = suggestionGuidanceForMissing(dec);
      expect(guidance.length).toBeGreaterThan(5);
      expect(guidance).not.toMatch(/not specified|original phrase|to be confirmed/i);
    }
  });

  it('disambiguates repeated quotes using exact UTF-16 offsets', () => {
    const repeatedText = 'Build a simple website with a simple menu.';
    const firstSimple = repeatedText.indexOf('simple');
    const secondSimple = repeatedText.lastIndexOf('simple');

    const segments = buildHighlightSegments(repeatedText, [
      {
        itemId: 'item_2',
        start: secondSimple,
        end: secondSimple + 'simple'.length,
        kind: 'unclear',
        title: 'Menu simplicity',
      },
    ]);

    expect(segments.map((s) => s.text).join('')).toBe(repeatedText);
    const highlighted = segments.filter((s) => s.highlight !== null);
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]!.start).toBe(secondSimple);
    expect(highlighted[0]!.start).not.toBe(firstSimple);
  });
});

describe('BriefReady multi-project persistence & contract round-trips', () => {
  it('preserves multiple saved projects without deleting others on save', () => {
    const adapter = createMemoryStorage();
    const p1 = briefSampleState('proj-alpha');
    const p2 = briefSampleState('proj-beta');

    expect(saveProjectState(p1, adapter).ok).toBe(true);
    expect(saveProjectState(p2, adapter).ok).toBe(true);

    const listed = listAllSavedProjects(adapter);
    expect(listed.error).toBeNull();
    expect(listed.projects.map((p) => p.id).sort()).toEqual([
      'proj-alpha',
      'proj-beta',
    ]);

    // Deleting one leaves the other intact
    expect(deleteProjectState('proj-alpha', adapter).ok).toBe(true);
    const afterDelete = listAllSavedProjects(adapter);
    expect(afterDelete.projects.map((p) => p.id)).toEqual(['proj-beta']);
  });

  it('round-trips PendingChange and deactivationOrigin through storage unchanged', () => {
    const adapter = createMemoryStorage();
    const base = briefSampleState('proj-pending-roundtrip');
    const uncertainProposal = buildProposalFromReply({
      project: base,
      source: exampleReplySource('2026-12-31T11:00:00.000Z', briefSampleUncertainReplyText),
      replyDraft: briefSampleReplyDraft(base, briefSampleUncertainReplyText),
      proposalId: 'prop-uncertain-1',
    });
    expect(uncertainProposal.ok).toBe(true);
    if (!uncertainProposal.ok) return;

    const applied = applyProposal({
      project: base,
      proposal: uncertainProposal.value,
      now: '2026-12-31T11:01:00.000Z',
      revisionId: 'rev-uncertain-1',
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const pendingDec = applied.value.decisions.find((d) => d.pendingChange);
    expect(pendingDec?.pendingChange?.status).toBe('pending');

    expect(saveProjectState(applied.value, adapter).ok).toBe(true);
    const loaded = listAllSavedProjects(adapter);
    const reloadedPending = loaded.projects[0]?.decisions.find(
      (d) => d.pendingChange
    );
    expect(reloadedPending?.pendingChange).toEqual(pendingDec?.pendingChange);
  });
});

describe('BriefReady PR #6 & ClarifyLoop frontend flows', () => {
  it('supports controlled removeItem (supersede) and reopenDecision without data loss', () => {
    const project = briefSampleState('proj-commands');
    const contact = project.items.find((i) => i.title === 'Contact form')!;

    const removed = removeItem({
      project,
      itemId: contact.id,
      now: '2026-12-31T12:00:00.000Z',
      revisionId: 'rev-rm-1',
    });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;

    expect(confirmedItems(removed.value).some((i) => i.id === contact.id)).toBe(
      false
    );
    expect(supersededItems(removed.value).some((i) => i.id === contact.id)).toBe(
      true
    );

    const dec = removed.value.decisions.find((d) => d.status === 'open')!;
    const resolved = resolveDecision({
      project: removed.value,
      decisionId: dec.id,
      answer: { optionId: null, text: 'Launch 15 Oct', evidence: [] },
      now: '2026-12-31T12:05:00.000Z',
      revisionId: 'rev-res-1',
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    const reopened = reopenDecision({
      project: resolved.value,
      decisionId: dec.id,
      now: '2026-12-31T12:10:00.000Z',
      revisionId: 'rev-reopen-1',
    });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(
      reopened.value.decisions.find((d) => d.id === dec.id)?.status
    ).toBe('open');
  });

  it('groups ClarifyLoop proposals atomically and builds confirmed-only structured briefs', () => {
    const project = briefSampleState('proj-clarify');
    const built = buildProposalFromReply({
      project,
      source: exampleReplySource('2026-12-31T12:00:00.000Z', briefSampleReplyText),
      replyDraft: briefSampleReplyDraft(project, briefSampleReplyText),
      proposalId: 'prop-def-1',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const rows = groupProposalChanges(project, built.value);
    expect(rows.length).toBeGreaterThan(0);

    const filtered = buildFilteredProposal(project, built.value, rows);
    const applied = applyProposal({
      project,
      proposal: filtered,
      now: '2026-12-31T12:01:00.000Z',
      revisionId: 'rev-def-1',
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const brief = buildStructuredBrief(
      applied.value,
      'Olive & Co.',
      'Restaurant website'
    );
    expect(brief).toContain('Client: Olive & Co.');
    expect(brief).toContain('Project: Restaurant website');
    expect(brief).toContain('• Restaurant website');
    expect(brief).toContain('To be confirmed');

    const readiness = computeReadiness(applied.value);
    expect(['Ready to quote', 'Review required', 'Not ready to quote']).toContain(
      readiness.statusLabel
    );
  });

  it('keeps unreviewed live items out of confirmed deliverables checklist', () => {
    const fresh = createProjectState({
      projectId: 'proj-fresh-unreviewed',
      source: {
        id: 'src-1',
        kind: 'initial',
        text: briefSampleText,
        createdAt: '2026-12-31T10:00:00.000Z',
      },
      draft: {
        projectTitle: 'Fresh Restaurant',
        items: [
          {
            tempId: 'i1',
            title: 'Restaurant website',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['restaurant website'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
      },
      now: '2026-12-31T10:00:00.000Z',
    });
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;

    const readiness = computeReadiness(fresh.value);
    expect(readiness.confirmedPendingReviewCount).toBe(1);
    expect(readiness.confirmedReviewedCount).toBe(0);
  });

  it('synchronizes resolved specifications, manual checklist ordering, and copy text cleanly', () => {
    const project = briefSampleState('proj-checklist-sync');
    const deadlineDec = project.decisions.find((d) =>
      /delivery date|deadline/i.test(`${d.title} ${d.question}`)
    )!;

    // Resolve deadline with verified client evidence via ClarifyLoop
    const built = buildProposalFromReply({
      project,
      source: {
        id: 'reply-date-1',
        kind: 'reply',
        text: 'We need it live by 15 January.',
        createdAt: '2026-12-31T13:00:00.000Z',
      },
      replyDraft: {
        summary: 'Client confirmed 15 January delivery date',
        newItems: [],
        itemUpdates: [],
        decisionResolutions: [
          {
            targetDecisionId: deadlineDec.id,
            selectedOptionId: null,
            customAnswerText: '15 January',
            evidenceQuotes: ['We need it live by 15 January.'],
          },
        ],
        newDecisions: [],
        newRecommendations: [],
      },
      proposalId: 'prop-date-1',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const applied = applyProposal({
      project,
      proposal: built.value,
      now: '2026-12-31T13:01:00.000Z',
      revisionId: 'rev-date-1',
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    // Resolved specification appears with clientConfirmed=true and leaves unresolved list
    const specs = resolvedSpecifications(applied.value);
    expect(specs).toHaveLength(1);
    expect(specs[0]!.value).toBe('15 January');
    expect(specs[0]!.clientConfirmed).toBe(true);

    // Resolve a second decision WITHOUT client evidence (manual note)
    const pagesDec = applied.value.decisions.find(
      (d) => d.status === 'open' && /pages/i.test(`${d.title} ${d.question}`)
    )!;
    const manualRes = resolveDecision({
      project: applied.value,
      decisionId: pagesDec.id,
      answer: { optionId: null, text: 'Home, Menu, Contact', evidence: [] },
      now: '2026-12-31T13:02:00.000Z',
      revisionId: 'rev-pages-1',
    });
    expect(manualRes.ok).toBe(true);
    if (!manualRes.ok) return;

    const allSpecs = resolvedSpecifications(manualRes.value);
    const manualSpec = allSpecs.find((s) => s.decisionId === pagesDec.id);
    expect(manualSpec?.clientConfirmed).toBe(false);

    // Brief distinguishes verified vs manual-awaiting-confirmation
    const brief = buildStructuredBrief(
      manualRes.value,
      'Olive & Co.',
      'Restaurant website'
    );
    expect(brief).toContain('Dates and deadlines: 15 January');
    expect(brief).toContain(
      'Required pages: Home, Menu, Contact (manually added — awaiting client confirmation)'
    );

    // Ordered checklist keeps confirmed vs manual internal tasks distinct & formats copy text
    const confirmed = confirmedItems(manualRes.value);
    const meta = {
      id: manualRes.value.id,
      clientId: 'client-olive',
      name: 'Restaurant website',
      color: 'cobalt' as const,
      createdAt: '2026-12-31T10:00:00.000Z',
      updatedAt: '2026-12-31T13:02:00.000Z',
      draftRequestText: briefSampleText,
      analysisOutdated: false,
      completedItemIds: [confirmed[2]!.id],
      manualChecklistItems: [
        {
          id: 'task-staging',
          text: 'Set up staging preview',
          createdAt: '2026-12-31T13:02:00.000Z',
        },
      ],
      checklistOrder: [
        confirmed[2]!.id,
        'task-staging',
        confirmed[0]!.id,
        confirmed[1]!.id,
      ],
      customQuestions: [],
      questionTextOverrides: {},
      hiddenDecisionIds: [],
      briefDraft: null,
      customBriefSections: [],
    };

    const ordered = orderedChecklistRows(manualRes.value, meta);
    expect(ordered.map((r) => r.id)).toEqual([
      confirmed[2]!.id,
      'task-staging',
      confirmed[0]!.id,
      confirmed[1]!.id,
    ]);
    expect(ordered[1]!.kind).toBe('manual');

    const copied = buildChecklistCopyText(manualRes.value, meta);
    expect(copied).toContain('PROJECT CHECKLIST');
    expect(copied).toContain('☑ Contact form');
    expect(copied).toContain('☐ Restaurant website');
    expect(copied).toContain('Internal tasks (manually added):');
    expect(copied).toContain('☐ Set up staging preview');
    expect(copied).toContain('• Delivery date: 15 January');
    expect(copied).toContain(
      '• Required pages: Home, Menu, Contact (awaiting client confirmation)'
    );
    expect(copied).toContain('Pending clarifications:');
    expect(copied).toContain('— To be confirmed');
  });

  it('classifies all five confirmed requirement types dynamically and maps Clarification Priority', () => {
    const fullText =
      'Build a modern, simple five-page restaurant website with an online booking system. Keep the budget under ₹20,000 and deliver by 20 January. I will provide all images and content.';
    const created = createProjectState({
      projectId: 'proj-5-types',
      source: {
        id: 'src-5-types',
        kind: 'initial',
        text: fullText,
        createdAt: '2026-12-31T10:00:00.000Z',
      },
      draft: {
        projectTitle: 'Five-page restaurant website',
        items: [
          {
            tempId: 'i1',
            title: 'Five-page restaurant website',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['five-page restaurant website'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i2',
            title: 'Online booking system',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['online booking system'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i3',
            title: 'Budget under ₹20,000',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['under ₹20,000'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i4',
            title: '20 January',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['20 January'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i5',
            title: 'Client provides all images and content',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['I will provide all images and content.'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i6',
            title: 'Design style',
            description: '',
            commitment: 'tentative',
            specStatus: 'under-specified',
            evidenceQuotes: ['modern, simple'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [
          {
            tempId: 'd_high',
            title: 'Booking confirmation flow',
            question: 'How should bookings be confirmed?',
            linkedItemTempIds: ['i2'],
            evidenceQuotes: ['online booking system'],
            origin: 'missing',
            impact: 'quote-blocking',
            options: [
              { tempId: 'o_auto', label: 'Instant email' },
              { tempId: 'o_manual', label: 'Manual approval' },
            ],
          },
          {
            tempId: 'd_med',
            title: 'Design references',
            question: 'Which design references do you prefer?',
            linkedItemTempIds: ['i6'],
            evidenceQuotes: ['modern, simple'],
            origin: 'ambiguity',
            impact: 'effort-shaping',
            options: [],
          },
          {
            tempId: 'd_low',
            title: 'Animation preference',
            question: 'Do you have a preferred animation style?',
            linkedItemTempIds: [],
            evidenceQuotes: [],
            origin: 'missing',
            impact: 'detail',
            options: [],
          },
        ],
        dependencies: [],
        recommendations: [],
      },
      now: '2026-12-31T10:00:00.000Z',
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const confirmed = confirmedItems(created.value);
    expect(confirmed.map((i) => classifyRequirementType(i))).toEqual([
      'Deliverable',
      'Feature',
      'Constraint',
      'Date',
      'Responsibility',
    ]);

    const unclear = unclearItems(created.value);
    expect(explainAmbiguity(unclear[0]!)).toContain('subjective');

    // Reviewed confirmed item stays confirmed even when an open reviewFlag exists (PR #10 rule)
    const flaggedState = {
      ...created.value,
      reviewFlags: [
        {
          id: 'f-reviewed',
          itemId: confirmed[0]!.id,
          reason: 'waiting change',
          status: 'open' as const,
        },
      ],
    };
    expect(
      itemColumnKind(flaggedState, { ...confirmed[0]!, reviewStatus: 'reviewed' })
    ).toBe('confirmed');

    // Clarification Priority mapping & manual overrides
    const decHigh = created.value.decisions.find((d) =>
      d.title.includes('Booking')
    )!;
    const decMed = created.value.decisions.find((d) =>
      d.title.includes('Design')
    )!;
    const decLow = created.value.decisions.find((d) =>
      d.title.includes('Animation')
    )!;

    expect(resolveDecisionPriority(created.value, decHigh)).toBe('high');
    expect(resolveDecisionPriority(created.value, decMed)).toBe('medium');
    expect(resolveDecisionPriority(created.value, decLow)).toBe('low');
    expect(highPriorityReason(created.value, decHigh)).toBeTruthy();

    // Manual override respected
    expect(
      resolveDecisionPriority(created.value, decLow, { [decLow.id]: 'high' })
    ).toBe('high');
  });

  it('preserves existing project state when an overwrite save fails (no delete-before-write)', () => {
    const store = new Map<string, string>();
    const normalAdapter = {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    const original = briefSampleState('proj_overwrite_safe');
    expect(saveProjectState(original, normalAdapter).ok).toBe(true);

    const failingAdapter = {
      ...normalAdapter,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const replacement = { ...original, title: 'Replaced Title' };
    // Routine save rejects divergent same-version writes without allowOverwrite
    const blockedRoutine = saveProjectState(replacement, normalAdapter);
    expect(blockedRoutine.ok).toBe(false);
    if (!blockedRoutine.ok) {
      expect(blockedRoutine.error.code).toBe('VERSION_CONFLICT');
    }

    // Even when explicitly confirmed with allowOverwrite, a storage write failure preserves prior state
    const failed = saveProjectState(replacement, failingAdapter, {
      allowOverwrite: true,
    });
    expect(failed.ok).toBe(false);

    // Original persisted project must still be intact with zero data loss.
    const list = listAllSavedProjects(normalAdapter);
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0]?.title).toBe(original.title);
  });

  it('keeps decision open with warnings when a pasted manual quote contains hedging', () => {
    const base = briefSampleState('proj_hedged_manual');
    const openDec = base.decisions.find((d) => d.status === 'open')!;
    const hedgedQuote = 'Maybe we will use WhatsApp later, not sure yet.';
    const now = '2026-12-31T16:00:00.000Z';

    const built = buildProposalFromReply({
      project: base,
      source: { id: 'reply_hedged', kind: 'reply', text: hedgedQuote, createdAt: now },
      replyDraft: {
        summary: 'Client hedged on decision',
        newItems: [],
        itemUpdates: [],
        decisionResolutions: [
          {
            targetDecisionId: openDec.id,
            selectedOptionId: openDec.options[0]?.id ?? null,
            customAnswerText: openDec.options[0] ? null : 'WhatsApp',
            evidenceQuotes: [hedgedQuote],
          },
        ],
        newDecisions: [],
        newRecommendations: [],
      },
      proposalId: 'prop_hedged_manual',
    });

    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const applied = applyProposal({
      project: base,
      proposal: built.value,
      now,
      revisionId: 'rev_hedged_manual',
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const after = applied.value.decisions.find((d) => d.id === openDec.id)!;
    // Decision must remain open (not falsely reported as resolved) and emit warnings.
    expect(after.status).not.toBe('resolved');
    expect([...built.warnings, ...applied.warnings].length).toBeGreaterThan(0);
  });

  it('fixes readiness singular/plural wording, separates non-quotation review status, and formats revision labels accurately', () => {
    const base = briefSampleState('proj_wording_fixes');

    // Scenario: all quote-blocking decisions resolved, only 1 invalidated pendingChange remains
    const withOneInvalidated = {
      ...base,
      decisions: base.decisions.map((d, idx) =>
        idx === 0
          ? {
              ...d,
              status: 'resolved' as const,
              impact: 'effort-shaping' as const,
              answer: { optionId: null, text: 'Resolved', evidence: [] },
            pendingChange: {
              id: 'pc_test_1',
              targetItemId: base.items[0]!.id,
              operation: {
                kind: 'supersede' as const,
                previousLifecycle: 'active' as const,
              },
              proposalEvidence: [],
              acceptOptionId: 'opt_acc',
              status: 'invalidated' as const,
              statusReason: 'Target changed',
            },
            }
          : {
              ...d,
              status: 'resolved' as const,
              answer: { optionId: null, text: 'Resolved', evidence: [] },
            }
      ),
    };

    const readiness = computeReadiness(withOneInvalidated);
    expect(readiness.quoteBlockersCount).toBe(0);
    expect(readiness.invalidatedChangesCount).toBe(1);
    expect(readiness.statusLabel).toBe('Review required');
    expect(readiness.explanation).toContain('1 pending change is outdated and needs review.');
    expect(readiness.explanation).not.toContain('need manual review');

    // Semantic revision labels distinguish pure review checks from requirement edits
    expect(
      formatStateChangeLabel({
        type: 'update_item',
        itemId: 'i1',
        previous: { reviewStatus: 'pending' },
        next: { reviewStatus: 'reviewed' },
      })
    ).toBe('Requirement reviewed');
    expect(
      formatStateChangeLabel({
        type: 'update_item',
        itemId: 'i1',
        previous: { title: 'Old title' },
        next: { title: 'New title' },
      })
    ).toBe('Requirement updated');

    // Verified EvidenceLock link check requires exact UTF-16 match in source
    const confirmed = confirmedItems(base)[0]!;
    expect(hasVerifiedSourceLink(base, confirmed)).toBe(true);
    expect(
      hasVerifiedSourceLink(base, {
        ...confirmed,
        evidence: [
          {
            sourceId: confirmed.evidence[0]!.sourceId,
            quote: 'fabricated quote not in source',
            start: 0,
            end: 30,
          },
        ],
      })
    ).toBe(false);

    // Warning summary never shows quotation wording for storage/generic warnings
    const genericSummary = summarizeWarnings([
      'Could not save project to browser storage (QuotaExceededError).',
    ]);
    expect(genericSummary).not.toBeNull();
    expect(genericSummary!.headline).toBe('1 saved project notice.');
    expect(genericSummary!.subtext).not.toMatch(/price|quot/i);
    expect(genericSummary!.linkToQuestions).toBe(false);
    expect(genericSummary!.details).toHaveLength(1);
  });
});

describe('BriefReady E12.1 explicit authorization & governed scope reconciliation', () => {
  const T1 = '2027-01-01T10:00:00.000Z';
  const T2 = '2027-01-01T11:00:00.000Z';
  const T3 = '2027-01-01T12:00:00.000Z';

  function makeBudgetPendingProject() {
    const init = createProjectState({
      projectId: 'proj_e12_budget',
      now: T1,
      source: {
        id: 'src_1',
        kind: 'initial',
        text: 'Build a restaurant website. Budget is INR 20,000.',
        createdAt: T1,
      },
      draft: {
        projectTitle: 'Restaurant Site',
        items: [
          {
            tempId: 'i1',
            title: 'Budget is INR 20,000',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['Budget is INR 20,000'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
      },
    });
    if (!init.ok) throw new Error(init.error.message);
    const reviewed = updateItemManually({
      project: init.value,
      itemId: init.value.items[0]!.id,
      patch: { reviewStatus: 'reviewed' },
      now: T1,
      revisionId: 'rev_review',
    });
    if (!reviewed.ok) throw new Error(reviewed.error.message);

    // Tentative budget revision -> held as pendingChange while INR 20,000 stays agreed
    const tentProp = buildProposalFromReply({
      project: reviewed.value,
      source: {
        id: 'src_2',
        kind: 'reply',
        text: 'Maybe increase the budget to INR 25,000, not sure yet.',
        createdAt: T2,
      },
      proposalId: 'prop_tent',
      replyDraft: {
        summary: 'Tentative budget increase',
        newItems: [],
        itemUpdates: [
          {
            targetItemId: reviewed.value.items[0]!.id,
            title: 'Budget is INR 25,000',
            evidenceQuotes: ['Maybe increase the budget to INR 25,000'],
          },
        ],
        decisionResolutions: [],
        newDecisions: [],
        newRecommendations: [],
      },
    });
    if (!tentProp.ok) throw new Error(tentProp.error.message);
    const withPending = applyProposal({
      project: reviewed.value,
      proposal: tentProp.value,
      now: T2,
      revisionId: 'rev_pending',
    });
    if (!withPending.ok) throw new Error(withPending.error.message);
    return withPending.value;
  }

  it('requires explicit builder verification for pending revisions while preserving agreed scope and blocking unrelated replies', () => {
    const project = makeBudgetPendingProject();
    const pendingDec = project.decisions.find((d) => d.pendingChange?.status === 'pending')!;
    const pc = pendingDec.pendingChange!;

    // Before approval: INR 20,000 stays in agreed checklist
    const preCompiled = compileArtifacts(project);
    expect(preCompiled.ok).toBe(true);
    if (preCompiled.ok) {
      expect(preCompiled.value.checklist.map((c) => c.text)).toContain('Budget is INR 20,000');
    }

    const diff = describePendingOperation(project, pc);
    expect(diff.before).toBe('Budget is INR 20,000');
    expect(diff.after).toBe('Budget is INR 25,000');

    // Unrelated affirmative reply ("Yes, the logo looks great.") must NEVER auto-apply
    const unrelatedProp = buildProposalFromReply({
      project,
      source: {
        id: 'src_unrelated',
        kind: 'reply',
        text: 'Yes, the logo looks great.',
        createdAt: T3,
      },
      proposalId: 'prop_unrelated',
      replyDraft: {
        summary: 'Unrelated yes',
        newItems: [],
        itemUpdates: [],
        decisionResolutions: [
          {
            targetDecisionId: pendingDec.id,
            selectedOptionId: pc.acceptOptionId,
            customAnswerText: null,
            evidenceQuotes: ['Yes, the logo looks great.'],
          },
        ],
        newDecisions: [],
        newRecommendations: [],
      },
    });
    expect(unrelatedProp.ok).toBe(true);
    if (unrelatedProp.ok) {
      const unauthApply = applyProposal({
        project,
        proposal: unrelatedProp.value,
        now: T3,
        revisionId: 'rev_unauth',
      });
      if (unrelatedProp.value.changes.some((c) => c.type === 'resolve_decision')) {
        expect(unauthApply.ok).toBe(false);
      }
      // Existing agreed scope remains INR 20,000
      const stillCompiled = compileArtifacts(project);
      if (stillCompiled.ok) {
        expect(stillCompiled.value.checklist.map((c) => c.text)).toContain('Budget is INR 20,000');
      }
    }

    // Explicit confirmation: "Yes, make it INR 25,000."
    const confirmProp = buildProposalFromReply({
      project,
      source: {
        id: 'src_confirm',
        kind: 'reply',
        text: 'Yes, make it INR 25,000.',
        createdAt: T3,
      },
      proposalId: 'prop_confirm',
      replyDraft: {
        summary: 'Confirmed INR 25,000',
        newItems: [],
        itemUpdates: [],
        decisionResolutions: [
          {
            targetDecisionId: pendingDec.id,
            selectedOptionId: pc.acceptOptionId,
            customAnswerText: null,
            evidenceQuotes: ['Yes, make it INR 25,000.'],
          },
        ],
        newDecisions: [],
        newRecommendations: [],
      },
    });
    expect(confirmProp.ok).toBe(true);
    if (!confirmProp.ok) return;

    // UI rows flag explicit builder verification requirement with before -> after diff
    const rows = groupProposalChanges(project, confirmProp.value);
    const verifyRow = rows.find((r) => r.decisionId === pendingDec.id);
    expect(verifyRow?.requiresBuilderVerification).toBe(true);
    expect(verifyRow?.before).toBe('Budget is INR 20,000');

    // Unverified applyProposal fails closed
    expect(
      applyProposal({
        project,
        proposal: confirmProp.value,
        now: T3,
        revisionId: 'rev_fail_unverified',
      }).ok
    ).toBe(false);

    // Explicit builder authorization upgrades binding -> applies cleanly with both quotes preserved
    const authRes = authorizeProposalPendingChanges({
      project,
      proposal: confirmProp.value,
      decisionIds: [pendingDec.id],
      verifiedAt: T3,
    });
    expect(authRes.ok).toBe(true);
    if (!authRes.ok) return;

    const applied = applyProposal({
      project,
      proposal: authRes.value,
      now: T3,
      revisionId: 'rev_ok',
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.value.version).toBe(project.version + 1);
    const revisedItem = applied.value.items.find((i) => i.id === pc.targetItemId)!;
    expect(revisedItem.title).toBe('Budget is INR 25,000');
    const quotes = revisedItem.evidence.map((e) => e.quote);
    expect(quotes).toEqual(
      expect.arrayContaining(['Budget is INR 20,000', 'Yes, make it INR 25,000.'])
    );
  });

  it('commits shared-quote multi-decision batch approvals in one atomic version increment', () => {
    const base = makeBudgetPendingProject();
    // Add a second active item + second pendingChange + shared reply source
    const secondItem = {
      id: 'item_gallery',
      title: 'Basic photo gallery',
      description: '',
      provenance: 'client-quoted' as const,
      commitment: 'confirmed' as const,
      specStatus: 'actionable' as const,
      lifecycle: 'active' as const,
      reviewStatus: 'reviewed' as const,
      evidence: base.items[0]!.evidence,
      linkedDecisionIds: [],
    };
    const sharedText = 'Yes, approve both changes.';
    const sharedSource = {
      id: 'src_shared_batch',
      kind: 'reply' as const,
      text: sharedText,
      createdAt: T3,
      sequence: 3,
    };
    const d1 = base.decisions.find((d) => d.pendingChange?.status === 'pending')!;
    const d2 = {
      ...d1,
      id: 'dec_gallery_pending',
      title: 'Confirm removal of photo gallery',
      question: 'Confirm removing basic photo gallery?',
      linkedItemIds: [secondItem.id],
      pendingChange: {
        id: 'pc_gallery_rm',
        targetItemId: secondItem.id,
        acceptOptionId: d1.pendingChange!.acceptOptionId,
        operation: { kind: 'supersede' as const, previousLifecycle: 'active' as const },
        proposalEvidence: d1.pendingChange!.proposalEvidence,
        status: 'pending' as const,
      },
    };
    const project = {
      ...base,
      sources: [...base.sources, sharedSource],
      items: [...base.items, secondItem],
      decisions: [...base.decisions, d2],
    };

    const sharedEv = [
      {
        sourceId: sharedSource.id,
        quote: sharedText,
        start: 0,
        end: sharedText.length,
      },
    ];
    const b1 = buildBuilderAuthorizationBinding({
      project,
      decisionId: d1.id,
      evidence: sharedEv,
      verifiedAt: T3,
    });
    const b2 = buildBuilderAuthorizationBinding({
      project,
      decisionId: d2.id,
      evidence: sharedEv,
      verifiedAt: T3,
    });
    expect(b1.ok && b2.ok).toBe(true);
    if (!b1.ok || !b2.ok) return;

    const batch = applyAuthorizedBatch({
      project,
      approvals: [
        {
          decisionId: d1.id,
          optionId: d1.pendingChange!.acceptOptionId,
          text: sharedText,
          evidence: sharedEv,
          authorizationBinding: b1.value,
        },
        {
          decisionId: d2.id,
          optionId: d2.pendingChange.acceptOptionId,
          text: sharedText,
          evidence: sharedEv,
          authorizationBinding: b2.value,
        },
      ],
      now: T3,
      revisionId: 'rev_batch_atomic',
    });

    expect(batch.ok).toBe(true);
    if (!batch.ok) return;
    // Version increments strictly once for both approved changes atomically
    expect(batch.value.version).toBe(project.version + 1);
    expect(batch.value.decisions.find((d) => d.id === d1.id)?.pendingChange?.status).toBe('applied');
    expect(batch.value.decisions.find((d) => d.id === d2.id)?.pendingChange?.status).toBe('applied');
    expect(batch.value.items.find((i) => i.id === secondItem.id)?.lifecycle).toBe('superseded');
  });

  it('tracks conditional scope, clears it via clearConditionalScope, invalidates on edit, and preserves persistent gates across review', () => {
    const condText = 'Build a website. Include online ordering if sales cross 2L.';
    const created = createProjectState({
      projectId: 'proj_e12_cond',
      now: T1,
      source: { id: 's1', kind: 'initial', text: condText, createdAt: T1 },
      draft: {
        projectTitle: 'Storefront',
        items: [
          {
            tempId: 'i_order',
            title: 'Online ordering',
            description: 'Storefront ordering flow',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['online ordering'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Review item + attach both a persistent conditional-scope gate and an advisory flag
    const reviewed = updateItemManually({
      project: created.value,
      itemId: created.value.items[0]!.id,
      patch: { reviewStatus: 'reviewed' },
      now: T1,
      revisionId: 'rev_r1',
    });
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) return;

    const itemId = reviewed.value.items[0]!.id;
    const confirmReplyText = 'Sales crossed 2L — definitely include online ordering.';
    const withGates = {
      ...reviewed.value,
      sources: [
        ...reviewed.value.sources,
        {
          id: 's2_prose',
          kind: 'reply' as const,
          text: 'Online ordering is popular with our competitors.',
          createdAt: T2,
          sequence: 2,
        },
        {
          id: 's3_confirm',
          kind: 'reply' as const,
          text: confirmReplyText,
          createdAt: T3,
          sequence: 3,
        },
      ],
      reviewFlags: [
        {
          id: 'flag_cond_gate',
          itemId,
          reason: 'Conditional scope requires explicit client confirmation.',
          status: 'open' as const,
          kind: 'conditional-scope' as const,
        },
        {
          id: 'flag_auth_gate',
          itemId,
          reason: 'Authorization hold awaiting verification.',
          status: 'open' as const,
          kind: 'authorization-hold' as const,
        },
        {
          id: 'flag_adv',
          itemId,
          reason: 'Minor advisory note.',
          status: 'open' as const,
          kind: 'advisory' as const,
        },
      ],
    };

    // Unlinked prose does NOT clear conditional scope; selectors separate persistent gates from advisories
    expect(conditionalScopeItemIds(withGates).has(itemId)).toBe(true);
    expect(persistentReviewGates(withGates).map((f) => f.id).sort()).toEqual([
      'flag_auth_gate',
      'flag_cond_gate',
    ]);
    expect(advisoryReviewFlags(withGates).map((f) => f.id)).toEqual(['flag_adv']);

    // Marking item reviewed clears advisory flag only — persistent gates remain open!
    const afterReview = updateItemManually({
      project: {
        ...withGates,
        items: withGates.items.map((i) => ({ ...i, reviewStatus: 'pending' as const })),
      },
      itemId,
      patch: { reviewStatus: 'reviewed' },
      now: T2,
      revisionId: 'rev_r2',
    });
    expect(afterReview.ok).toBe(true);
    if (!afterReview.ok) return;
    expect(advisoryReviewFlags(afterReview.value)).toHaveLength(0);
    expect(persistentReviewGates(afterReview.value).map((f) => f.id).sort()).toEqual([
      'flag_auth_gate',
      'flag_cond_gate',
    ]);

    // Remove the synthetic auth-hold for clearance checklist verification
    const readyForClear = {
      ...afterReview.value,
      reviewFlags: afterReview.value.reviewFlags.filter((f) => f.id !== 'flag_auth_gate'),
    };
    const cleared = clearConditionalScope({
      project: readyForClear,
      itemId,
      evidence: [
        {
          sourceId: 's3_confirm',
          quote: confirmReplyText,
          start: 0,
          end: confirmReplyText.length,
        },
      ],
      now: T3,
      revisionId: 'rev_clear_cond',
    });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;

    // Conditional scope unlocked into agreed checklist & revision label is accurate
    expect(conditionalScopeItemIds(cleared.value).has(itemId)).toBe(false);
    const compiledAfterClear = compileArtifacts(cleared.value);
    expect(compiledAfterClear.ok).toBe(true);
    if (compiledAfterClear.ok) {
      expect(compiledAfterClear.value.checklist.map((c) => c.itemId)).toContain(itemId);
    }
    const lastRev = cleared.value.revisions.at(-1)!;
    expect(
      lastRev.changes.some((c) => formatStateChangeLabel(c) === 'Condition confirmed')
    ).toBe(true);

    // Material description edit invalidates the clearance (P11A + ScopeClearance fingerprint)
    const edited = updateItemManually({
      project: cleared.value,
      itemId,
      patch: { description: 'Changed to multi-vendor marketplace ordering' },
      now: T3,
      revisionId: 'rev_edit_desc',
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const compiledAfterEdit = compileArtifacts(edited.value);
    expect(compiledAfterEdit.ok).toBe(true);
    if (compiledAfterEdit.ok) {
      expect(compiledAfterEdit.value.checklist.map((c) => c.itemId)).not.toContain(itemId);
    }
  });
});

describe('BriefReady critical frontend fixes: readiness, scoped warnings, overwrite protection & VERSION_CONFLICT', () => {
  const T1 = '2027-01-01T10:00:00.000Z';
  const T2 = '2027-01-01T11:00:00.000Z';
  const T3 = '2027-01-01T12:00:00.000Z';

  function makeMinimalProject(id: string) {
    const created = createProjectState({
      projectId: id,
      now: T1,
      source: {
        id: 'src_1',
        kind: 'initial',
        text: 'Build a restaurant website with a contact form.',
        createdAt: T1,
      },
      draft: {
        projectTitle: 'Restaurant website',
        items: [
          {
            tempId: 'i1',
            title: 'Restaurant website',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['restaurant website'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [
          {
            tempId: 'd1',
            title: 'Launch deadline',
            question: 'What is the target delivery date?',
            linkedItemTempIds: ['i1'],
            evidenceQuotes: [],
            origin: 'missing',
            impact: 'quote-blocking',
            options: [],
          },
        ],
        dependencies: [],
        recommendations: [],
      },
    });
    if (!created.ok) throw new Error(created.error.message);
    return created.value;
  }

  it('derives dashboard readiness badges strictly from computeReadiness and updates across all states', () => {
    const blockedProject = makeMinimalProject('proj_ready_flow');
    // 1. Open quote-blocking decision -> Blocked before quoting (soft rose)
    expect(computeReadiness(blockedProject).statusLabel).toBe(
      'Not ready to quote'
    );
    const blockedBadge = dashboardReadinessStatus(blockedProject);
    expect(blockedBadge.label).toBe('Not ready to quote');
    expect(blockedBadge.tone).toBe('blocked');
    expect(blockedBadge.bg).toBe('#FCE4DC');

    // 2. Answer quote-blocking decision, but item still pending review -> Review required (soft amber)
    const afterResolve = resolveDecision({
      project: blockedProject,
      decisionId: blockedProject.decisions[0]!.id,
      answer: { optionId: null, text: '20 January', evidence: [] },
      now: T2,
      revisionId: 'rev_resolve_blocker',
    });
    expect(afterResolve.ok).toBe(true);
    if (!afterResolve.ok) return;

    expect(computeReadiness(afterResolve.value).statusLabel).toBe(
      'Review required'
    );
    const reviewBadge = dashboardReadinessStatus(afterResolve.value);
    expect(reviewBadge.label).toBe('Review required');
    expect(reviewBadge.tone).toBe('review');
    expect(reviewBadge.bg).toBe('#FFF0D9');

    // 3. Review the confirmed item -> Ready to quote -> dashboard shows Brief ready (soft sage)
    const afterReview = updateItemManually({
      project: afterResolve.value,
      itemId: afterResolve.value.items[0]!.id,
      patch: { reviewStatus: 'reviewed' },
      now: T3,
      revisionId: 'rev_mark_reviewed',
    });
    expect(afterReview.ok).toBe(true);
    if (!afterReview.ok) return;

    expect(computeReadiness(afterReview.value).statusLabel).toBe(
      'Ready to quote'
    );
    const readyBadge = dashboardReadinessStatus(afterReview.value);
    expect(readyBadge.label).toBe('Brief ready');
    expect(readyBadge.tone).toBe('ready');
    expect(readyBadge.bg).toBe('#E2ECE0');

    // 4. Independent projects reflect their own readiness simultaneously
    const sample = briefSampleState('proj_sample_blocked');
    expect(dashboardReadinessStatus(sample).label).toBe(
      'Not ready to quote'
    );
    expect(dashboardReadinessStatus(afterReview.value).label).toBe(
      'Brief ready'
    );
  });

  it('isolates warning banners strictly by project and keeps dashboard app-wide warnings separate', () => {
    let store = createScopedWarningStore(['Corrupted entry skipped.']);

    // Project A warning must not appear in Project B or on the Client Dashboard
    store = addProjectWarnings(store, 'proj_a', [
      'Clarification quote in Project A contained hedging.',
    ]);
    expect(warningsForProject(store, 'proj_a')).toEqual([
      'Clarification quote in Project A contained hedging.',
    ]);
    expect(warningsForProject(store, 'proj_b')).toEqual([]);
    expect(store.appWarnings).toEqual(['Corrupted entry skipped.']);

    // Simulated delayed async warning for Project A arrives after user switched to Project B
    const activeProjectId = 'proj_b';
    store = addProjectWarnings(store, 'proj_a', [
      'Delayed analysis notice for Project A.',
    ]);
    expect(warningsForProject(store, activeProjectId)).toEqual([]);
    // Returning to Project A still shows both of Project A's warnings
    expect(warningsForProject(store, 'proj_a')).toEqual([
      'Clarification quote in Project A contained hedging.',
      'Delayed analysis notice for Project A.',
    ]);

    // Clearing Project A or migrating Project A ID never leaks into Project B or dashboard
    store = addProjectWarnings(store, 'proj_b', ['Project B notice.']);
    store = migrateProjectWarnings(store, 'proj_a', 'proj_a_reanalysed', [
      'Re-analysed notice.',
    ]);
    expect(warningsForProject(store, 'proj_a')).toEqual([]);
    expect(warningsForProject(store, 'proj_a_reanalysed')).toEqual([
      'Re-analysed notice.',
    ]);
    expect(warningsForProject(store, 'proj_b')).toEqual(['Project B notice.']);

    // Clearing app-wide warnings leaves project warnings intact and vice versa
    store = addAppWarnings(store, ['Second app notice.']);
    store = clearAppWarnings(store);
    expect(store.appWarnings).toEqual([]);
    expect(warningsForProject(store, 'proj_b')).toEqual(['Project B notice.']);

    store = clearProjectWarnings(store, 'proj_b');
    expect(warningsForProject(store, 'proj_b')).toEqual([]);
    expect(warningsForProject(store, 'proj_a_reanalysed')).toEqual([
      'Re-analysed notice.',
    ]);
  });

  it('enforces revision-ancestry protection on routine saves and restricts allowOverwrite to confirmed replacements', () => {
    const adapter = createMemoryStorage();
    const base = makeMinimalProject('proj_persist_guard');
    expect(saveProjectState(base, adapter).ok).toBe(true);

    // Legitimate descendant save succeeds without allowOverwrite
    const tabAEdit = updateItemManually({
      project: base,
      itemId: base.items[0]!.id,
      patch: { title: 'Tab A confirmed restaurant website' },
      now: T2,
      revisionId: 'rev_tab_a_1',
    });
    expect(tabAEdit.ok).toBe(true);
    if (!tabAEdit.ok) return;
    expect(saveProjectState(tabAEdit.value, adapter).ok).toBe(true);

    // Stale lower-version save from Tab B fails with STALE_VERSION
    const staleRes = saveProjectState(base, adapter);
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) {
      expect(staleRes.error.code).toBe('STALE_VERSION');
      expect(isVersionConflictError(staleRes.error.code)).toBe(true);
    }

    // Divergent same-version or higher-version history from Tab B fails with VERSION_CONFLICT
    const tabBEdit1 = updateItemManually({
      project: base,
      itemId: base.items[0]!.id,
      patch: { title: 'Tab B conflicting edit' },
      now: T2,
      revisionId: 'rev_tab_b_1',
    });
    expect(tabBEdit1.ok).toBe(true);
    if (!tabBEdit1.ok) return;

    const sameVerConflict = saveProjectState(tabBEdit1.value, adapter);
    expect(sameVerConflict.ok).toBe(false);
    if (!sameVerConflict.ok) {
      expect(sameVerConflict.error.code).toBe('VERSION_CONFLICT');
      expect(isVersionConflictError(sameVerConflict.error.code)).toBe(true);
    }

    // Even if Tab B makes a second local edit (higher version than Tab A), non-ancestor revisions MUST still be rejected
    const tabBEdit2 = updateItemManually({
      project: tabBEdit1.value,
      itemId: base.items[0]!.id,
      patch: { title: 'Tab B second higher-version divergent edit' },
      now: T3,
      revisionId: 'rev_tab_b_2',
    });
    expect(tabBEdit2.ok).toBe(true);
    if (!tabBEdit2.ok) return;
    expect(tabBEdit2.value.version).toBeGreaterThan(tabAEdit.value.version);

    const higherVerConflict = saveProjectState(tabBEdit2.value, adapter);
    expect(higherVerConflict.ok).toBe(false);
    if (!higherVerConflict.ok) {
      expect(higherVerConflict.error.code).toBe('VERSION_CONFLICT');
      expect(isVersionConflictError(higherVerConflict.error.code)).toBe(true);
    }

    // Newer persisted history from Tab A must remain untouched in storage
    const storedAfterConflict = loadProjectStateById(base.id, adapter);
    expect(storedAfterConflict.ok).toBe(true);
    if (storedAfterConflict.ok) {
      expect(storedAfterConflict.value.version).toBe(tabAEdit.value.version);
      expect(storedAfterConflict.value.items[0]?.title).toBe(
        'Tab A confirmed restaurant website'
      );
    }

    // Tab B's unsaved snapshot can still be formatted cleanly as JSON backup for user recovery
    const backupJson = formatProjectJson(tabBEdit2.value);
    expect(backupJson.ok).toBe(true);
    if (!backupJson.ok) return;

    // Importing that backup detects conflict with existing stored project and exposes metadata
    const parsedImport = parseImportedProject(backupJson.json, adapter);
    expect(parsedImport.ok).toBe(true);
    if (!parsedImport.ok) return;
    expect(parsedImport.conflictWithExistingId).toBe(true);
    expect(parsedImport.existingMetadata?.version).toBe(tabAEdit.value.version);

    // Explicit confirmed replacement succeeds ONLY when allowOverwrite: true is explicitly passed
    const replaced = saveProjectState(parsedImport.project, adapter, {
      allowOverwrite: true,
    });
    expect(replaced.ok).toBe(true);

    // Subsequent routine save MUST NOT inherit overwrite permission
    const divergentAfterImport = updateItemManually({
      project: tabAEdit.value,
      itemId: base.items[0]!.id,
      patch: { title: 'Stale write after confirmed import' },
      now: T3,
      revisionId: 'rev_stale_after_import',
    });
    expect(divergentAfterImport.ok).toBe(true);
    if (!divergentAfterImport.ok) return;

    const blockedAgain = saveProjectState(divergentAfterImport.value, adapter);
    expect(blockedAgain.ok).toBe(false);
    if (!blockedAgain.ok) {
      expect(isVersionConflictError(blockedAgain.error.code)).toBe(true);
    }

    // Reloading latest version allows normal descendant saves to resume cleanly
    const reloaded = loadProjectStateById(base.id, adapter);
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    const validFollowUp = updateItemManually({
      project: reloaded.value,
      itemId: reloaded.value.items[0]!.id,
      patch: { reviewStatus: 'reviewed' },
      now: T3,
      revisionId: 'rev_valid_after_reload',
    });
    expect(validFollowUp.ok).toBe(true);
    if (!validFollowUp.ok) return;
    expect(saveProjectState(validFollowUp.value, adapter).ok).toBe(true);
  });

  it('keeps Questions priority selector options, ordering, and Bauhaus colour tokens aligned with spec', () => {
    expect(PRIORITY_OPTIONS.map((o) => o.value)).toEqual([
      'high',
      'medium',
      'low',
    ]);
    expect(PRIORITY_META.high).toMatchObject({
      label: 'High',
      pastelBg: '#FCE4DC',
      accent: '#FA8F65',
    });
    expect(PRIORITY_META.medium).toMatchObject({
      label: 'Medium',
      pastelBg: '#FFF0D9',
      accent: '#F3BC76',
    });
    expect(PRIORITY_META.low).toMatchObject({
      label: 'Low',
      pastelBg: '#E2ECE0',
      accent: '#A8C3A8',
    });
  });

  it('excludes obsolete quote-blockers linked exclusively to superseded items while keeping genuine blockers active', () => {
    const created = createProjectState({
      projectId: 'proj_superseded_blocker',
      now: T1,
      source: {
        id: 'src_sb_1',
        kind: 'initial',
        text: 'Build a restaurant website with table booking and contact form.',
        createdAt: T1,
      },
      draft: {
        projectTitle: 'Restaurant website',
        items: [
          {
            tempId: 'i_site',
            title: 'Restaurant website',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['restaurant website'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_booking',
            title: 'Table booking',
            description: '',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['table booking'],
            linkedDecisionTempIds: ['d_booking'],
          },
        ],
        decisions: [
          {
            tempId: 'd_booking',
            title: 'Booking confirmation mode',
            question: 'Should table bookings auto-confirm or wait for approval?',
            linkedItemTempIds: ['i_booking'],
            evidenceQuotes: ['table booking'],
            origin: 'missing',
            impact: 'quote-blocking',
            options: [],
          },
          {
            tempId: 'd_deadline',
            title: 'Launch date',
            question: 'What is the target launch date?',
            linkedItemTempIds: [],
            evidenceQuotes: [],
            origin: 'missing',
            impact: 'quote-blocking',
            options: [],
          },
        ],
        dependencies: [],
        recommendations: [],
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Review the active site item so only quote blockers affect readiness
    const siteItem = created.value.items.find((i) => i.title === 'Restaurant website')!;
    const bookingItem = created.value.items.find((i) => i.title === 'Table booking')!;
    const reviewedSite = updateItemManually({
      project: created.value,
      itemId: siteItem.id,
      patch: { reviewStatus: 'reviewed' },
      now: T1,
      revisionId: 'rev_review_site',
    });
    expect(reviewedSite.ok).toBe(true);
    if (!reviewedSite.ok) return;

    // Before superseding: both d_booking and d_deadline block quotation
    expect(
      getOpenQuoteBlockers(reviewedSite.value.decisions, reviewedSite.value.items)
    ).toHaveLength(2);
    expect(computeReadiness(reviewedSite.value).quoteBlockersCount).toBe(2);
    expect(dashboardReadinessStatus(reviewedSite.value).label).toBe(
      'Not ready to quote'
    );

    // Supersede (remove) Table booking -> its exclusively linked decision must stop blocking readiness
    const afterRemove = removeItem({
      project: reviewedSite.value,
      itemId: bookingItem.id,
      now: T2,
      revisionId: 'rev_remove_booking',
    });
    expect(afterRemove.ok).toBe(true);
    if (!afterRemove.ok) return;

    // Genuine unlinked blocker (Launch date) STILL blocks readiness (count = 1, not 2)
    const remainingBlockers = getOpenQuoteBlockers(
      afterRemove.value.decisions,
      afterRemove.value.items
    );
    expect(remainingBlockers).toHaveLength(1);
    expect(remainingBlockers[0]?.title).toBe('Launch date');
    expect(computeReadiness(afterRemove.value).quoteBlockersCount).toBe(1);
    expect(dashboardReadinessStatus(afterRemove.value).label).toBe(
      'Not ready to quote'
    );

    // Resolving Launch date leaves ONLY the superseded item's obsolete open decision -> Ready to quote!
    const afterResolveDeadline = resolveDecision({
      project: afterRemove.value,
      decisionId: remainingBlockers[0]!.id,
      answer: { optionId: null, text: '20 January', evidence: [] },
      now: T3,
      revisionId: 'rev_resolve_deadline',
    });
    expect(afterResolveDeadline.ok).toBe(true);
    if (!afterResolveDeadline.ok) return;

    expect(
      getOpenQuoteBlockers(
        afterResolveDeadline.value.decisions,
        afterResolveDeadline.value.items
      )
    ).toHaveLength(0);
    expect(computeReadiness(afterResolveDeadline.value).quoteBlockersCount).toBe(0);
    expect(computeReadiness(afterResolveDeadline.value).statusLabel).toBe(
      'Ready to quote'
    );
    expect(dashboardReadinessStatus(afterResolveDeadline.value).label).toBe(
      'Brief ready'
    );
  });

  it('persists reviewed status on Unclear requirements without converting them to Confirmed or clearing quote blockers', () => {
    const adapter = createMemoryStorage();
    const sample = briefSampleState('proj_unclear_review');
    const designStyle = unclearItems(sample).find((i) => i.title === 'Design style')!;
    const blockersBefore = getOpenQuoteBlockers(sample.decisions, sample.items).length;
    expect(designStyle.reviewStatus).toBe('pending');
    expect(blockersBefore).toBeGreaterThan(0);

    const reviewed = updateItemManually({
      project: sample,
      itemId: designStyle.id,
      patch: { reviewStatus: 'reviewed' },
      now: T2,
      revisionId: 'rev_review_unclear',
    });
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) return;

    // Must remain in Unclear (NOT Confirmed) with reviewStatus='reviewed' and intact quote blockers
    expect(confirmedItems(reviewed.value).some((i) => i.id === designStyle.id)).toBe(false);
    const updatedUnclear = unclearItems(reviewed.value).find(
      (i) => i.id === designStyle.id
    );
    expect(updatedUnclear?.reviewStatus).toBe('reviewed');
    expect(updatedUnclear?.commitment).toBe('tentative');
    expect(
      getOpenQuoteBlockers(reviewed.value.decisions, reviewed.value.items).length
    ).toBe(blockersBefore);

    // Persists cleanly across storage save & reload
    expect(saveProjectState(reviewed.value, adapter).ok).toBe(true);
    const reloaded = loadProjectStateById(sample.id, adapter);
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    expect(
      unclearItems(reloaded.value).find((i) => i.id === designStyle.id)?.reviewStatus
    ).toBe('reviewed');
  });
});

describe('Remaining Frontend Fixes — Conditional Brief Scope & Pending Review Analysis', () => {
  const T1 = '2026-12-31T10:00:00.000Z';
  const T2 = '2026-12-31T11:00:00.000Z';
  const T3 = '2026-12-31T12:00:00.000Z';

  it('renders engine-generated Conditional scope (pending confirmation) in the Brief strictly separate from confirmed deliverables and updates across confirm/reject/supersede', () => {
    const initialText =
      'Build a restaurant website with a menu page. Include online ordering only if sales cross 2L.';
    const created = createProjectState({
      projectId: 'proj_cond_brief',
      source: { id: 's1', kind: 'initial', text: initialText, createdAt: T1 },
      draft: {
        projectTitle: 'Olive Bistro',
        items: [
          {
            tempId: 'i_site',
            title: 'Restaurant website',
            description: 'Core restaurant website with menu page',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['restaurant website with a menu page'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_order',
            title: 'Online ordering',
            description: 'Add online ordering module if sales cross 2L',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['online ordering'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
      },
      now: T1,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Review both items so engine compiles Confirmed vs Conditional scope
    const siteItem = created.value.items.find((i) => i.title === 'Restaurant website')!;
    const orderItem = created.value.items.find((i) => i.title === 'Online ordering')!;
    const r1 = updateItemManually({
      project: created.value,
      itemId: siteItem.id,
      patch: { reviewStatus: 'reviewed' },
      now: T1,
      revisionId: 'rev_r1',
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const r2 = updateItemManually({
      project: r1.value,
      itemId: orderItem.id,
      patch: { reviewStatus: 'reviewed' },
      now: T1,
      revisionId: 'rev_r2',
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;

    // Engine holds Online ordering under Conditional scope (pending confirmation)
    const entries = conditionalScopeEntries(r2.value);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.itemId).toBe(orderItem.id);
    expect(entries[0]!.label).toContain('online ordering');
    expect(conditionalScopeItemIds(r2.value).has(orderItem.id)).toBe(true);

    // Structured Brief includes Conditional scope strictly separate from Confirmed deliverables
    const meta = {
      id: r2.value.id,
      clientId: 'client-1',
      name: 'Olive Bistro',
      color: 'cobalt' as const,
      createdAt: T1,
      updatedAt: T1,
      draftRequestText: initialText,
      analysisOutdated: false,
      completedItemIds: [],
      manualChecklistItems: [],
      customQuestions: [],
      questionTextOverrides: {},
      questionPriorityOverrides: {},
      hiddenDecisionIds: [],
      briefDraft: null,
      customBriefSections: [
        { id: 'sec-1', heading: 'Hosting', content: 'Vercel' },
      ],
    };
    const brief = buildStructuredBrief(r2.value, 'Olive & Co.', 'Olive Bistro', meta);
    const confirmedIdx = brief.indexOf('Confirmed deliverables:');
    const condIdx = brief.indexOf('Requirements with conditions (awaiting confirmation):');
    const designIdx = brief.indexOf('Design preferences:');
    expect(confirmedIdx).toBeGreaterThan(-1);
    expect(condIdx).toBeGreaterThan(confirmedIdx);
    expect(designIdx).toBeGreaterThan(condIdx);

    const confirmedBlock = brief.slice(confirmedIdx, condIdx);
    const conditionalBlock = brief.slice(condIdx, designIdx);
    expect(confirmedBlock).toContain('Core restaurant website with menu page');
    expect(confirmedBlock).not.toContain('online ordering');
    expect(conditionalBlock).toContain(entries[0]!.label);
    // Custom section preserved and no duplicated Pending review entry
    expect(brief).toContain('Hosting:\nVercel');
    expect(brief).not.toContain('Awaiting your review (not yet agreed):');

    // 1) Confirming conditional scope via clearConditionalScope moves it into Confirmed deliverables
    const confirmText = 'Confirmed: include online ordering in phase 1 launch.';
    const withConfirmSource = {
      ...r2.value,
      sources: [
        ...r2.value.sources,
        { id: 's2_confirm', kind: 'reply' as const, text: confirmText, createdAt: T2 },
      ],
    };
    const confirmedRes = clearConditionalScope({
      project: withConfirmSource,
      itemId: orderItem.id,
      evidence: [
        {
          sourceId: 's2_confirm',
          quote: confirmText,
          start: 0,
          end: confirmText.length,
        },
      ],
      now: T2,
      revisionId: 'rev_clear_order',
    });
    expect(confirmedRes.ok).toBe(true);
    if (!confirmedRes.ok) return;
    expect(conditionalScopeEntries(confirmedRes.value)).toHaveLength(0);
    const briefAfterConfirm = buildStructuredBrief(
      confirmedRes.value,
      'Olive & Co.',
      'Olive Bistro',
      meta
    );
    expect(briefAfterConfirm).not.toContain('Requirements with conditions (awaiting confirmation):');
    expect(briefAfterConfirm).toContain('Add online ordering module if sales cross 2L');

    // 2) Rejecting (excluding) the conditional item removes it from Conditional scope
    const excludedRes = updateItemManually({
      project: r2.value,
      itemId: orderItem.id,
      patch: { commitment: 'excluded' },
      now: T2,
      revisionId: 'rev_exclude_order',
    });
    expect(excludedRes.ok).toBe(true);
    if (!excludedRes.ok) return;
    expect(conditionalScopeEntries(excludedRes.value)).toHaveLength(0);
    const briefAfterReject = buildStructuredBrief(
      excludedRes.value,
      'Olive & Co.',
      'Olive Bistro'
    );
    expect(briefAfterReject).not.toContain('Requirements with conditions (awaiting confirmation):');

    // 3) Superseding / removing the conditional item removes it from Conditional scope
    const removedRes = removeItem({
      project: r2.value,
      itemId: orderItem.id,
      now: T3,
      revisionId: 'rev_remove_order',
    });
    expect(removedRes.ok).toBe(true);
    if (!removedRes.ok) return;
    expect(conditionalScopeEntries(removedRes.value)).toHaveLength(0);
    const briefAfterRemove = buildStructuredBrief(
      removedRes.value,
      'Olive & Co.',
      'Olive Bistro'
    );
    expect(briefAfterRemove).not.toContain('Requirements with conditions (awaiting confirmation):');
  });

  it('keeps Pending review independent from Unclear in Analysis after an authorised revision and when an open review flag is present', () => {
    const initialText = 'Build a 5-page brochure website with a modern look.';
    const created = createProjectState({
      projectId: 'proj_pending_review_analysis',
      source: { id: 's1', kind: 'initial', text: initialText, createdAt: T1 },
      draft: {
        projectTitle: 'Studio Site',
        items: [
          {
            tempId: 'i_site',
            title: '5-page brochure website',
            description: 'Five static brochure pages',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['5-page brochure website'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_modern',
            title: 'Modern design',
            description: 'Visual style direction',
            commitment: 'tentative',
            specStatus: 'under-specified',
            evidenceQuotes: ['modern look'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [],
        dependencies: [],
        recommendations: [],
      },
      now: T1,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const siteItem = created.value.items.find(
      (i) => i.title === '5-page brochure website'
    )!;
    const modernItem = created.value.items.find(
      (i) => i.title === 'Modern design'
    )!;

    // Even when a confirmed item has reviewStatus='pending' AND an open review flag,
    // Analysis must keep it in Confirmed (NOT misclassify it into Unclear)
    const flaggedPendingState = {
      ...created.value,
      decisions: [],
      reviewFlags: [
        {
          id: 'flag_rev_check',
          itemId: siteItem.id,
          reason: 'Revised requirement needs review.',
          status: 'open' as const,
        },
      ],
    };
    expect(itemColumnKind(flaggedPendingState, siteItem)).toBe('confirmed');
    expect(confirmedItems(flaggedPendingState).map((i) => i.id)).toContain(siteItem.id);
    expect(unclearItems(flaggedPendingState).map((i) => i.id)).not.toContain(siteItem.id);
    expect(unclearItems(flaggedPendingState).map((i) => i.id)).toContain(modernItem.id);
    expect(
      highlightsForSource(flaggedPendingState, flaggedPendingState.sources[0]!).find(
        (h) => h.itemId === siteItem.id
      )?.kind
    ).toBe('confirmed');
    expect(computeReadiness(flaggedPendingState).confirmedPendingReviewCount).toBe(1);
    expect(computeReadiness(flaggedPendingState).statusLabel).toBe('Review required');

    // Approve initial site item, then execute an authorised revision via ClarifyLoop
    const reviewedInitial = updateItemManually({
      project: created.value,
      itemId: siteItem.id,
      patch: { reviewStatus: 'reviewed' },
      now: T1,
      revisionId: 'rev_approve_init',
    });
    expect(reviewedInitial.ok).toBe(true);
    if (!reviewedInitial.ok) return;

    // Create a pending change (tentative revision -> held as pendingChange)
    const changeProposal = buildProposalFromReply({
      project: reviewedInitial.value,
      source: {
        id: 's2_change',
        kind: 'reply',
        text: 'Maybe expand to an 8-page brochure website, not sure yet.',
        createdAt: T2,
      },
      replyDraft: {
        summary: 'Client tentatively asked to revise page count to 8 pages',
        newItems: [],
        itemUpdates: [
          {
            targetItemId: siteItem.id,
            title: '8-page brochure website',
            description: 'Eight static brochure pages',
            evidenceQuotes: ['Maybe expand to an 8-page brochure website'],
          },
        ],
        decisionResolutions: [],
        newDecisions: [],
        newRecommendations: [],
      },
      proposalId: 'prop_revise_1',
    });
    expect(changeProposal.ok).toBe(true);
    if (!changeProposal.ok) return;

    const deferred = applyProposal({
      project: reviewedInitial.value,
      proposal: changeProposal.value,
      now: T2,
      revisionId: 'rev_defer_1',
    });
    expect(deferred.ok).toBe(true);
    if (!deferred.ok) return;

    const pendingDec = deferred.value.decisions.find(
      (d) => d.pendingChange?.targetItemId === siteItem.id
    )!;
    expect(pendingDec).toBeDefined();

    // Confirm the revision with explicit builder authorization
    const confirmQuote = 'Yes, confirmed — make it an 8-page brochure website.';
    const confirmProp = buildProposalFromReply({
      project: deferred.value,
      source: {
        id: 's3_auth',
        kind: 'reply',
        text: confirmQuote,
        createdAt: T3,
      },
      replyDraft: {
        summary: 'Client confirmed 8-page brochure website revision',
        newItems: [],
        itemUpdates: [],
        decisionResolutions: [
          {
            targetDecisionId: pendingDec.id,
            selectedOptionId: pendingDec.pendingChange!.acceptOptionId,
            customAnswerText: null,
            evidenceQuotes: [confirmQuote],
          },
        ],
        newDecisions: [],
        newRecommendations: [],
      },
      proposalId: 'prop_auth_confirm',
    });
    expect(confirmProp.ok).toBe(true);
    if (!confirmProp.ok) return;

    const authorized = authorizeProposalPendingChanges({
      project: deferred.value,
      proposal: confirmProp.value,
      decisionIds: [pendingDec.id],
      verifiedAt: T3,
    });
    expect(authorized.ok).toBe(true);
    if (!authorized.ok) return;

    const appliedRevision = applyProposal({
      project: deferred.value,
      proposal: authorized.value,
      now: T3,
      revisionId: 'rev_apply_auth',
    });
    expect(appliedRevision.ok).toBe(true);
    if (!appliedRevision.ok) return;

    const revisedItem = appliedRevision.value.items.find(
      (i) => i.lifecycle === 'active' && i.title === '8-page brochure website'
    )!;
    expect(revisedItem).toBeDefined();
    expect(revisedItem.commitment).toBe('confirmed');
    expect(revisedItem.reviewStatus).toBe('pending');

    // Revised item MUST stay in Confirmed (NOT Unclear) while reviewStatus is 'pending'
    expect(itemColumnKind(appliedRevision.value, revisedItem)).toBe('confirmed');
    expect(confirmedItems(appliedRevision.value).map((i) => i.id)).toContain(
      revisedItem.id
    );
    expect(unclearItems(appliedRevision.value).map((i) => i.id)).not.toContain(
      revisedItem.id
    );
    expect(computeReadiness(appliedRevision.value).confirmedPendingReviewCount).toBe(1);

    // Approving clears Pending review and updates readiness count accurately
    const approvedRevised = updateItemManually({
      project: appliedRevision.value,
      itemId: revisedItem.id,
      patch: { reviewStatus: 'reviewed' },
      now: T3,
      revisionId: 'rev_approve_revised',
    });
    expect(approvedRevised.ok).toBe(true);
    if (!approvedRevised.ok) return;
    expect(computeReadiness(approvedRevised.value).confirmedPendingReviewCount).toBe(0);
    expect(
      confirmedItems(approvedRevised.value).find((i) => i.id === revisedItem.id)
        ?.reviewStatus
    ).toBe('reviewed');
  });
});

describe('Manual Reactivation UI — eligibility, engine integration & persistence', () => {
  const T1 = '2026-12-31T10:00:00.000Z';
  const T2 = '2026-12-31T11:00:00.000Z';
  const T3 = '2026-12-31T12:00:00.000Z';

  function buildReactivationFixture(projectId = 'proj_manual_reactivate') {
    const s1Text =
      'Build a restaurant website with a shopping cart, loyalty points, fast turnaround, and no online payment.';
    const s2Text = 'Yes, include e-commerce shopping cart.';
    const span = (sourceId: string, text: string, quote: string) => {
      const start = text.indexOf(quote);
      if (start < 0) throw new Error(`Missing quote: ${quote}`);
      return { sourceId, quote, start, end: start + quote.length };
    };

    const base = createProjectState({
      projectId,
      source: { id: 's1', kind: 'initial', text: s1Text, createdAt: T1 },
      draft: {
        projectTitle: 'Manual Reactivation Test',
        items: [
          {
            tempId: 'i_site',
            title: 'Restaurant website',
            description: 'Main public website',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['restaurant website'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_cart',
            title: 'Shopping cart',
            description: 'Cart and checkout flow',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['shopping cart'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_loyalty',
            title: 'Loyalty points',
            description: 'Customer rewards program',
            commitment: 'confirmed',
            specStatus: 'actionable',
            evidenceQuotes: ['loyalty points'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_fast',
            title: 'Fast turnaround',
            description: 'Timeline wording',
            commitment: 'tentative',
            specStatus: 'under-specified',
            evidenceQuotes: ['fast turnaround'],
            linkedDecisionTempIds: [],
          },
          {
            tempId: 'i_nopay',
            title: 'Online payment',
            description: 'Excluded by client',
            commitment: 'excluded',
            specStatus: 'actionable',
            evidenceQuotes: ['no online payment'],
            linkedDecisionTempIds: [],
          },
        ],
        decisions: [
          {
            tempId: 'd_ecom',
            title: 'Include e-commerce?',
            question: 'Should e-commerce features be included?',
            origin: 'missing',
            impact: 'quote-blocking',
            options: [
              { tempId: 'opt_yes', label: 'Yes' },
              { tempId: 'opt_no', label: 'No' },
            ],
            evidenceQuotes: [],
            linkedItemTempIds: ['i_cart'],
          },
        ],
        dependencies: [],
        recommendations: [],
      },
      now: T1,
    });
    if (!base.ok) throw new Error(base.error.message);

    const byTitle = (t: string) => base.value.items.find((i) => i.title === t)!;
    const site = byTitle('Restaurant website');
    const cart = byTitle('Shopping cart');
    const loyalty = byTitle('Loyalty points');
    const fast = byTitle('Fast turnaround');
    const nopay = byTitle('Online payment');
    const dEcom = base.value.decisions.find((d) => d.title === 'Include e-commerce?')!;
    const optYes = dEcom.options.find((o) => o.label === 'Yes')!;

    // Construct a schema-valid state with:
    // - site: active confirmed reviewed
    // - cart: inactive + deactivationOrigin='manual' (confirmed, pending review!) with satisfied activate dependency
    // - loyalty: inactive + deactivationOrigin='dependency' (paused by unsatisfied dependency rule)
    // - fast: inactive + deactivationOrigin='manual' (tentative, pending review!)
    // - nopay: active + commitment='excluded' (client exclusion)
    const state = {
      ...base.value,
      sources: [
        ...base.value.sources,
        { id: 's2', kind: 'reply' as const, text: s2Text, createdAt: T2, sequence: 2 },
      ],
      items: [
        { ...site, reviewStatus: 'reviewed' as const },
        {
          ...cart,
          lifecycle: 'inactive' as const,
          deactivationOrigin: 'manual' as const,
          reviewStatus: 'pending' as const,
        },
        {
          ...loyalty,
          lifecycle: 'inactive' as const,
          deactivationOrigin: 'dependency' as const,
          reviewStatus: 'reviewed' as const,
        },
        {
          ...fast,
          lifecycle: 'inactive' as const,
          deactivationOrigin: 'manual' as const,
          reviewStatus: 'pending' as const,
        },
        nopay,
      ],
      decisions: base.value.decisions.map((d) =>
        d.id === dEcom.id
          ? {
              ...d,
              status: 'resolved' as const,
              answer: {
                optionId: optYes.id,
                text: 'Yes',
                evidence: [span('s2', s2Text, 'Yes, include e-commerce shopping cart.')],
              },
            }
          : d
      ),
      dependencies: [
        {
          id: 'dep_ecom_cart',
          triggerDecisionId: dEcom.id,
          condition: { operator: 'equals' as const, optionId: optYes.id },
          effects: [
            { targetType: 'item' as const, targetId: cart.id, action: 'activate' as const },
          ],
        },
        {
          id: 'dep_ecom_loyalty',
          triggerDecisionId: dEcom.id,
          condition: { operator: 'not-equals' as const, optionId: optYes.id },
          effects: [
            { targetType: 'item' as const, targetId: loyalty.id, action: 'activate' as const },
          ],
        },
      ],
    };

    return {
      state,
      site: state.items[0]!,
      cart: state.items[1]!,
      loyalty: state.items[2]!,
      fast: state.items[3]!,
      nopay: state.items[4]!,
    };
  }

  it('distinguishes eligible manual pauses from ineligible excluded, superseded, active, and dependency-paused items', () => {
    const { state, site, cart, loyalty, fast, nopay } = buildReactivationFixture();

    // Eligible: manual pauses (confirmed + tentative)
    expect(canManuallyReactivateItem(state, cart).eligible).toBe(true);
    expect(canManuallyReactivateItem(state, cart).dependencyNote).toBeUndefined();
    expect(canManuallyReactivateItem(state, fast).eligible).toBe(true);

    // Manual pause whose governing dependency currently evaluates off is eligible with an honest dependencyNote
    const manualOnUnsatisfiedDep = canManuallyReactivateItem(state, {
      ...loyalty,
      deactivationOrigin: 'manual',
    });
    expect(manualOnUnsatisfiedDep.eligible).toBe(true);
    expect(manualOnUnsatisfiedDep.dependencyNote).toBeTruthy();

    // Ineligible: active, excluded, dependency-paused, and superseded
    expect(canManuallyReactivateItem(state, site).eligible).toBe(false);
    expect(canManuallyReactivateItem(state, nopay).eligible).toBe(false);
    expect(canManuallyReactivateItem(state, loyalty).eligible).toBe(false);
    expect(
      canManuallyReactivateItem(state, { ...cart, lifecycle: 'superseded' }).eligible
    ).toBe(false);

    // Legacy inactive without deactivationOrigin: conservative if dependency-governed, eligible if standalone
    expect(
      canManuallyReactivateItem(state, {
        ...loyalty,
        deactivationOrigin: undefined,
      }).eligible
    ).toBe(false);
    expect(
      canManuallyReactivateItem(state, {
        ...fast,
        deactivationOrigin: undefined,
      }).eligible
    ).toBe(true);
  });

  it('reactivates manually paused items via reactivateItemManually without auto-confirming or auto-reviewing, updates all views, and persists isolated across projects', () => {
    const adapter = createMemoryStorage();
    const { state, cart, fast, loyalty } = buildReactivationFixture('proj_react_a');
    const otherProject = briefSampleState('proj_react_b');
    expect(saveProjectState(state, adapter).ok).toBe(true);
    expect(saveProjectState(otherProject, adapter).ok).toBe(true);

    // Before reactivation: cart and fast are inactive, NOT in confirmed/unclear/checklist
    expect(inactiveItems(state).map((i) => i.id)).toEqual(
      expect.arrayContaining([cart.id, fast.id, loyalty.id])
    );
    expect(confirmedItems(state).some((i) => i.id === cart.id)).toBe(false);
    expect(unclearItems(state).some((i) => i.id === fast.id)).toBe(false);
    expect(orderedChecklistRows(state).some((r) => r.itemId === cart.id)).toBe(false);

    // 1) Reactivate manually paused confirmed+pending item (cart)
    const reactCart = reactivateItemManually({
      project: state,
      itemId: cart.id,
      now: T2,
      revisionId: 'rev_react_cart',
    });
    expect(reactCart.ok).toBe(true);
    if (!reactCart.ok) return;

    const restoredCart = reactCart.value.items.find((i) => i.id === cart.id)!;
    expect(restoredCart.lifecycle).toBe('active');
    expect(restoredCart.deactivationOrigin).toBeUndefined();
    // Preserves pending reviewStatus & original evidence — NEVER auto-marks reviewed!
    expect(restoredCart.commitment).toBe('confirmed');
    expect(restoredCart.reviewStatus).toBe('pending');
    expect(restoredCart.evidence[0]?.quote).toBe('shopping cart');

    // Enters Confirmed in Analysis, Pending review in Readiness & Brief, NOT confirmed Checklist yet
    expect(confirmedItems(reactCart.value).some((i) => i.id === cart.id)).toBe(true);
    expect(inactiveItems(reactCart.value).some((i) => i.id === cart.id)).toBe(false);
    expect(orderedChecklistRows(reactCart.value).some((r) => r.itemId === cart.id)).toBe(false);
    expect(computeReadiness(reactCart.value).confirmedPendingReviewCount).toBe(1);
    const briefWhilePending = buildStructuredBrief(
      reactCart.value,
      'Olive & Co.',
      'Manual Reactivation Test'
    );
    expect(briefWhilePending).toContain('Awaiting your review (not yet agreed):');
    expect(briefWhilePending).toContain('• Shopping cart');

    // History records accurate summary and semantic change label
    const lastRev = reactCart.value.revisions.at(-1)!;
    expect(lastRev.summary).toBe('Restored "Shopping cart".');
    expect(
      lastRev.changes.some((c) => formatStateChangeLabel(c) === 'Requirement restored')
    ).toBe(true);

    // 2) Reactivate manually paused tentative+pending item (fast) -> stays Unclear & pending
    const reactFast = reactivateItemManually({
      project: reactCart.value,
      itemId: fast.id,
      now: T3,
      revisionId: 'rev_react_fast',
    });
    expect(reactFast.ok).toBe(true);
    if (!reactFast.ok) return;

    const restoredFast = reactFast.value.items.find((i) => i.id === fast.id)!;
    expect(restoredFast.lifecycle).toBe('active');
    expect(restoredFast.commitment).toBe('tentative');
    expect(restoredFast.reviewStatus).toBe('pending');
    expect(unclearItems(reactFast.value).some((i) => i.id === fast.id)).toBe(true);
    expect(confirmedItems(reactFast.value).some((i) => i.id === fast.id)).toBe(false);

    // 3) Rejects superseded item without mutating state
    const supersededState = removeItem({
      project: reactFast.value,
      itemId: cart.id,
      now: T3,
      revisionId: 'rev_sup_cart',
    });
    expect(supersededState.ok).toBe(true);
    if (!supersededState.ok) return;
    const rejectedSup = reactivateItemManually({
      project: supersededState.value,
      itemId: cart.id,
      now: T3,
      revisionId: 'rev_reject_sup',
    });
    expect(rejectedSup.ok).toBe(false);

    // 4) Persists across reload and stays strictly isolated from other saved projects
    expect(saveProjectState(reactFast.value, adapter).ok).toBe(true);
    const reloadedA = loadProjectStateById('proj_react_a', adapter);
    const reloadedB = loadProjectStateById('proj_react_b', adapter);
    expect(reloadedA.ok).toBe(true);
    expect(reloadedB.ok).toBe(true);
    if (!reloadedA.ok || !reloadedB.ok) return;

    expect(
      reloadedA.value.items.find((i) => i.id === cart.id)?.lifecycle
    ).toBe('active');
    expect(
      reloadedA.value.items.find((i) => i.id === fast.id)?.lifecycle
    ).toBe('active');
    expect(
      reloadedA.value.items.find((i) => i.id === loyalty.id)?.lifecycle
    ).toBe('inactive');
    expect(reloadedB.value.items.length).toBe(otherProject.items.length);
    expect(reloadedB.value.version).toBe(otherProject.version);
  });

  it('reconciles session/back-button nav safely across 0, 1, and 20 clients and deleted or unanalysed projects', () => {
    const emptyMeta = { schemaVersion: 1 as const, clients: [], projects: [] };
    // 0 clients: landing stays landing, missing project degrades cleanly to dashboard
    expect(
      reconcileNavState(
        {
          screen: 'project',
          selectedClientId: 'missing-client',
          activeProjectId: 'missing-proj',
          section: 'brief',
        },
        emptyMeta,
        {}
      )
    ).toEqual({
      screen: 'dashboard',
      selectedClientId: null,
      activeProjectId: null,
      section: 'input',
    });

    // 20 clients + 20 projects: round-trips sessionStorage nav and falls back to 'input' when unanalysed
    const now = '2026-06-01T10:00:00.000Z';
    const manyMeta = {
      schemaVersion: 1 as const,
      clients: Array.from({ length: 20 }, (_, i) => ({
        id: `c-${i}`,
        name: `Client ${i}`,
        createdAt: now,
      })),
      projects: Array.from({ length: 20 }, (_, i) => ({
        id: `p-${i}`,
        clientId: `c-${i}`,
        name: `Project ${i}`,
        color: 'cobalt' as const,
        createdAt: now,
        updatedAt: now,
        draftRequestText: 'Draft text mid-edit',
        analysisOutdated: false,
        completedItemIds: [],
        customQuestions: [],
        questionTextOverrides: {},
        hiddenDecisionIds: [],
        briefDraft: null,
        customBriefSections: [],
      })),
    };

    const mem = new Map<string, string>();
    const fakeSession = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };
    const saved = {
      screen: 'project' as const,
      selectedClientId: 'c-19',
      activeProjectId: 'p-19',
      section: 'brief' as const,
    };
    expect(saveSessionNavState(saved, fakeSession)).toBe(true);
    const loaded = loadSessionNavState(fakeSession);
    expect(loaded).toEqual(saved);

    // Unanalysed project restores directly to Request tab ('input') instead of empty Brief
    expect(reconcileNavState(loaded, manyMeta, {})).toEqual({
      screen: 'project',
      selectedClientId: 'c-19',
      activeProjectId: 'p-19',
      section: 'input',
    });

    // Analysed project restores directly to the exact tab being edited ('brief')
    const sample = briefSampleState('p-19');
    expect(reconcileNavState(loaded, manyMeta, { 'p-19': sample })).toEqual(saved);
  });

  it('detects cross-tab localStorage updates on the same project before overwriting', () => {
    const local = briefSampleState('proj_two_tabs');
    const same = { ...local };
    expect(detectCrossTabVersionConflict(local, same)).toBeNull();

    const newerVersion = {
      ...local,
      version: local.version + 1,
      updatedAt: '2026-06-02T12:00:00.000Z',
    };
    const conflictA = detectCrossTabVersionConflict(local, newerVersion);
    expect(conflictA).not.toBeNull();
    expect(conflictA?.latestSavedVersion).toBe(local.version + 1);

    const sameVersionDiverged = {
      ...local,
      updatedAt: '2026-06-02T13:00:00.000Z',
    };
    const conflictB = detectCrossTabVersionConflict(local, sameVersionDiverged);
    expect(conflictB).not.toBeNull();
  });

  it('preserves exact UTF-16 highlight segments across 5000-char, Hindi, Hinglish, and emoji messages', () => {
    const hindi = 'मुझे 5 पेज की आधुनिक वेबसाइट चाहिए 🎨✨ ';
    const hinglish = 'Online booking system chahiye aur budget ₹20,000 hai 🚀 ';
    const padding = 'a'.repeat(5000 - hindi.length - hinglish.length);
    const fullText = `${hindi}${hinglish}${padding}`;
    expect(fullText.length).toBe(5000);

    const hiStart = fullText.indexOf('5 पेज की आधुनिक वेबसाइट');
    const hiEnd = hiStart + '5 पेज की आधुनिक वेबसाइट'.length;
    const engStart = fullText.indexOf('budget ₹20,000 hai 🚀');
    const engEnd = engStart + 'budget ₹20,000 hai 🚀'.length;

    const segments = buildHighlightSegments(fullText, [
      {
        itemId: 'i1',
        title: '5-page website',
        kind: 'confirmed',
        start: hiStart,
        end: hiEnd,
      },
      {
        itemId: 'i2',
        title: 'Budget ₹20,000',
        kind: 'unclear',
        start: engStart,
        end: engEnd,
      },
    ]);

    expect(segments.map((s) => s.text).join('')).toBe(fullText);
    expect(segments.find((s) => s.highlight?.itemId === 'i1')?.text).toBe(
      '5 पेज की आधुनिक वेबसाइट'
    );
    expect(segments.find((s) => s.highlight?.itemId === 'i2')?.text).toBe(
      'budget ₹20,000 hai 🚀'
    );
  });
});
