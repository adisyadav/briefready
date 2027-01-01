/**
 * Frontend-only workspace metadata types (clients, folder colours, UI overlays).
 * Authoritative project state always uses `@/lib/contracts` `ProjectState`.
 */

export type FolderColor =
  | 'cobalt'
  | 'coral'
  | 'amber'
  | 'jade'
  | 'violet'
  | 'vermilion';

export const FOLDER_COLORS: Record<
  FolderColor,
  { label: string; hex: string; text: string; muted: string; tabHex: string }
> = {
  cobalt: {
    label: 'Sky',
    hex: '#BCE6FA',
    tabHex: '#BCE6FA',
    text: '#1A1B1F',
    muted: 'rgba(26,27,31,0.78)',
  },
  coral: {
    label: 'Coral',
    hex: '#FA8F65',
    tabHex: '#FA8F65',
    text: '#1A1B1F',
    muted: 'rgba(26,27,31,0.78)',
  },
  amber: {
    label: 'Sand',
    hex: '#F3BC76',
    tabHex: '#F3BC76',
    text: '#1A1B1F',
    muted: 'rgba(26,27,31,0.78)',
  },
  jade: {
    label: 'Sage',
    hex: '#A8C3A8',
    tabHex: '#A8C3A8',
    text: '#1A1B1F',
    muted: 'rgba(26,27,31,0.78)',
  },
  violet: {
    label: 'Lime',
    hex: '#C4F042',
    tabHex: '#C4F042',
    text: '#1A1B1F',
    muted: 'rgba(26,27,31,0.78)',
  },
  vermilion: {
    label: 'Lemon',
    hex: '#E0F45E',
    tabHex: '#E0F45E',
    text: '#1A1B1F',
    muted: 'rgba(26,27,31,0.78)',
  },
};

export const FOLDER_COLOR_ORDER: FolderColor[] = [
  'cobalt',
  'coral',
  'amber',
  'jade',
  'violet',
  'vermilion',
];

export interface ClientRecord {
  id: string;
  name: string;
  createdAt: string;
}

export type QuestionPriority = 'high' | 'medium' | 'low';

export interface CustomQuestion {
  id: string;
  text: string;
  priority: 'quote-blocking' | 'effort-shaping' | 'detail';
  createdAt: string;
}

export interface CustomBriefSection {
  id: string;
  heading: string;
  content: string;
}

export interface ManualChecklistItem {
  id: string;
  text: string;
  note?: string;
  createdAt: string;
}

/**
 * Per-project UI metadata stored separately from Aditya's `ProjectState`
 * so authoritative storage records stay 100% schema-compliant.
 */
export interface ProjectFolderMeta {
  id: string;
  clientId: string;
  name: string;
  color: FolderColor;
  createdAt: string;
  updatedAt: string;
  /** Draft request text before analysis or while editing original request. */
  draftRequestText: string;
  /** True when user modified draftRequestText after the last analysis. */
  analysisOutdated: boolean;
  /** Marks synthetic/sample projects clearly on screen. */
  isSample?: boolean;
  /** Checked-off deliverable/task IDs (UI completion state only). */
  completedItemIds: string[];
  /** Manually added internal checklist tasks (distinct from client-confirmed deliverables). */
  manualChecklistItems?: ManualChecklistItem[];
  /** Optional display ordering for checklist IDs (engine itemIds + manual task IDs). */
  checklistOrder?: string[];
  /** Builder-added custom questions (separate from engine decisions). */
  customQuestions: CustomQuestion[];
  /** Optional builder wording overrides for engine decision questions (display/copy only). */
  questionTextOverrides: Record<string, string>;
  /** Optional manual Clarification Priority overrides for engine decisions (UI overlay). */
  questionPriorityOverrides?: Record<string, QuestionPriority>;
  /** Engine decision IDs hidden from the outgoing question list by the user. */
  hiddenDecisionIds: string[];
  /** Cosmetic brief text override + base compiled brief snapshot. */
  briefDraft: { base: string; text: string } | null;
  /** Optional user-added custom sections appended to the editable brief. */
  customBriefSections: CustomBriefSection[];
}

export interface WorkspaceMetaStore {
  schemaVersion: 1;
  clients: ClientRecord[];
  projects: ProjectFolderMeta[];
}

export type AppScreen = 'landing' | 'dashboard' | 'project';

export type WorkspaceSection =
  | 'input'
  | 'analysis'
  | 'questions'
  | 'checklist'
  | 'brief'
  | 'readiness'
  | 'history';
