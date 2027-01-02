'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  ChangeProposal,
  EngineResult,
  Evidence,
  ProjectState,
} from '@/lib/contracts';
import {
  applyAuthorizedBatch,
  applyIndependentChangesWithHold,
  applyProposal,
  authorizeProposalPendingChanges,
  buildBuilderAuthorizationBinding,
  buildProposalFromReply,
  clearConditionalScope,
  reactivateItemManually,
  resolveDecision,
  updateItemManually,
  type AuthorizedBatchApproval,
} from '@/lib/engine';
import {
  analyseClientReply,
  analyseClientRequest,
  WorkspaceApiError,
} from './api';
import {
  briefSampleReplyDraft,
  briefSampleReplyText,
  briefSampleState,
  briefSampleText,
  exampleReplySource,
  SAMPLE_PROJECT_ID,
} from './example';
import {
  deleteProjectState,
  detectCrossTabVersionConflict,
  downloadProjectJson,
  isVersionConflictError,
  listAllSavedProjects,
  loadProjectStateById,
  loadSessionNavState,
  loadWorkspaceMeta,
  parseImportedProject,
  reconcileNavState,
  recoverHeldProposalForProject,
  saveHeldProposalForProject,
  saveProjectState,
  saveProposalBackupForProject,
  saveSessionNavState,
  saveWorkspaceMeta,
  type WorkspaceNavState,
} from './persistence';
import { ModalDialog } from './primitives';
import {
  addAppWarnings,
  addProjectWarnings,
  canManuallyReactivateItem,
  clearAppWarnings,
  clearProjectWarnings,
  createScopedWarningStore,
  migrateProjectWarnings,
  warningsForProject,
  type ScopedWarningStore,
} from './selectors';
import {
  FOLDER_COLOR_ORDER,
  type AppScreen,
  type ClientRecord,
  type CustomQuestion,
  type FolderColor,
  type ProjectFolderMeta,
  type QuestionPriority,
  type WorkspaceMetaStore,
  type WorkspaceSection,
} from './types';

export type EngineCommand = (ctx: {
  project: ProjectState;
  now: string;
  revisionId: string;
}) => EngineResult<ProjectState>;

export interface WorkspaceErrorState {
  message: string;
  retryable: boolean;
  canOfferSample?: boolean;
}

export interface ProjectVersionConflict {
  projectId: string;
  code: 'VERSION_CONFLICT' | 'STALE_VERSION';
  message: string;
  unsavedProject: ProjectState;
  latestSavedVersion: number | null;
  dismissedBanner: boolean;
}

const makeStamp = () => ({
  now: new Date().toISOString(),
  revisionId: crypto.randomUUID(),
});

function hydrateInitialState(): {
  meta: WorkspaceMetaStore;
  projectsMap: Record<string, ProjectState>;
  initialWarnings: string[];
} {
  if (typeof window === 'undefined') {
    return { meta: { schemaVersion: 1, clients: [], projects: [] }, projectsMap: {}, initialWarnings: [] };
  }

  const stored = listAllSavedProjects();
  const projectsMap: Record<string, ProjectState> = {};
  for (const p of stored.projects) {
    projectsMap[p.id] = p;
  }

  const initialWarnings = [...stored.warnings];
  if (stored.error) {
    initialWarnings.push(stored.error);
  }
  if (stored.corrupted.length > 0) {
    initialWarnings.push(
      `${stored.corrupted.length} corrupted saved project ${stored.corrupted.length === 1 ? 'entry was' : 'entries were'} skipped safely.`
    );
  }

  let meta = loadWorkspaceMeta();
  if (!meta) {
    if (stored.projects.length === 0) {
      meta = { schemaVersion: 1, clients: [], projects: [] };
      saveWorkspaceMeta(meta);
    } else {
      // Adopt pre-existing stored projects into a default client without losing them
      const now = new Date().toISOString();
      const defaultClientId = 'client-default';
      meta = {
        schemaVersion: 1,
        clients: [{ id: defaultClientId, name: 'Saved Projects', createdAt: now }],
        projects: stored.projects.map((p, idx) => ({
          id: p.id,
          clientId: defaultClientId,
          name: p.title,
          color: FOLDER_COLOR_ORDER[idx % FOLDER_COLOR_ORDER.length]!,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          draftRequestText: p.sources[0]?.text ?? '',
          analysisOutdated: false,
          completedItemIds: [],
          customQuestions: [],
          questionTextOverrides: {},
          hiddenDecisionIds: [],
          briefDraft: null,
          customBriefSections: [],
        })),
      };
      saveWorkspaceMeta(meta);
    }
  } else {
    // Reconcile any stored projects created outside metadata
    const knownIds = new Set(meta.projects.map((m) => m.id));
    const fallbackClientId = meta.clients[0]?.id ?? 'client-default';
    let changed = false;
    const clients = [...meta.clients];
    const projects = [...meta.projects];
    for (const p of stored.projects) {
      if (!knownIds.has(p.id)) {
        if (!clients.length) {
          clients.push({
            id: fallbackClientId,
            name: 'Saved Projects',
            createdAt: p.createdAt,
          });
        }
        projects.push({
          id: p.id,
          clientId: clients[0]!.id,
          name: p.title,
          color: FOLDER_COLOR_ORDER[projects.length % FOLDER_COLOR_ORDER.length]!,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          draftRequestText: p.sources[0]?.text ?? '',
          analysisOutdated: false,
          completedItemIds: [],
          customQuestions: [],
          questionTextOverrides: {},
          hiddenDecisionIds: [],
          briefDraft: null,
          customBriefSections: [],
        });
        changed = true;
      }
    }
    if (changed) {
      meta = { schemaVersion: 1, clients, projects };
      saveWorkspaceMeta(meta);
    }
  }

  return { meta, projectsMap, initialWarnings };
}

export interface WorkspaceContextValue {
  screen: AppScreen;
  setScreen: (screen: AppScreen) => void;
  section: WorkspaceSection;
  setSection: (section: WorkspaceSection) => void;

  clients: ClientRecord[];
  selectedClientId: string | null;
  selectClient: (clientId: string) => void;
  createClient: (name: string) => ClientRecord;
  renameClient: (clientId: string, name: string) => void;
  deleteClient: (clientId: string) => void;

  projectsMeta: ProjectFolderMeta[];
  projectsById: Record<string, ProjectState>;
  activeProjectId: string | null;
  activeMeta: ProjectFolderMeta | null;
  activeProject: ProjectState | null;
  activeClient: ClientRecord | null;

  createProject: (clientId: string, name: string, color: FolderColor) => void;
  renameProject: (projectId: string, name: string) => void;
  recolorProject: (projectId: string, color: FolderColor) => void;
  deleteProject: (projectId: string) => void;
  openProject: (projectId: string, initialSection?: WorkspaceSection) => void;
  openNewAnalysisFromLanding: () => void;
  pasteFromLanding: () => void;
  openSampleFromLanding: () => void;

  busy: boolean;
  busyLabel: string | null;
  error: WorkspaceErrorState | null;
  clearError: () => void;
  warnings: string[];
  dismissWarnings: () => void;
  dashboardWarnings: string[];
  dismissDashboardWarnings: () => void;
  storageSaved: boolean;
  activeVersionConflict: ProjectVersionConflict | null;
  reloadLatestProjectVersion: () => Promise<boolean>;
  dismissVersionConflictBanner: () => void;

  proposal: ChangeProposal | null;
  discardProposal: () => void;

  setDraftRequestText: (text: string) => void;
  analyseRequest: (text: string) => Promise<void>;
  loadSampleIntoActiveProject: () => void;
  cancelRequest: () => void;
  runCommands: (...commands: EngineCommand[]) => boolean;
  readClientReply: (replyText: string, forceSample?: boolean) => Promise<void>;
  applyApprovedProposal: (approved: ChangeProposal) => boolean;
  applyIndependentProposalChanges: (proposal: ChangeProposal) => {
    ok: boolean;
    appliedCount: number;
    heldCount: number;
    message: string;
  };
  confirmPendingChangeDecision: (input: {
    decisionId: string;
    sourceId?: string;
    quote: string;
    newReplyText?: string;
    answerText?: string;
  }) => { ok: true } | { ok: false; message: string };
  applyPendingChangesBatch: (input: {
    decisionIds: readonly string[];
    sourceId?: string;
    quote: string;
    newReplyText?: string;
  }) => { ok: true } | { ok: false; message: string };
  clearItemConditionalScope: (input: {
    itemId: string;
    sourceId?: string;
    quote: string;
    newReplyText?: string;
    decisionId?: string;
  }) => { ok: true } | { ok: false; message: string };
  reactivateInactiveItem: (
    itemId: string
  ) => { ok: true; warning?: string } | { ok: false; message: string };

  importProjectFile: (file: File) => Promise<void>;
  exportActiveProject: () => void;

