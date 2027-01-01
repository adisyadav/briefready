import { ChangeProposalSchema, type ChangeProposal, type ProjectState } from '@/lib/contracts';
import {
  deleteProject,
  exportProjectToJson,
  importProjectFromJson,
  listProjects,
  loadProject,
  saveProject,
  type CorruptedProjectEntry,
  type SavedProjectMetadata,
  type StorageAdapter,
  type StorageErrorCode,
  type StorageResult,
} from '@/lib/storage';
import type { AppScreen, WorkspaceMetaStore, WorkspaceSection } from './types';

export interface SaveProjectStateOptions {
  /**
   * Explicitly opt into replacing an existing stored project (ONLY for
   * explicitly user-confirmed replacement operations such as JSON import).
   * Routine saves MUST leave this unset/false so revision-ancestry protection
   * remains enforced.
   */
  allowOverwrite?: boolean;
  expectedVersion?: number;
}

export function isVersionConflictError(
  code: StorageErrorCode | undefined
): code is 'VERSION_CONFLICT' | 'STALE_VERSION' {
  return code === 'VERSION_CONFLICT' || code === 'STALE_VERSION';
}

export const WORKSPACE_META_KEY = 'briefready:ui-meta:v1';
export const WORKSPACE_SESSION_NAV_KEY = 'briefready:session-nav:v1';
export const HELD_PROPOSALS_KEY = 'briefready:held-proposals:v1';
export const HELD_PROPOSAL_BACKUP_KEY = 'briefready:held-proposal-backup:v1';

/**
 * Crash-recovery backup for the full original unapplied proposal written
 * before partial application pre-saves `heldProposal`. If execution stops
 * between pre-saving `heldProposal` and committing `nextProject`, reload
 * restores the full unapplied proposal when its `baseVersion === project.version`.
 */