  toggleChecklistItem: (itemId: string) => void;
  addManualChecklistItem: (text: string, note?: string) => void;
  updateManualChecklistItem: (id: string, text: string, note?: string) => void;
  deleteManualChecklistItem: (id: string) => void;
  reorderChecklistItems: (orderedIds: string[]) => void;
  resolveUnresolvedField: (input: {
    decisionId: string;
    optionId: string | null;
    resolvedValue: string;
    clientEvidenceText: string;
    addAsInternalTask?: boolean;
  }) => { ok: true } | { ok: false; message: string };
  addCustomQuestion: (
    text: string,
    priority: CustomQuestion['priority']
  ) => void;
  updateCustomQuestion: (questionId: string, text: string) => void;
  updateCustomQuestionPriority: (
    questionId: string,
    priority: CustomQuestion['priority']
  ) => void;
  deleteCustomQuestion: (questionId: string) => void;
  setQuestionTextOverride: (decisionId: string, text: string) => void;
  setQuestionPriorityOverride: (
    decisionId: string,
    priority: QuestionPriority
  ) => void;
  toggleHideDecision: (decisionId: string) => void;
  setBriefDraft: (base: string, text: string) => void;
  resetBriefDraft: () => void;
  addBriefSection: (heading: string, content: string) => void;
  updateBriefSection: (id: string, heading: string, content: string) => void;
  deleteBriefSection: (id: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(() => hydrateInitialState(), []);
  const initialNav = useMemo(
    () =>
      reconcileNavState(
        loadSessionNavState(),
        initial.meta,
        initial.projectsMap
      ),
    [initial]
  );
  const [meta, setMeta] = useState<WorkspaceMetaStore>(initial.meta);
  const [projectsById, setProjectsById] = useState<Record<string, ProjectState>>(
    initial.projectsMap
  );
  const [screen, setScreen] = useState<AppScreen>(initialNav.screen);
  const [section, setSection] = useState<WorkspaceSection>(initialNav.section);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(
    initialNav.selectedClientId
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    initialNav.activeProjectId
  );
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [appError, setAppError] = useState<WorkspaceErrorState | null>(null);
  const [errorsByProject, setErrorsByProject] = useState<
    Record<string, WorkspaceErrorState | null>
  >({});
  const [warningStore, setWarningStore] = useState<ScopedWarningStore>(() =>
    createScopedWarningStore(initial.initialWarnings)
  );
  const [metaStorageFailed, setMetaStorageFailed] = useState(false);
  const [storageFailedByProject, setStorageFailedByProject] = useState<
    Record<string, boolean>
  >({});
  const [proposalsByProject, setProposalsByProject] = useState<
    Record<string, ChangeProposal | null>
  >(() => {
    if (typeof window === 'undefined') return {};
    const restored: Record<string, ChangeProposal | null> = {};
    for (const [projectId, proj] of Object.entries(initial.projectsMap)) {
      const recovered = recoverHeldProposalForProject(projectId, proj.version);
      if (recovered) {
        // Keep stale held proposals visible for manual recovery; engine still
        // strictly rejects STALE_VERSION on any application attempt.
        restored[projectId] = recovered;
      }
    }
    return restored;
  });
  const [versionConflictsByProject, setVersionConflictsByProject] = useState<
    Record<string, ProjectVersionConflict>
  >({});
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
  } | null>(null);
  const confirmResolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const requestConfirm = useCallback(
    (req: {
      title: string;
      description: string;
      confirmLabel: string;
      danger?: boolean;
    }): Promise<boolean> => {
      if (confirmResolverRef.current) {
        confirmResolverRef.current(false);
        confirmResolverRef.current = null;
      }
      setConfirmDialog(req);
      return new Promise<boolean>((resolve) => {
        confirmResolverRef.current = resolve;
      });
    },
    []
  );
  const respondConfirm = useCallback((accepted: boolean) => {
    const resolve = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmDialog(null);
    resolve?.(accepted);
  }, []);
  const abortRef = useRef<AbortController | null>(null);
  const screenRef = useRef<AppScreen>(screen);
  const metaRef = useRef<WorkspaceMetaStore>(meta);
  const projectsByIdRef = useRef<Record<string, ProjectState>>(projectsById);
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  const busyProjectIdRef = useRef<string | null>(busyProjectId);
  const versionConflictsRef = useRef<Record<string, ProjectVersionConflict>>(
    versionConflictsByProject
  );
  const suppressHistoryPushRef = useRef(false);
  const lastHistoryKeyRef = useRef<string | null>(null);

  useEffect(() => {
    screenRef.current = screen;
    metaRef.current = meta;
    projectsByIdRef.current = projectsById;
    activeProjectIdRef.current = activeProjectId;
    busyProjectIdRef.current = busyProjectId;
    versionConflictsRef.current = versionConflictsByProject;
  });