export function loadProposalBackups(
  storage?: Pick<Storage, 'getItem'>
): Record<string, ChangeProposal> {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return {};
    const raw = target.getItem(HELD_PROPOSAL_BACKUP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, ChangeProposal> = {};
    for (const [projectId, candidate] of Object.entries(parsed)) {
      if (candidate == null) continue;
      const valid = ChangeProposalSchema.safeParse(candidate);
      if (valid.success && valid.data.projectId === projectId) {
        result[projectId] = valid.data;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveProposalBackupForProject(
  projectId: string,
  proposal: ChangeProposal | null,
  storage?: Pick<Storage, 'getItem' | 'setItem'>
): boolean {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return false;
    const latest = loadProposalBackups(target);
    if (proposal) {
      latest[projectId] = proposal;
    } else {
      delete latest[projectId];
    }
    target.setItem(HELD_PROPOSAL_BACKUP_KEY, JSON.stringify(latest));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reconciles persisted held proposals with any crash-recovery backup.
 * When `backup.baseVersion === projectVersion`, an interrupted partial-apply
 * occurred before `persistProject` succeeded, so the full original proposal
 * takes precedence and zero unapplied changes are lost.
 */
export function recoverHeldProposalForProject(
  projectId: string,
  projectVersion: number,
  storage?: Pick<Storage, 'getItem'>
): ChangeProposal | null {
  const backups = loadProposalBackups(storage);
  const backup = backups[projectId];
  if (backup && backup.baseVersion === projectVersion) {
    return backup;
  }
  const held = loadHeldProposals(storage);
  return held[projectId] ?? null;
}

/**
 * Loads validated held/pending ChangeProposals across page reloads and navigation
 * without requiring any shared `ProjectState` (`schemaVersion: 1`) schema change.
 */
export function loadHeldProposals(
  storage?: Pick<Storage, 'getItem'>
): Record<string, ChangeProposal> {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return {};
    const raw = target.getItem(HELD_PROPOSALS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, ChangeProposal> = {};
    for (const [projectId, candidate] of Object.entries(parsed)) {
      if (candidate == null) continue;
      const valid = ChangeProposalSchema.safeParse(candidate);
      if (valid.success && valid.data.projectId === projectId) {
        result[projectId] = valid.data;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveHeldProposals(
  proposals: Record<string, ChangeProposal | null | undefined>,
  storage?: Pick<Storage, 'setItem'>
): boolean {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return false;
    const clean: Record<string, ChangeProposal> = {};
    for (const [projectId, prop] of Object.entries(proposals)) {
      if (prop) clean[projectId] = prop;
    }
    target.setItem(HELD_PROPOSALS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

/**
 * Updates a single project's held proposal in storage by merging against the
 * latest persisted map so concurrent tabs editing other projects cannot erase
 * unrelated held proposals. Never overwrites a newer held proposal for the same
 * project if `expectedBaseVersion` is older than what is already persisted.
 */
export function saveHeldProposalForProject(
  projectId: string,
  proposal: ChangeProposal | null,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  options?: { expectedBaseVersion?: number }
): { ok: boolean; reason?: 'storage-error' | 'stale-tab' } {
  try {
    const target =
      storage ??
      (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return { ok: false, reason: 'storage-error' };
    const latest = loadHeldProposals(target);
    const existing = latest[projectId];
    if (
      proposal &&
      existing &&
      existing.baseVersion > proposal.baseVersion
    ) {
      return { ok: false, reason: 'stale-tab' };
    }
    if (
      proposal === null &&
      existing &&
      options?.expectedBaseVersion !== undefined &&
      existing.baseVersion > options.expectedBaseVersion
    ) {
      return { ok: false, reason: 'stale-tab' };
    }
    if (proposal) {
      latest[projectId] = proposal;
    } else {
      delete latest[projectId];
    }
    target.setItem(HELD_PROPOSALS_KEY, JSON.stringify(latest));
    return { ok: true };
  } catch {
    return { ok: false, reason: 'storage-error' };
  }
}

export interface WorkspaceNavState {
  screen: AppScreen;
  selectedClientId: string | null;
  activeProjectId: string | null;
  section: WorkspaceSection;
}

const VALID_SCREENS: ReadonlySet<string> = new Set<AppScreen>([
  'landing',
  'dashboard',
  'project',
]);
const VALID_SECTIONS: ReadonlySet<string> = new Set<WorkspaceSection>([
  'input',
  'analysis',
  'questions',
  'checklist',
  'brief',
  'readiness',
  'history',
]);

export function loadSessionNavState(
  storage?: Pick<Storage, 'getItem'>
): WorkspaceNavState | null {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    if (!target) return null;
    const raw = target.getItem(WORKSPACE_SESSION_NAV_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceNavState>;
    if (
      typeof parsed.screen !== 'string' ||
      !VALID_SCREENS.has(parsed.screen) ||
      typeof parsed.section !== 'string' ||
      !VALID_SECTIONS.has(parsed.section)
    ) {
      return null;
    }
    return {
      screen: parsed.screen as AppScreen,
      selectedClientId:
        typeof parsed.selectedClientId === 'string'
          ? parsed.selectedClientId
          : null,
      activeProjectId:
        typeof parsed.activeProjectId === 'string'
          ? parsed.activeProjectId
          : null,
      section: parsed.section as WorkspaceSection,
    };
  } catch {
    return null;
  }
}

export function saveSessionNavState(
  nav: WorkspaceNavState,
  storage?: Pick<Storage, 'setItem'>
): boolean {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    if (!target) return false;
    target.setItem(WORKSPACE_SESSION_NAV_KEY, JSON.stringify(nav));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reconciles a restored session or browser-history navigation snapshot against
 * the current clients and saved projects so deleted or unanalysed projects
 * never leave the workspace in a broken screen or tab.
 */
export function reconcileNavState(
  nav: WorkspaceNavState | null,
  meta: WorkspaceMetaStore,
  projectsMap: Record<string, ProjectState>
): WorkspaceNavState {
  const defaultClientId = meta.clients[0]?.id ?? null;
  if (!nav) {
    return {
      screen: 'landing',
      selectedClientId: defaultClientId,
      activeProjectId: null,
      section: 'input',
    };
  }

  const validClientId =
    nav.selectedClientId &&
    meta.clients.some((c) => c.id === nav.selectedClientId)
      ? nav.selectedClientId
      : defaultClientId;

  if (nav.screen === 'project') {
    const metaEntry = nav.activeProjectId
      ? meta.projects.find((p) => p.id === nav.activeProjectId)
      : undefined;
    if (!metaEntry) {
      return {
        screen: 'dashboard',
        selectedClientId: validClientId,
        activeProjectId: null,
        section: 'input',
      };
    }
    const hasProjectState = Boolean(projectsMap[metaEntry.id]);
    return {
      screen: 'project',
      selectedClientId: metaEntry.clientId,
      activeProjectId: metaEntry.id,
      section: hasProjectState ? nav.section : 'input',
    };
  }

  return {
    screen: nav.screen,
    selectedClientId: validClientId,
    activeProjectId: null,
    section: 'input',
  };
}

/**
 * Detects when another browser tab has written a newer or divergent version of
 * the same project to localStorage so the current tab can warn before overwriting.
 */
export function detectCrossTabVersionConflict(
  localProject: ProjectState,
  storedProject: ProjectState
): { latestSavedVersion: number; message: string } | null {
  if (storedProject.version > localProject.version) {
    return {
      latestSavedVersion: storedProject.version,
      message: `Another tab saved version ${storedProject.version} while this tab is still on version ${localProject.version}.`,
    };
  }
  if (
    storedProject.version === localProject.version &&
    storedProject.updatedAt !== localProject.updatedAt
  ) {
    return {
      latestSavedVersion: storedProject.version,
      message: `Another tab updated version ${storedProject.version} of this project.`,
    };
  }
  return null;
}

/**
 * Multi-project authoritative persistence built directly on Aditya's validated
 * `@/lib/storage`. Never deletes other saved projects as a side effect of saving.
 */
export function loadProjectStateById(
  projectId: string,
  adapter?: StorageAdapter
): StorageResult<ProjectState> {
  return loadProject(projectId, adapter);
}

export function listAllSavedProjects(adapter?: StorageAdapter): {
  projects: ProjectState[];
  corrupted: CorruptedProjectEntry[];
  warnings: string[];
  error: string | null;
} {
  const listed = listProjects(adapter);
  if (!listed.ok) {
    return {
      projects: [],
      corrupted: [],
      warnings: [],
      error: listed.error.message,
    };
  }

  const projects: ProjectState[] = [];
  const warnings = [...listed.warnings];

  for (const meta of listed.value.projects) {
    const loaded = loadProject(meta.id, adapter);
    if (loaded.ok) {
      projects.push(loaded.value);
      warnings.push(...loaded.warnings);
    } else {
      warnings.push(`Could not load saved project "${meta.title}": ${loaded.error.message}`);
    }
  }

  return {
    projects,
    corrupted: listed.value.corrupted,
    warnings,
    error: null,
  };
}

/**
 * Saves one authoritative ProjectState without modifying or deleting any other
 * stored projects in localStorage.
 *
 * Enforces revision-ancestry and version-conflict protection by default
 * (never passes `allowOverwrite: true` unless explicitly requested for a
 * user-confirmed replacement operation such as JSON import).
 */
export function saveProjectState(
  project: ProjectState,
  adapter?: StorageAdapter,
  options?: SaveProjectStateOptions
): StorageResult<ProjectState> {
  const saveOpts = options?.allowOverwrite
    ? {
        allowOverwrite: true as const,
        ...(options.expectedVersion !== undefined
          ? { expectedVersion: options.expectedVersion }
          : {}),
      }
    : options?.expectedVersion !== undefined
      ? { expectedVersion: options.expectedVersion }
      : {};
  const res = saveProject(project, saveOpts, adapter);
  if (!res.ok) return res;
  return { ok: true, value: project, warnings: res.warnings };
}

export function deleteProjectState(
  projectId: string,
  adapter?: StorageAdapter
): StorageResult<boolean> {
  return deleteProject(projectId, adapter);
}

export function parseImportedProject(
  raw: string,
  adapter?: StorageAdapter
): {
  ok: true;
  project: ProjectState;
  warnings: string[];
  conflictWithExistingId: boolean;
  existingMetadata: SavedProjectMetadata | null;
} | {
  ok: false;
  message: string;
} {
  const res = importProjectFromJson(raw, adapter);
  if (!res.ok) {
    return { ok: false, message: res.error.message };
  }
  return {
    ok: true,
    project: res.value.project,
    warnings: res.warnings,
    conflictWithExistingId: res.value.conflictWithExistingId,
    existingMetadata: res.value.existingMetadata,
  };
}

export function formatProjectJson(
  project: ProjectState
): { ok: true; json: string } | { ok: false; message: string } {
  const exported = exportProjectToJson(project);
  if (!exported.ok) {
    return { ok: false, message: exported.error.message };
  }
  return { ok: true, json: exported.value };
}

export function downloadProjectJson(
  project: ProjectState,
  filename?: string
): { ok: true } | { ok: false; message: string } {
  const exported = exportProjectToJson(project);
  if (!exported.ok) {
    return { ok: false, message: exported.error.message };
  }
  const safeName = (filename ?? project.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'briefready-project';
  const url = URL.createObjectURL(
    new Blob([exported.value], { type: 'application/json' })
  );
  Object.assign(document.createElement('a'), {
    href: url,
    download: `${safeName}.json`,
  }).click();
  URL.revokeObjectURL(url);
  return { ok: true };
}

export function downloadTextFile(
  content: string,
  filename: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  Object.assign(document.createElement('a'), {
    href: url,
    download: filename,
  }).click();
  URL.revokeObjectURL(url);
}

/**
 * Loads frontend-only client/folder/checklist UI metadata.
 * Kept strictly separate from `briefready:project:*` authoritative storage.
 */
export function loadWorkspaceMeta(
  storage?: Pick<Storage, 'getItem'>
): WorkspaceMetaStore | null {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return null;
    const raw = target.getItem(WORKSPACE_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceMetaStore>;
    if (
      parsed.schemaVersion !== 1 ||
      !Array.isArray(parsed.clients) ||
      !Array.isArray(parsed.projects)
    ) {
      return null;
    }
    return parsed as WorkspaceMetaStore;
  } catch {
    return null;
  }
}

export function saveWorkspaceMeta(
  meta: WorkspaceMetaStore,
  storage?: Pick<Storage, 'setItem'>
): boolean {
  try {
    const target =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return false;
    target.setItem(WORKSPACE_META_KEY, JSON.stringify(meta));
    return true;
  } catch {
    return false;
  }
}

/* Legacy single-project aliases retained for backward-compatible imports. */
export function load(): ProjectState | null {
  const all = listAllSavedProjects();
  return all.projects[0] ?? null;
}

export function save(project: ProjectState | null): boolean {
  if (!project) return true;
  return saveProjectState(project).ok;
}

export function parseProject(raw: string): ProjectState | null {
  const res = parseImportedProject(raw);
  return res.ok ? res.project : null;
}

export function download(project: ProjectState): void {
  downloadProjectJson(project);
}