  // Persist tab-scoped navigation state for reload recovery & sync browser Back/Forward history.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const nav: WorkspaceNavState = {
      screen,
      selectedClientId,
      activeProjectId,
      section,
    };
    saveSessionNavState(nav);

    const historyKey = `${screen}:${activeProjectId ?? ''}`;
    if (lastHistoryKeyRef.current === null) {
      lastHistoryKeyRef.current = historyKey;
      try {
        window.history.replaceState({ brNav: nav }, '');
      } catch {
        // Ignore restricted history environments
      }
      return;
    }

    if (suppressHistoryPushRef.current) {
      suppressHistoryPushRef.current = false;
      lastHistoryKeyRef.current = historyKey;
      return;
    }

    if (lastHistoryKeyRef.current !== historyKey) {
      lastHistoryKeyRef.current = historyKey;
      try {
        window.history.pushState({ brNav: nav }, '');
      } catch {
        // Ignore restricted history environments
      }
    } else {
      try {
        window.history.replaceState({ brNav: nav }, '');
      } catch {
        // Ignore restricted history environments
      }
    }
  }, [screen, selectedClientId, activeProjectId, section]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = (e: PopStateEvent) => {
      const candidate =
        e.state && typeof e.state === 'object' && 'brNav' in e.state
          ? (e.state as { brNav?: WorkspaceNavState }).brNav ?? null
          : null;
      const next = reconcileNavState(
        candidate,
        metaRef.current,
        projectsByIdRef.current
      );
      suppressHistoryPushRef.current = true;
      setScreen(next.screen);
      setSelectedClientId(next.selectedClientId);
      setActiveProjectId(next.activeProjectId);
      setSection(next.section);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Detect updates made in another browser tab to the same saved project.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea && e.storageArea !== window.localStorage) return;
      const loadedIds = Object.keys(projectsByIdRef.current);
      for (const projectId of loadedIds) {
        const localProject = projectsByIdRef.current[projectId];
        if (!localProject) continue;
        const stored = loadProjectStateById(projectId);
        if (!stored.ok) continue;
        const conflict = detectCrossTabVersionConflict(
          localProject,
          stored.value
        );
        if (conflict) {
          setVersionConflictsByProject((prev) => ({
            ...prev,
            [projectId]: {
              projectId,
              unsavedProject: localProject,
              latestSavedVersion: conflict.latestSavedVersion,
              code: 'VERSION_CONFLICT',
              message: conflict.message,
              dismissedBanner: false,
            },
          }));
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const busy = busyProjectId !== null && busyProjectId === activeProjectId;
  const storageSaved =
    !metaStorageFailed &&
    !(activeProjectId ? Boolean(storageFailedByProject[activeProjectId]) : false);

  const setProjectError = useCallback(
    (projectId: string | null, nextError: WorkspaceErrorState | null) => {
      if (!projectId) {
        setAppError(nextError);
        return;
      }
      setErrorsByProject((prev) => ({ ...prev, [projectId]: nextError }));
    },
    []
  );

  const setProjectProposal = useCallback(
    (
      projectId: string | null,
      nextProposal: ChangeProposal | null,
      expectedBaseVersion?: number
    ): boolean => {
      if (!projectId) return false;
      const persisted = saveHeldProposalForProject(
        projectId,
        nextProposal,
        undefined,
        expectedBaseVersion !== undefined
          ? { expectedBaseVersion }
          : undefined
      );
      if (!persisted.ok) {
        setWarningStore((prev) =>
          addProjectWarnings(prev, projectId, [
            persisted.reason === 'stale-tab'
              ? 'A newer held proposal exists in another tab. Reload to avoid overwriting or erasing it.'
              : 'Held proposal could not be saved to browser storage (quota or access limit). Keep this tab open until you apply or discard it.',
          ])
        );
        if (nextProposal !== null) {
          setProposalsByProject((prev) => ({ ...prev, [projectId]: nextProposal }));
        }
        return false;
      }
      setProposalsByProject((prev) => ({ ...prev, [projectId]: nextProposal }));
      return true;
    },
    []
  );

  const appendProjectWarnings = useCallback(
    (projectId: string | null, incoming: readonly string[]) => {
      if (incoming.length === 0) return;
      if (!projectId) {
        setWarningStore((prev) => addAppWarnings(prev, incoming));
        return;
      }
      setWarningStore((prev) => addProjectWarnings(prev, projectId, incoming));
    },
    []
  );

  const commitMeta = useCallback(
    (updater: (prev: WorkspaceMetaStore) => WorkspaceMetaStore) => {
      setMeta((prev) => {
        const next = updater(prev);
        const ok = saveWorkspaceMeta(next);
        setMetaStorageFailed(!ok);
        return next;
      });
    },
    []
  );

  const persistProject = useCallback(
    (
      project: ProjectState,
      options?: { allowOverwrite?: boolean }
    ): boolean => {
      // Prevent repeated automatic save attempts while an unresolved version
      // conflict exists on this project — keep the newer saved history safe
      // and retain the user's latest unsaved snapshot for recovery/export.
      const existingConflict = versionConflictsRef.current[project.id];
      if (existingConflict && !options?.allowOverwrite) {
        setStorageFailedByProject((prev) => ({ ...prev, [project.id]: true }));
        setVersionConflictsByProject((prev) => ({
          ...prev,
          [project.id]: {
            ...existingConflict,
            unsavedProject: project,
            dismissedBanner: false,
          },
        }));
        setProjectsById((prev) => ({ ...prev, [project.id]: project }));
        return false;
      }

      const res = saveProjectState(
        project,
        undefined,
        options?.allowOverwrite ? { allowOverwrite: true } : undefined
      );
      if (!res.ok) {
        setStorageFailedByProject((prev) => ({ ...prev, [project.id]: true }));
        if (isVersionConflictError(res.error.code)) {
          const latestSaved = loadProjectStateById(project.id);
          setVersionConflictsByProject((prev) => ({
            ...prev,
            [project.id]: {
              projectId: project.id,
              code: res.error.code as 'VERSION_CONFLICT' | 'STALE_VERSION',
              message: res.error.message,
              unsavedProject: project,
              latestSavedVersion: latestSaved.ok ? latestSaved.value.version : null,
              dismissedBanner: false,
            },
          }));
          setProjectsById((prev) => ({ ...prev, [project.id]: project }));
          return false;
        }
        setWarningStore((prev) =>
          addProjectWarnings(prev, project.id, [res.error.message])
        );
        return false;
      }

      setStorageFailedByProject((prev) => {
        if (!(project.id in prev)) return prev;
        const next = { ...prev };
        delete next[project.id];
        return next;
      });
      setVersionConflictsByProject((prev) => {
        if (!(project.id in prev)) return prev;
        const next = { ...prev };
        delete next[project.id];
        return next;
      });
      if (res.warnings.length > 0) {
        setWarningStore((prev) =>
          addProjectWarnings(prev, project.id, res.warnings)
        );
      }
      setProjectsById((prev) => ({ ...prev, [project.id]: project }));
      return true;
    },
    []
  );

  const activeMeta = useMemo(
    () => meta.projects.find((p) => p.id === activeProjectId) ?? null,
    [meta.projects, activeProjectId]
  );

  const activeProject = useMemo(
    () => (activeProjectId ? projectsById[activeProjectId] ?? null : null),
    [activeProjectId, projectsById]
  );

  const activeClient = useMemo(() => {
    const cid = activeMeta?.clientId ?? selectedClientId;
    return meta.clients.find((c) => c.id === cid) ?? null;
  }, [activeMeta?.clientId, selectedClientId, meta.clients]);

  const updateActiveMeta = useCallback(
    (updater: (current: ProjectFolderMeta) => ProjectFolderMeta) => {
      if (!activeProjectId) return;
      commitMeta((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === activeProjectId
            ? { ...updater(p), updatedAt: new Date().toISOString() }
            : p
        ),
      }));
    },
    [activeProjectId, commitMeta]
  );

  // Client CRUD
  const selectClient = useCallback((clientId: string) => {
    setSelectedClientId(clientId);
    setAppError(null);
  }, []);

  const createClient = useCallback(
    (name: string): ClientRecord => {
      const trimmed = name.trim() || 'Untitled Client';
      const record: ClientRecord = {
        id: `client-${crypto.randomUUID().slice(0, 8)}`,
        name: trimmed,
        createdAt: new Date().toISOString(),
      };
      commitMeta((prev) => ({
        ...prev,
        clients: [...prev.clients, record],
      }));
      setSelectedClientId(record.id);
      return record;
    },
    [commitMeta]
  );

  const renameClient = useCallback(
    (clientId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commitMeta((prev) => ({
        ...prev,
        clients: prev.clients.map((c) =>
          c.id === clientId ? { ...c, name: trimmed } : c
        ),
      }));
    },
    [commitMeta]
  );

  const deleteClient = useCallback(
    (clientId: string) => {
      const clientProjects = meta.projects.filter((p) => p.clientId === clientId);
      for (const proj of clientProjects) {
        deleteProjectState(proj.id);
      }
      setProjectsById((prev) => {
        const next = { ...prev };
        for (const proj of clientProjects) delete next[proj.id];
        return next;
      });
      setWarningStore((prev) => {
        let next = prev;
        for (const proj of clientProjects) {
          next = clearProjectWarnings(next, proj.id);
        }
        return next;
      });
      setErrorsByProject((prev) => {
        const next = { ...prev };
        for (const proj of clientProjects) delete next[proj.id];
        return next;
      });
      setProposalsByProject((prev) => {
        const next = { ...prev };
        for (const proj of clientProjects) delete next[proj.id];
        return next;
      });
      setVersionConflictsByProject((prev) => {
        const next = { ...prev };
        for (const proj of clientProjects) delete next[proj.id];
        return next;
      });
      setStorageFailedByProject((prev) => {
        const next = { ...prev };
        for (const proj of clientProjects) delete next[proj.id];
        return next;
      });
      commitMeta((prev) => {
        const remainingClients = prev.clients.filter((c) => c.id !== clientId);
        if (selectedClientId === clientId) {
          setSelectedClientId(remainingClients[0]?.id ?? null);
        }
        return {
          ...prev,
          clients: remainingClients,
          projects: prev.projects.filter((p) => p.clientId !== clientId),
        };
      });
      if (clientProjects.some((p) => p.id === activeProjectId)) {
        setActiveProjectId(null);
        setScreen('dashboard');
      }
    },
    [meta.projects, selectedClientId, activeProjectId, commitMeta]
  );

  // Project CRUD
  const createProject = useCallback(
    (clientId: string, name: string, color: FolderColor) => {
      const now = new Date().toISOString();
      const id = `proj-${crypto.randomUUID().slice(0, 8)}`;
      const folder: ProjectFolderMeta = {
        id,
        clientId,
        name: name.trim() || 'Untitled project',
        color,
        createdAt: now,
        updatedAt: now,
        draftRequestText: '',
        analysisOutdated: false,
        completedItemIds: [],
        customQuestions: [],
        questionTextOverrides: {},
        hiddenDecisionIds: [],
        briefDraft: null,
        customBriefSections: [],
      };
      commitMeta((prev) => ({
        ...prev,
        projects: [folder, ...prev.projects],
      }));
      setSelectedClientId(clientId);
      setActiveProjectId(id);
      setProjectProposal(id, null);
      setProjectError(id, null);
      setSection('input');
      setScreen('project');
    },
    [commitMeta, setProjectError, setProjectProposal]
  );

  const renameProject = useCallback(
    (projectId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commitMeta((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? { ...p, name: trimmed, updatedAt: new Date().toISOString() }
            : p
        ),
      }));
    },
    [commitMeta]
  );

  const recolorProject = useCallback(
    (projectId: string, color: FolderColor) => {
      commitMeta((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === projectId
            ? { ...p, color, updatedAt: new Date().toISOString() }
            : p
        ),
      }));
    },
    [commitMeta]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      deleteProjectState(projectId);
      setProjectsById((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setWarningStore((prev) => clearProjectWarnings(prev, projectId));
      setErrorsByProject((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setProposalsByProject((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setVersionConflictsByProject((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setStorageFailedByProject((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      commitMeta((prev) => ({
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
      }));
      if (activeProjectId === projectId) {
        setActiveProjectId(null);
        setScreen('dashboard');
      }
    },
    [activeProjectId, commitMeta]
  );

  const openProject = useCallback(
    (projectId: string, initialSection?: WorkspaceSection) => {
      const folder = meta.projects.find((p) => p.id === projectId);
      if (!folder) return;
      setSelectedClientId(folder.clientId);
      setActiveProjectId(projectId);
      const hasAnalysis = Boolean(projectsById[projectId]);
      setSection(initialSection ?? (hasAnalysis ? 'analysis' : 'input'));
      setScreen('project');
      window.scrollTo(0, 0);
    },
    [meta.projects, projectsById]
  );

  const openNewAnalysisFromLanding = useCallback(() => {
    setAppError(null);
    setScreen('dashboard');
    window.scrollTo(0, 0);
  }, []);

  const pasteFromLanding = useCallback(() => {
    const sampleClientId =
      meta.projects.find((p) => p.id === SAMPLE_PROJECT_ID)?.clientId ?? null;
    const empty = meta.projects.find(
      (p) =>
        p.clientId !== sampleClientId &&
        !projectsById[p.id] &&
        !p.draftRequestText.trim()
    );
    if (empty) {
      openProject(empty.id, 'input');
      return;
    }
    const client =
      meta.clients.find((c) => c.id !== sampleClientId) ??
      createClient('My client');
    createProject(
      client.id,
      'Untitled project',
      FOLDER_COLOR_ORDER[meta.projects.length % FOLDER_COLOR_ORDER.length]!
    );
    window.scrollTo(0, 0);
  }, [
    meta.projects,
    meta.clients,
    projectsById,
    openProject,
    createClient,
    createProject,
  ]);

  const openSampleFromLanding = useCallback(() => {
    const existingSample = meta.projects.find((p) => p.id === SAMPLE_PROJECT_ID);
    if (existingSample) {
      if (!projectsById[SAMPLE_PROJECT_ID]) {
        const sample = briefSampleState(SAMPLE_PROJECT_ID);
        persistProject(sample);
      }
      setSelectedClientId(existingSample.clientId);
      setActiveProjectId(SAMPLE_PROJECT_ID);
      setProjectProposal(SAMPLE_PROJECT_ID, null);
      setProjectError(SAMPLE_PROJECT_ID, null);
      setSection('analysis');
      setScreen('project');
      window.scrollTo(0, 0);
      return;
    }
    const client = meta.clients[0] ?? createClient('Olive & Co.');
    const now = new Date().toISOString();
    const sample = briefSampleState(SAMPLE_PROJECT_ID);
    persistProject(sample);
    commitMeta((prev) => ({
      ...prev,
      projects: [
        {
          id: SAMPLE_PROJECT_ID,
          clientId: client.id,
          name: 'Restaurant website',
          color: 'cobalt',
          createdAt: now,
          updatedAt: now,
          draftRequestText: briefSampleText,
          analysisOutdated: false,
          isSample: true,
          completedItemIds: [],
          customQuestions: [],
          questionTextOverrides: {},
          hiddenDecisionIds: [],
          briefDraft: null,
          customBriefSections: [],
        },
        ...prev.projects,
      ],
    }));
    setSelectedClientId(client.id);
    setActiveProjectId(SAMPLE_PROJECT_ID);
    setProjectProposal(SAMPLE_PROJECT_ID, null);
    setProjectError(SAMPLE_PROJECT_ID, null);
    setSection('analysis');
    setScreen('project');
    window.scrollTo(0, 0);
  }, [
    meta.projects,
    meta.clients,
    projectsById,
    persistProject,
    createClient,
    commitMeta,
    setProjectError,
    setProjectProposal,
  ]);

  // Request draft & analysis
  const setDraftRequestText = useCallback(
    (text: string) => {
      const original = activeProject?.sources[0]?.text ?? null;
      updateActiveMeta((cur) => ({
        ...cur,
        draftRequestText: text,
        analysisOutdated: original !== null && text !== original,
      }));
    },
    [activeProject, updateActiveMeta]
  );

  const cancelRequest = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const loadSampleIntoActiveProject = useCallback(async () => {
    if (!activeProjectId || projectsById[activeProjectId]) return;
    const typed = activeMeta?.draftRequestText.trim();
    if (typed && typed !== briefSampleText.trim()) {
      const ok = await requestConfirm({
        title: 'Replace typed request?',
        description: 'Replace the text you typed with the built-in example?',
        confirmLabel: 'Use example',
      });
      if (!ok) return;
    }
    if (!persistProject(briefSampleState(activeProjectId))) return;
    updateActiveMeta((cur) => ({
      ...cur,
      draftRequestText: briefSampleText,
      analysisOutdated: false,
      isSample: true,
      briefDraft: null,
    }));
    setProjectProposal(activeProjectId, null);
    setProjectError(activeProjectId, null);
    setWarningStore((prev) => clearProjectWarnings(prev, activeProjectId));
    setSection('analysis');
  }, [
    activeProjectId,
    activeMeta?.draftRequestText,
    projectsById,
    requestConfirm,
    persistProject,
    updateActiveMeta,
    setProjectError,
    setProjectProposal,
  ]);

  const analyseRequest = useCallback(
    async (text: string) => {
      const originProjectId = activeProjectId;
      if (!originProjectId) return;
      const trimmed = text.trim();
      if (!trimmed) {
        setProjectError(originProjectId, {
          message: "Paste your client's original project request first.",
          retryable: false,
        });
        return;
      }

      if (versionConflictsRef.current[originProjectId]) {
        setProjectError(originProjectId, {
          message: 'A newer version of this project is saved. Load the latest version before analysing again.',
          retryable: false,
        });
        return;
      }
      if (busyProjectIdRef.current && busyProjectIdRef.current !== originProjectId) {
        setProjectError(originProjectId, {
          message: 'Another project is still being processed. Wait for it to finish, then try again.',
          retryable: true,
        });
        return;
      }

      if (projectsById[originProjectId]) {
        const ok = await requestConfirm({
          title: 'Analyse again?',
          description:
            'This replaces the current points, answers, and client replies for this project.',
          confirmLabel: 'Analyse again',
          danger: true,
        });
        if (!ok) return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setBusyProjectId(originProjectId);
      setBusyLabel('Analysing request and checking exact source quotes…');
      setProjectError(originProjectId, null);

      try {
        const result = await analyseClientRequest(text, controller.signal);
        const newProject = result.project;

        // The folder may have been deleted while the request was running
        if (!metaRef.current.projects.some((p) => p.id === originProjectId)) return;

        // Keep authoritative ProjectState.id intact; migrate folder meta to match
        if (!persistProject(newProject)) {
          setProjectError(originProjectId, {
            message: 'The analysis could not be saved in this browser. Free some storage space, then try again.',
            retryable: true,
          });
          return;
        }
        if (originProjectId !== newProject.id) {
          if (projectsById[originProjectId]) {
            deleteProjectState(originProjectId);
            setProjectsById((prev) => {
              const next = { ...prev };
              delete next[originProjectId];
              return next;
            });
          }
          setErrorsByProject((prev) => {
            const next = { ...prev };
            delete next[originProjectId];
            return next;
          });
          setProposalsByProject((prev) => {
            const next = { ...prev };
            delete next[originProjectId];
            return next;
          });
          setVersionConflictsByProject((prev) => {
            const next = { ...prev };
            delete next[originProjectId];
            return next;
          });
          setStorageFailedByProject((prev) => {
            const next = { ...prev };
            delete next[originProjectId];
            return next;
          });
        }
        commitMeta((prev) => ({
          ...prev,
          projects: prev.projects.map((p) =>
            p.id === originProjectId
              ? {
                  ...p,
                  id: newProject.id,
                  name: p.name === 'Untitled project' ? newProject.title : p.name,
                  draftRequestText: text,
                  analysisOutdated: false,
                  isSample: false,
                  briefDraft: null,
                  completedItemIds: [],
                  checklistOrder: [],
                  hiddenDecisionIds: [],
                  questionTextOverrides: {},
                  questionPriorityOverrides: {},
                  updatedAt: new Date().toISOString(),
                }
              : p
          ),
        }));
        setProjectProposal(newProject.id, null);
        setProjectError(newProject.id, null);
        setWarningStore((prev) =>
          migrateProjectWarnings(prev, originProjectId, newProject.id, result.warnings)
        );
        // Guard against delayed async completion after user switched projects or screens
        if (
          screenRef.current === 'project' &&
          activeProjectIdRef.current === originProjectId
        ) {
          setActiveProjectId(newProject.id);
          setSection('analysis');
        }
      } catch (e) {
        if (e instanceof WorkspaceApiError) {
          setProjectError(originProjectId, {
            message: e.message,
            retryable: e.retryable,
            canOfferSample: e.code === 'PROVIDER_ERROR' || e.code === 'NETWORK_ERROR',
          });
        } else {
          setProjectError(originProjectId, {
            message: 'Something went wrong while analysing the request. Try again.',
            retryable: true,
            canOfferSample: true,
          });
        }
      } finally {
        if (busyProjectIdRef.current === originProjectId) {
          setBusyProjectId(null);
          setBusyLabel(null);
        }
      }
    },
    [
      activeProjectId,
      projectsById,
      requestConfirm,
      persistProject,
      commitMeta,
      setProjectError,
      setProjectProposal,
    ]
  );

  // Authoritative engine commands
  const runCommands = useCallback(
    (...commands: EngineCommand[]): boolean => {
      if (!activeProject) return false;
      const projectId = activeProject.id;
      let next = activeProject;
      const collectedWarnings: string[] = [];

      for (const cmd of commands) {
        const res = cmd({ project: next, ...makeStamp() });
        if (!res.ok) {
          setProjectError(projectId, {
            message: res.error.message,
            retryable: false,
          });
          return false;
        }
        next = res.value;
        if (res.warnings.length > 0) {
          collectedWarnings.push(...res.warnings);
        }
      }

      if (!persistProject(next)) {
        return false;
      }
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, collectedWarnings);
      return true;
    },
    [activeProject, persistProject, setProjectError, appendProjectWarnings]
  );

  // ClarifyLoop reply handling
  const readClientReply = useCallback(
    async (replyText: string, forceSample = false) => {
      if (!activeProject) return;
      const originProject = activeProject;
      const originProjectId = originProject.id;
      const originIsSample = Boolean(activeMeta?.isSample);
      if (!replyText.trim()) {
        setProjectError(originProjectId, {
          message: "Paste the client's reply first.",
          retryable: false,
        });
        return;
      }

      if (forceSample || (originIsSample && replyText.trim() === briefSampleReplyText.trim())) {
        const { now, revisionId: proposalId } = makeStamp();
        const built = buildProposalFromReply({
          project: originProject,
          source: exampleReplySource(now, replyText),
          replyDraft: briefSampleReplyDraft(originProject, replyText),
          proposalId,
        });
        if (!built.ok) {
          setProjectError(originProjectId, {
            message: built.error.message,
            retryable: false,
          });
          return;
        }
        setProjectProposal(originProjectId, built.value);
        setProjectError(originProjectId, null);
        appendProjectWarnings(originProjectId, built.warnings);
        return;
      }

      if (busyProjectIdRef.current && busyProjectIdRef.current !== originProjectId) {
        setProjectError(originProjectId, {
          message: 'Another project is still being processed. Wait for it to finish, then try again.',
          retryable: true,
        });
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setBusyProjectId(originProjectId);
      setBusyLabel('Reading client reply and verifying quotes…');
      setProjectError(originProjectId, null);

      try {
        const res = await analyseClientReply(
          originProject,
          replyText,
          controller.signal
        );
        // Always associate reply proposals & warnings strictly with originProjectId
        setProjectProposal(originProjectId, res.proposal);
        appendProjectWarnings(originProjectId, res.warnings);
      } catch (e) {
        if (e instanceof WorkspaceApiError) {
          setProjectError(originProjectId, {
            message: e.message,
            retryable: e.retryable,
            canOfferSample: originIsSample,
          });
        } else {
          setProjectError(originProjectId, {
            message: 'Could not interpret the client reply. Try again.',
            retryable: true,
          });
        }
      } finally {
        if (busyProjectIdRef.current === originProjectId) {
          setBusyProjectId(null);
          setBusyLabel(null);
        }
      }
    },
    [
      activeProject,
      activeMeta?.isSample,
      setProjectError,
      setProjectProposal,
      appendProjectWarnings,
    ]
  );

  const applyIndependentProposalChanges = useCallback(
    (
      proposal: ChangeProposal
    ): { ok: boolean; appliedCount: number; heldCount: number; message: string } => {
      if (!activeProject) {
        return {
          ok: false,
          appliedCount: 0,
          heldCount: 0,
          message: 'No active project selected.',
        };
      }
      const projectId = activeProject.id;
      const stamp = makeStamp();
      const res = applyIndependentChangesWithHold({
        project: activeProject,
        proposal,
        ...stamp,
      });
      if (!res.ok) {
        setProjectError(projectId, {
          message: res.error.message,
          retryable: false,
        });
        return {
          ok: false,
          appliedCount: 0,
          heldCount: proposal.changes.length,
          message: res.error.message,
        };
      }

      const {
        project: nextProject,
        heldProposal,
        appliedChangesCount,
        heldChangesCount,
      } = res.value;

      if (appliedChangesCount === 0) {
        const message =
          heldChangesCount > 0
            ? `All ${heldChangesCount} changes remain held for explicit verification.`
            : 'No applicable changes found in this proposal.';
        setProjectProposal(projectId, heldProposal ?? proposal);
        return { ok: true, appliedCount: 0, heldCount: heldChangesCount, message };
      }

      // Fail-closed ordering:
      // 1) Back up the full original unapplied proposal so a crash between
      //    pre-saving `heldProposal` and committing `nextProject` restores all
      //    original changes on reload.
      // 2) Pre-save the rebound `heldProposal`.
      // 3) Commit `nextProject`.
      // 4) Clear the crash-recovery backup.
      if (heldProposal) {
        if (!saveProposalBackupForProject(projectId, proposal)) {
          const msg =
            'Could not back up the original proposal in browser storage (quota or access limit). No changes were applied so nothing was lost.';
          setProjectError(projectId, { message: msg, retryable: false });
          return {
            ok: false,
            appliedCount: 0,
            heldCount: proposal.changes.length,
            message: msg,
          };
        }
        const preSave = saveHeldProposalForProject(projectId, heldProposal);
        if (!preSave.ok) {
          saveProposalBackupForProject(projectId, null);
          const msg =
            preSave.reason === 'stale-tab'
              ? 'A newer held proposal exists in another tab. No changes were applied.'
              : 'Could not save held changes to browser storage (quota or access limit). No changes were applied so nothing was lost.';
          setProjectError(projectId, { message: msg, retryable: false });
          return {
            ok: false,
            appliedCount: 0,
            heldCount: proposal.changes.length,
            message: msg,
          };
        }
      }

      if (!persistProject(nextProject)) {
        // Roll back pre-saved held proposal to the original unapplied proposal.
        saveHeldProposalForProject(projectId, proposal);
        saveProposalBackupForProject(projectId, null);
        return {
          ok: false,
          appliedCount: 0,
          heldCount: proposal.changes.length,
          message:
            'Could not save because a newer project version exists. Your held proposal was preserved.',
        };
      }

      saveProposalBackupForProject(projectId, null);
      setProposalsByProject((prev) => ({ ...prev, [projectId]: heldProposal }));
      if (!heldProposal) {
        saveHeldProposalForProject(projectId, null, undefined, {
          expectedBaseVersion: proposal.baseVersion,
        });
      }
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, res.warnings);

      const message =
        heldChangesCount > 0
          ? `Applied ${appliedChangesCount} independent ${appliedChangesCount === 1 ? 'change' : 'changes'}. ${heldChangesCount} ${heldChangesCount === 1 ? 'change remains' : 'changes remain'} held for verification.`
          : `Applied all ${appliedChangesCount} ${appliedChangesCount === 1 ? 'change' : 'changes'}.`;
      return {
        ok: true,
        appliedCount: appliedChangesCount,
        heldCount: heldChangesCount,
        message,
      };
    },
    [
      activeProject,
      persistProject,
      setProjectError,
      setProjectProposal,
      appendProjectWarnings,
    ]
  );

  const applyApprovedProposal = useCallback(
    (approved: ChangeProposal): boolean => {
      if (!activeProject) return false;
      const projectId = activeProject.id;
      const stamp = makeStamp();

      // E12.1 Explicit Authorization: upgrade any builder-selected pendingChange
      // acceptance from untrusted `ai-proposal` to `builder-verified` before applyProposal.
      const pendingDecisionIds: string[] = [];
      const pendingTargetItemIds = new Set<string>();
      for (const change of approved.changes) {
        if (change.type !== 'resolve_decision') continue;
        const dec = activeProject.decisions.find(
          (d) => d.id === change.decisionId
        );
        if (
          dec?.pendingChange?.status === 'pending' &&
          change.nextAnswer.optionId === dec.pendingChange.acceptOptionId
        ) {
          pendingDecisionIds.push(dec.id);
          pendingTargetItemIds.add(dec.pendingChange.targetItemId);
        }
      }

      let readyProposal = approved;
      if (pendingDecisionIds.length > 0) {
        const authRes = authorizeProposalPendingChanges({
          project: activeProject,
          proposal: approved,
          decisionIds: pendingDecisionIds,
          verifiedAt: stamp.now,
        });
        if (!authRes.ok) {
          setProjectError(projectId, {
            message: authRes.error.message,
            retryable: false,
          });
          return false;
        }
        readyProposal = authRes.value;
      }

      const res = applyProposal({
        project: activeProject,
        proposal: readyProposal,
        ...stamp,
      });
      if (!res.ok) {
        setProjectError(projectId, {
          message: res.error.message,
          retryable: false,
        });
        return false;
      }
      let next = res.value;
      for (const change of readyProposal.changes) {
        const id =
          change.type === 'add_item'
            ? change.item.id
            : change.type === 'update_item'
              ? change.itemId
              : null;
        if (!id || pendingTargetItemIds.has(id)) continue;
        const item = next.items.find((i) => i.id === id);
        if (!item || item.commitment !== 'confirmed' || item.reviewStatus !== 'pending') continue;
        if (next.reviewFlags.some((f) => f.itemId === item.id && f.status === 'open')) continue;
        const reviewed = updateItemManually({
          project: next,
          ...makeStamp(),
          itemId: item.id,
          patch: { reviewStatus: 'reviewed' },
        });
        if (reviewed.ok) next = reviewed.value;
      }
      if (!persistProject(next)) {
        return false;
      }
      setProjectProposal(projectId, null);
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, res.warnings);
      return true;
    },
    [
      activeProject,
      persistProject,
      setProjectError,
      setProjectProposal,
      appendProjectWarnings,
    ]
  );

  /**
   * Resolves a verbatim Evidence span against either an existing project source
   * or a newly pasted client reply (ingested cleanly via ClarifyLoop so the
   * engine assigns a canonical monotonic `Source.sequence`).
   */
  const resolveConfirmationEvidence = useCallback(
    (
      baseProject: ProjectState,
      input: { sourceId?: string; quote: string; newReplyText?: string }
    ):
      | { ok: true; project: ProjectState; evidence: Evidence[]; quoteText: string }
      | { ok: false; message: string } => {
      const trimmedNew = input.newReplyText?.trim() ?? '';
      let working = baseProject;
      let targetSourceId = input.sourceId;

      if (trimmedNew.length > 0) {
        const { now, revisionId } = makeStamp();
        const sourceId = `reply-${crypto.randomUUID().slice(0, 8)}`;
        const built = buildProposalFromReply({
          project: working,
          source: {
            id: sourceId,
            kind: 'reply',
            text: trimmedNew,
            createdAt: now,
          },
          replyDraft: {
            summary: 'Recorded client confirmation reply',
            newItems: [],
            itemUpdates: [],
            decisionResolutions: [],
            newDecisions: [],
            newRecommendations: [],
          },
          proposalId: `prop-src-${crypto.randomUUID().slice(0, 8)}`,
        });
        if (!built.ok) {
          return { ok: false, message: built.error.message };
        }
        const ingested = applyProposal({
          project: working,
          proposal: built.value,
          now,
          revisionId,
        });
        if (!ingested.ok) {
          return { ok: false, message: ingested.error.message };
        }
        working = ingested.value;
        targetSourceId = sourceId;
      }

      if (!targetSourceId) {
        return {
          ok: false,
          message: 'Select a client reply or paste the client confirmation message first.',
        };
      }
      const source = working.sources.find((s) => s.id === targetSourceId);
      if (!source) {
        return { ok: false, message: 'Selected client reply source was not found.' };
      }
      const rawQuote = input.quote.trim() || source.text.trim();
      const idx = source.text.indexOf(rawQuote);
      if (idx < 0 || rawQuote.length === 0) {
        return {
          ok: false,
          message: 'The pasted quote must match the selected client reply word for word.',
        };
      }
      const evidence: Evidence[] = [
        {
          sourceId: source.id,
          quote: rawQuote,
          start: idx,
          end: idx + rawQuote.length,
        },
      ];
      return { ok: true, project: working, evidence, quoteText: rawQuote };
    },
    []
  );

  const confirmPendingChangeDecision = useCallback(
    (input: {
      decisionId: string;
      sourceId?: string;
      quote: string;
      newReplyText?: string;
      answerText?: string;
    }): { ok: true } | { ok: false; message: string } => {
      if (!activeProject) {
        return { ok: false, message: 'No active project loaded.' };
      }
      const projectId = activeProject.id;
      const decision = activeProject.decisions.find(
        (d) => d.id === input.decisionId
      );
      if (!decision?.pendingChange || decision.pendingChange.status !== 'pending') {
        return {
          ok: false,
          message: 'This question does not have an open pending change.',
        };
      }

      const resolvedEv = resolveConfirmationEvidence(activeProject, input);
      if (!resolvedEv.ok) {
        setProjectError(projectId, {
          message: resolvedEv.message,
          retryable: false,
        });
        return resolvedEv;
      }

      const { now, revisionId } = makeStamp();
      const bindingRes = buildBuilderAuthorizationBinding({
        project: resolvedEv.project,
        decisionId: decision.id,
        evidence: resolvedEv.evidence,
        verifiedAt: now,
        revisionId,
      });
      if (!bindingRes.ok) {
        setProjectError(projectId, {
          message: bindingRes.error.message,
          retryable: false,
        });
        return { ok: false, message: bindingRes.error.message };
      }

      const nextRes = resolveDecision({
        project: resolvedEv.project,
        decisionId: decision.id,
        answer: {
          optionId: decision.pendingChange.acceptOptionId,
          text: input.answerText?.trim() || resolvedEv.quoteText,
          evidence: resolvedEv.evidence,
          authorizationBinding: bindingRes.value,
        },
        now,
        revisionId,
      });
      if (!nextRes.ok) {
        setProjectError(projectId, {
          message: nextRes.error.message,
          retryable: false,
        });
        return { ok: false, message: nextRes.error.message };
      }

      if (!persistProject(nextRes.value)) {
        return {
          ok: false,
          message: 'Could not save because a newer project version exists.',
        };
      }
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, nextRes.warnings);
      return { ok: true };
    },
    [
      activeProject,
      persistProject,
      resolveConfirmationEvidence,
      setProjectError,
      appendProjectWarnings,
    ]
  );

  const applyPendingChangesBatch = useCallback(
    (input: {
      decisionIds: readonly string[];
      sourceId?: string;
      quote: string;
      newReplyText?: string;
    }): { ok: true } | { ok: false; message: string } => {
      if (!activeProject) {
        return { ok: false, message: 'No active project loaded.' };
      }
      const projectId = activeProject.id;
      if (input.decisionIds.length === 0) {
        return { ok: false, message: 'Select at least one pending change to apply.' };
      }

      const resolvedEv = resolveConfirmationEvidence(activeProject, input);
      if (!resolvedEv.ok) {
        setProjectError(projectId, {
          message: resolvedEv.message,
          retryable: false,
        });
        return resolvedEv;
      }

      const { now, revisionId } = makeStamp();
      const approvals: AuthorizedBatchApproval[] = [];
      for (const decisionId of input.decisionIds) {
        const decision = resolvedEv.project.decisions.find(
          (d) => d.id === decisionId
        );
        if (!decision?.pendingChange || decision.pendingChange.status !== 'pending') {
          const msg = `This question does not have an open pending change.`;
          setProjectError(projectId, { message: msg, retryable: false });
          return { ok: false, message: msg };
        }
        const bindingRes = buildBuilderAuthorizationBinding({
          project: resolvedEv.project,
          decisionId: decision.id,
          evidence: resolvedEv.evidence,
          verifiedAt: now,
        });
        if (!bindingRes.ok) {
          setProjectError(projectId, {
            message: bindingRes.error.message,
            retryable: false,
          });
          return { ok: false, message: bindingRes.error.message };
        }
        approvals.push({
          decisionId: decision.id,
          optionId: decision.pendingChange.acceptOptionId,
          text: resolvedEv.quoteText,
          evidence: resolvedEv.evidence,
          authorizationBinding: bindingRes.value,
        });
      }

      const batchRes = applyAuthorizedBatch({
        project: resolvedEv.project,
        approvals,
        now,
        revisionId,
      });
      if (!batchRes.ok) {
        setProjectError(projectId, {
          message: batchRes.error.message,
          retryable: false,
        });
        return { ok: false, message: batchRes.error.message };
      }

      if (!persistProject(batchRes.value)) {
        return {
          ok: false,
          message: 'Could not save because a newer project version exists.',
        };
      }
      setProjectProposal(projectId, null);
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, batchRes.warnings);
      return { ok: true };
    },
    [
      activeProject,
      persistProject,
      resolveConfirmationEvidence,
      setProjectError,
      setProjectProposal,
      appendProjectWarnings,
    ]
  );

  const clearItemConditionalScope = useCallback(
    (input: {
      itemId: string;
      sourceId?: string;
      quote: string;
      newReplyText?: string;
      decisionId?: string;
    }): { ok: true } | { ok: false; message: string } => {
      if (!activeProject) {
        return { ok: false, message: 'No active project loaded.' };
      }
      const projectId = activeProject.id;
      const resolvedEv = resolveConfirmationEvidence(activeProject, input);
      if (!resolvedEv.ok) {
        setProjectError(projectId, {
          message: resolvedEv.message,
          retryable: false,
        });
        return resolvedEv;
      }

      const { now, revisionId } = makeStamp();
      const clearedRes = clearConditionalScope({
        project: resolvedEv.project,
        itemId: input.itemId,
        evidence: resolvedEv.evidence,
        ...(input.decisionId ? { decisionId: input.decisionId } : {}),
        now,
        revisionId,
      });
      if (!clearedRes.ok) {
        setProjectError(projectId, {
          message: clearedRes.error.message,
          retryable: false,
        });
        return { ok: false, message: clearedRes.error.message };
      }

      if (!persistProject(clearedRes.value)) {
        return {
          ok: false,
          message: 'Could not save because a newer project version exists.',
        };
      }
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, clearedRes.warnings);
      return { ok: true };
    },
    [
      activeProject,
      persistProject,
      resolveConfirmationEvidence,
      setProjectError,
      appendProjectWarnings,
    ]
  );

  const reactivateInactiveItem = useCallback(
    (
      itemId: string
    ): { ok: true; warning?: string } | { ok: false; message: string } => {
      if (!activeProject) {
        return { ok: false, message: 'No active project loaded.' };
      }
      const projectId = activeProject.id;
      const target = activeProject.items.find((i) => i.id === itemId);
      if (!target) {
        const msg = 'The selected requirement could not be found.';
        setProjectError(projectId, { message: msg, retryable: false });
        return { ok: false, message: msg };
      }

      const eligibility = canManuallyReactivateItem(activeProject, target);
      if (!eligibility.eligible) {
        setProjectError(projectId, {
          message: eligibility.reason,
          retryable: false,
        });
        return { ok: false, message: eligibility.reason };
      }

      const { now, revisionId } = makeStamp();
      const res = reactivateItemManually({
        project: activeProject,
        itemId,
        now,
        revisionId,
      });
      if (!res.ok) {
        setProjectError(projectId, {
          message: res.error.message,
          retryable: false,
        });
        return { ok: false, message: res.error.message };
      }

      if (!persistProject(res.value)) {
        return {
          ok: false,
          message: 'Could not save because a newer project version exists.',
        };
      }
      setProjectError(projectId, null);
      appendProjectWarnings(projectId, res.warnings);
      return { ok: true, warning: res.warnings[0] };
    },
    [activeProject, persistProject, setProjectError, appendProjectWarnings]
  );

  // Import / export
  const importProjectFile = useCallback(
    async (file: File) => {
      const reportImportError = (message: string) => {
        if (screenRef.current === 'project' && activeProjectIdRef.current) {
          setProjectError(activeProjectIdRef.current, {
            message,
            retryable: false,
          });
        } else {
          setAppError({ message, retryable: false });
        }
      };

      const text = await file.text().catch(() => '');
      const parsed = parseImportedProject(text);
      if (!parsed.ok) {
        reportImportError(
          `${parsed.message} Your existing projects were left unchanged.`
        );
        return;
      }
      const imported = parsed.project;
      const targetClientId =
        selectedClientId ?? meta.clients[0]?.id ?? createClient('Imported Projects').id;

      const mine = projectsById[imported.id];
      const hasStoredConflict = parsed.conflictWithExistingId || Boolean(mine);
      const isIdentical = Boolean(
        mine && JSON.stringify(mine) === JSON.stringify(imported)
      );

      if (hasStoredConflict && !isIdentical) {
        const versionHint = parsed.existingMetadata
          ? ` (saved version ${parsed.existingMetadata.version}, file version ${imported.version})`
          : '';
        const ok = await requestConfirm({
          title: 'Replace existing project?',
          description: `A saved project with this ID already exists${versionHint}. Replacing it will overwrite the existing project data and any changes made since the file was exported.`,
          confirmLabel: 'Replace project',
          danger: true,
        });
        if (!ok) {
          return;
        }
      }

      // Pass allowOverwrite: true ONLY for this explicitly confirmed JSON import
      // replacement — never as a default on routine saves.
      const saved = saveProjectState(
        imported,
        undefined,
        hasStoredConflict && !isIdentical ? { allowOverwrite: true } : undefined
      );
      if (!saved.ok) {
        reportImportError(
          `${saved.error.message} Your existing projects were left unchanged.`
        );
        return;
      }

      setStorageFailedByProject((prev) => {
        if (!(imported.id in prev)) return prev;
        const next = { ...prev };
        delete next[imported.id];
        return next;
      });
      setVersionConflictsByProject((prev) => {
        if (!(imported.id in prev)) return prev;
        const next = { ...prev };
        delete next[imported.id];
        return next;
      });
      setProjectsById((prev) => ({ ...prev, [imported.id]: imported }));
      commitMeta((prev) => {
        const exists = prev.projects.some((p) => p.id === imported.id);
        const now = new Date().toISOString();
        const projects = exists
          ? prev.projects.map((p) =>
              p.id === imported.id
                ? {
                    ...p,
                    name: imported.title,
                    draftRequestText: imported.sources[0]?.text ?? p.draftRequestText,
                    analysisOutdated: false,
                    updatedAt: now,
                  }
                : p
            )
          : [
              {
                id: imported.id,
                clientId: targetClientId,
                name: imported.title,
                color:
                  FOLDER_COLOR_ORDER[prev.projects.length % FOLDER_COLOR_ORDER.length]!,
                createdAt: imported.createdAt,
                updatedAt: now,
                draftRequestText: imported.sources[0]?.text ?? '',
                analysisOutdated: false,
                completedItemIds: [],
                customQuestions: [],
                questionTextOverrides: {},
                hiddenDecisionIds: [],
                briefDraft: null,
                customBriefSections: [],
              },
              ...prev.projects,
            ];
        return { ...prev, projects };
      });
      appendProjectWarnings(imported.id, [...parsed.warnings, ...saved.warnings]);
      setSelectedClientId(targetClientId);
      setActiveProjectId(imported.id);
      setProjectProposal(imported.id, null);
      setProjectError(imported.id, null);
      setAppError(null);
      setSection('analysis');
      setScreen('project');
    },
    [
      selectedClientId,
      meta.clients,
      projectsById,
      requestConfirm,
      createClient,
      commitMeta,
      setProjectError,
      setProjectProposal,
      appendProjectWarnings,
    ]
  );

  const exportActiveProject = useCallback(() => {
    if (!activeProject) return;
    const res = downloadProjectJson(activeProject, activeMeta?.name);
    if (!res.ok) {
      setProjectError(activeProject.id, {
        message: res.message,
        retryable: false,
      });
    }
  }, [activeProject, activeMeta?.name, setProjectError]);

  const reloadLatestProjectVersion = useCallback(async (): Promise<boolean> => {
    const projectId = activeProjectIdRef.current;
    if (!projectId) return false;
    const conflict = versionConflictsRef.current[projectId];
    if (conflict) {
      const confirmed = await requestConfirm({
        title: 'Load latest saved version?',
        description:
          'Loading the latest saved version will discard your unsaved local changes in this tab.',
        confirmLabel: 'Load latest version',
        danger: true,
      });
      if (!confirmed) return false;
    }
    const loaded = loadProjectStateById(projectId);
    if (!loaded.ok) {
      setProjectError(projectId, {
        message: loaded.error.message,
        retryable: false,
      });
      return false;
    }
    const latest = loaded.value;
    setProjectsById((prev) => ({ ...prev, [projectId]: latest }));
    commitMeta((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              draftRequestText: latest.sources[0]?.text ?? p.draftRequestText,
              analysisOutdated: false,
              updatedAt: latest.updatedAt,
            }
          : p
      ),
    }));
    setVersionConflictsByProject((prev) => {
      if (!(projectId in prev)) return prev;
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    setStorageFailedByProject((prev) => {
      if (!(projectId in prev)) return prev;
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    setProjectProposal(projectId, null);
    setProjectError(projectId, null);
    appendProjectWarnings(projectId, loaded.warnings);
    return true;
  }, [
    appendProjectWarnings,
    commitMeta,
    requestConfirm,
    setProjectError,
    setProjectProposal,
  ]);

  const dismissVersionConflictBanner = useCallback(() => {
    const projectId = activeProjectIdRef.current;
    if (!projectId) return;
    setVersionConflictsByProject((prev) => {
      const existing = prev[projectId];
      if (!existing) return prev;
      return {
        ...prev,
        [projectId]: { ...existing, dismissedBanner: true },
      };
    });
  }, []);

  // Checklist & UI overlay operations
  const toggleChecklistItem = useCallback(
    (itemId: string) => {
      updateActiveMeta((cur) => {
        const exists = cur.completedItemIds.includes(itemId);
        return {
          ...cur,
          completedItemIds: exists
            ? cur.completedItemIds.filter((id) => id !== itemId)
            : [...cur.completedItemIds, itemId],
        };
      });
    },
    [updateActiveMeta]
  );

  const addManualChecklistItem = useCallback(
    (text: string, note?: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const id = `task-${crypto.randomUUID().slice(0, 8)}`;
      updateActiveMeta((cur) => ({
        ...cur,
        manualChecklistItems: [
          ...(cur.manualChecklistItems ?? []),
          {
            id,
            text: trimmed,
            note: note?.trim() || undefined,
            createdAt: new Date().toISOString(),
          },
        ],
        checklistOrder: cur.checklistOrder ? [...cur.checklistOrder, id] : undefined,
      }));
    },
    [updateActiveMeta]
  );

  const updateManualChecklistItem = useCallback(
    (id: string, text: string, note?: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      updateActiveMeta((cur) => ({
        ...cur,
        manualChecklistItems: (cur.manualChecklistItems ?? []).map((item) =>
          item.id === id
            ? { ...item, text: trimmed, note: note?.trim() || undefined }
            : item
        ),
      }));
    },
    [updateActiveMeta]
  );

  const deleteManualChecklistItem = useCallback(
    (id: string) => {
      updateActiveMeta((cur) => ({
        ...cur,
        manualChecklistItems: (cur.manualChecklistItems ?? []).filter(
          (item) => item.id !== id
        ),
        completedItemIds: cur.completedItemIds.filter((cid) => cid !== id),
        checklistOrder: cur.checklistOrder?.filter((cid) => cid !== id),
      }));
    },
    [updateActiveMeta]
  );

  const reorderChecklistItems = useCallback(
    (orderedIds: string[]) => {
      updateActiveMeta((cur) => ({
        ...cur,
        checklistOrder: orderedIds,
      }));
    },
    [updateActiveMeta]
  );

  const resolveUnresolvedField = useCallback(
    ({
      decisionId,
      optionId,
      resolvedValue,
      clientEvidenceText,
      addAsInternalTask = false,
    }: {
      decisionId: string;
      optionId: string | null;
      resolvedValue: string;
      clientEvidenceText: string;
      addAsInternalTask?: boolean;
    }): { ok: true } | { ok: false; message: string } => {
      if (!activeProject) {
        return { ok: false, message: 'No active project loaded.' };
      }
      const projectId = activeProject.id;
      const value = resolvedValue.trim();
      if (!value) {
        return { ok: false, message: 'Enter a resolved value first.' };
      }

      const evidenceQuote = clientEvidenceText.trim();
      const { now, revisionId } = makeStamp();

      if (evidenceQuote.length > 0) {
        // Record client clarification as a real reply Source and apply through ClarifyLoop
        const decision = activeProject.decisions.find((d) => d.id === decisionId);
        const sourceId = `reply-${crypto.randomUUID().slice(0, 8)}`;
        const built = buildProposalFromReply({
          project: activeProject,
          source: {
            id: sourceId,
            kind: 'reply',
            text: evidenceQuote,
            createdAt: now,
          },
          replyDraft: {
            summary: `Client confirmed ${decision?.title ?? 'clarification'}: ${value}`,
            newItems: [],
            itemUpdates: [],
            decisionResolutions: [
              {
                targetDecisionId: decisionId,
                selectedOptionId: optionId,
                customAnswerText: optionId ? null : value,
                evidenceQuotes: [evidenceQuote],
              },
            ],
            newDecisions: [],
            newRecommendations: [],
          },
          proposalId: `prop-manual-${crypto.randomUUID().slice(0, 8)}`,
        });

        if (!built.ok) {
          setProjectError(projectId, {
            message: built.error.message,
            retryable: false,
          });
          return { ok: false, message: built.error.message };
        }

        // E12.1 Explicit Authorization: upgrade pending-change acceptance after
        // the builder reviewed the proposed diff and quote in the resolve modal.
        let proposalToApply = built.value;
        const acceptsPending =
          decision?.pendingChange?.status === 'pending' &&
          built.value.changes.some(
            (c) =>
              c.type === 'resolve_decision' &&
              c.decisionId === decisionId &&
              c.nextAnswer.optionId === decision.pendingChange!.acceptOptionId
          );
        if (acceptsPending) {
          const authRes = authorizeProposalPendingChanges({
            project: activeProject,
            proposal: built.value,
            decisionIds: [decisionId],
            verifiedAt: now,
          });
          if (!authRes.ok) {
            setProjectError(projectId, {
              message: authRes.error.message,
              retryable: false,
            });
            return { ok: false, message: authRes.error.message };
          }
          proposalToApply = authRes.value;
        }

        const applied = applyProposal({
          project: activeProject,
          proposal: proposalToApply,
          now,
          revisionId,
        });
        if (!applied.ok) {
          setProjectError(projectId, {
            message: applied.error.message,
            retryable: false,
          });
          return { ok: false, message: applied.error.message };
        }

        const allWarnings = [...built.warnings, ...applied.warnings];
        appendProjectWarnings(projectId, allWarnings);

        const updatedDecision = applied.value.decisions.find(
          (d) => d.id === decisionId
        );
        if (!updatedDecision || updatedDecision.status !== 'resolved') {
          if (proposalToApply.changes.length > 0) {
            persistProject(applied.value);
          }
          const reason =
            allWarnings[0] ??
            'The clarification was held open and not applied as a confirmed resolution.';
          setProjectError(projectId, { message: reason, retryable: false });
          return { ok: false, message: reason };
        }

        if (!persistProject(applied.value)) {
          return {
            ok: false,
            message: 'Could not save because a newer project version exists.',
          };
        }
        setProjectError(projectId, null);
      } else {
        const decision = activeProject.decisions.find((d) => d.id === decisionId);
        if (
          decision?.pendingChange?.status === 'pending' &&
          optionId === decision.pendingChange.acceptOptionId
        ) {
          const msg =
            'Confirming a deferred scope change requires verified client reply evidence.';
          setProjectError(projectId, { message: msg, retryable: false });
          return { ok: false, message: msg };
        }
        // Manual entry without client evidence — explicitly tracked with evidence: []
        const res = resolveDecision({
          project: activeProject,
          decisionId,
          answer: {
            optionId,
            text: value,
            evidence: [],
          },
          now,
          revisionId,
        });
        if (!res.ok) {
          setProjectError(projectId, {
            message: res.error.message,
            retryable: false,
          });
          return { ok: false, message: res.error.message };
        }
        if (!persistProject(res.value)) {
          return {
            ok: false,
            message: 'Could not save because a newer project version exists.',
          };
        }
        setProjectError(projectId, null);
        appendProjectWarnings(projectId, res.warnings);
      }

      if (addAsInternalTask) {
        addManualChecklistItem(
          value,
          evidenceQuote
            ? `From client clarification: "${evidenceQuote}"`
            : 'Manually added — awaiting client confirmation'
        );
      }
      return { ok: true };
    },
    [
      activeProject,
      persistProject,
      addManualChecklistItem,
      setProjectError,
      appendProjectWarnings,
    ]
  );

  const addCustomQuestion = useCallback(
    (text: string, priority: CustomQuestion['priority']) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      updateActiveMeta((cur) => ({
        ...cur,
        customQuestions: [
          ...cur.customQuestions,
          {
            id: `cq-${crypto.randomUUID().slice(0, 8)}`,
            text: trimmed,
            priority,
            createdAt: new Date().toISOString(),
          },
        ],
      }));
    },
    [updateActiveMeta]
  );

  const updateCustomQuestion = useCallback(
    (questionId: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      updateActiveMeta((cur) => ({
        ...cur,
        customQuestions: cur.customQuestions.map((q) =>
          q.id === questionId ? { ...q, text: trimmed } : q
        ),
      }));
    },
    [updateActiveMeta]
  );

  const updateCustomQuestionPriority = useCallback(
    (questionId: string, priority: CustomQuestion['priority']) => {
      updateActiveMeta((cur) => ({
        ...cur,
        customQuestions: cur.customQuestions.map((q) =>
          q.id === questionId ? { ...q, priority } : q
        ),
      }));
    },
    [updateActiveMeta]
  );

  const deleteCustomQuestion = useCallback(
    (questionId: string) => {
      updateActiveMeta((cur) => ({
        ...cur,
        customQuestions: cur.customQuestions.filter((q) => q.id !== questionId),
      }));
    },
    [updateActiveMeta]
  );

  const setQuestionTextOverride = useCallback(
    (decisionId: string, text: string) => {
      const trimmed = text.trim();
      updateActiveMeta((cur) => {
        const next = { ...cur.questionTextOverrides };
        if (trimmed) next[decisionId] = trimmed;
        else delete next[decisionId];
        return { ...cur, questionTextOverrides: next };
      });
    },
    [updateActiveMeta]
  );

  const setQuestionPriorityOverride = useCallback(
    (decisionId: string, priority: QuestionPriority) => {
      updateActiveMeta((cur) => ({
        ...cur,
        questionPriorityOverrides: {
          ...(cur.questionPriorityOverrides ?? {}),
          [decisionId]: priority,
        },
      }));
    },
    [updateActiveMeta]
  );

  const toggleHideDecision = useCallback(
    (decisionId: string) => {
      updateActiveMeta((cur) => {
        const hidden = cur.hiddenDecisionIds.includes(decisionId);
        return {
          ...cur,
          hiddenDecisionIds: hidden
            ? cur.hiddenDecisionIds.filter((id) => id !== decisionId)
            : [...cur.hiddenDecisionIds, decisionId],
        };
      });
    },
    [updateActiveMeta]
  );

  const setBriefDraft = useCallback(
    (base: string, text: string) => {
      updateActiveMeta((cur) => ({
        ...cur,
        briefDraft: { base, text },
      }));
    },
    [updateActiveMeta]
  );

  const resetBriefDraft = useCallback(() => {
    updateActiveMeta((cur) => ({ ...cur, briefDraft: null }));
  }, [updateActiveMeta]);

  const addBriefSection = useCallback(
    (heading: string, content: string) => {
      const trimmed = heading.trim();
      if (!trimmed) return;
      updateActiveMeta((cur) => ({
        ...cur,
        briefDraft: null,
        customBriefSections: [
          ...cur.customBriefSections,
          {
            id: `sec-${crypto.randomUUID().slice(0, 8)}`,
            heading: trimmed,
            content: content.trim(),
          },
        ],
      }));
    },
    [updateActiveMeta]
  );

  const updateBriefSection = useCallback(
    (id: string, heading: string, content: string) => {
      updateActiveMeta((cur) => ({
        ...cur,
        briefDraft: null,
        customBriefSections: cur.customBriefSections.map((s) =>
          s.id === id ? { ...s, heading: heading.trim() || s.heading, content } : s
        ),
      }));
    },
    [updateActiveMeta]
  );

  const deleteBriefSection = useCallback(
    (id: string) => {
      updateActiveMeta((cur) => ({
        ...cur,
        briefDraft: null,
        customBriefSections: cur.customBriefSections.filter((s) => s.id !== id),
      }));
    },
    [updateActiveMeta]
  );

  const activeError =
    screen === 'project' && activeProjectId
      ? (errorsByProject[activeProjectId] ?? null)
      : appError;

  const activeWarnings = useMemo(
    () => warningsForProject(warningStore, activeProjectId),
    [warningStore, activeProjectId]
  );

  const activeProposal = activeProjectId
    ? (proposalsByProject[activeProjectId] ?? null)
    : null;

  const activeVersionConflict = activeProjectId
    ? (versionConflictsByProject[activeProjectId] ?? null)
    : null;

  const value: WorkspaceContextValue = {
    screen,
    setScreen,
    section,
    setSection,
    clients: meta.clients,
    selectedClientId,
    selectClient,
    createClient,
    renameClient,
    deleteClient,
    projectsMeta: meta.projects,
    projectsById,
    activeProjectId,
    activeMeta,
    activeProject,
    activeClient,
    createProject,
    renameProject,
    recolorProject,
    deleteProject,
    openProject,
    openNewAnalysisFromLanding,
    pasteFromLanding,
    openSampleFromLanding,
    busy,
    busyLabel,
    error: activeError,
    clearError: () => {
      if (screen === 'project' && activeProjectId) {
        setProjectError(activeProjectId, null);
      } else {
        setAppError(null);
      }
    },
    warnings: activeWarnings,
    dismissWarnings: () => {
      if (activeProjectId) {
        setWarningStore((prev) => clearProjectWarnings(prev, activeProjectId));
      }
    },
    dashboardWarnings: warningStore.appWarnings,
    dismissDashboardWarnings: () => setWarningStore(clearAppWarnings),
    storageSaved,
    activeVersionConflict,
    reloadLatestProjectVersion,
    dismissVersionConflictBanner,
    proposal: activeProposal,
    discardProposal: () => {
      if (activeProjectId) {
        setProjectProposal(activeProjectId, null);
      }
    },
    setDraftRequestText,
    analyseRequest,
    loadSampleIntoActiveProject,
    cancelRequest,
    runCommands,
    readClientReply,
    applyApprovedProposal,
    applyIndependentProposalChanges,
    confirmPendingChangeDecision,
    applyPendingChangesBatch,
    clearItemConditionalScope,
    reactivateInactiveItem,
    importProjectFile,
    exportActiveProject,
    toggleChecklistItem,
    addManualChecklistItem,
    updateManualChecklistItem,
    deleteManualChecklistItem,
    reorderChecklistItems,
    resolveUnresolvedField,
    addCustomQuestion,
    updateCustomQuestion,
    updateCustomQuestionPriority,
    deleteCustomQuestion,
    setQuestionTextOverride,
    setQuestionPriorityOverride,
    toggleHideDecision,
    setBriefDraft,
    resetBriefDraft,
    addBriefSection,
    updateBriefSection,
    deleteBriefSection,
  };

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
      <ModalDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title ?? ''}
        description={confirmDialog?.description}
        onClose={() => respondConfirm(false)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => respondConfirm(false)}
            className="br-btn-outline"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => respondConfirm(true)}
            className={
              confirmDialog?.danger
                ? 'inline-flex min-h-[2.75rem] cursor-pointer items-center rounded-[10px] bg-[#BA1A1A] px-4 text-sm font-semibold text-white hover:bg-[#991515]'
                : 'br-btn-navy'
            }
          >
            {confirmDialog?.confirmLabel ?? 'Continue'}
          </button>
        </div>
      </ModalDialog>
    </WorkspaceContext.Provider>
  );
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspaceContext must be used inside WorkspaceProvider');
  }
  return ctx;
}
