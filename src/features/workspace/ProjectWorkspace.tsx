'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  HomeIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  XIcon,
} from './icons';
import { ClientQuestionsSection } from './ClientQuestionsSection';
import { DeliverablesChecklistSection } from './DeliverablesChecklistSection';
import { EditableBriefSection } from './EditableBriefSection';
import { NavGeometricStrip } from './GeometricArt';
import { LiquidGlassNav } from './LiquidGlassNav';
import { downloadProjectJson, formatProjectJson } from './persistence';
import { CopyActionButton, DropdownMenu, MenuItem } from './primitives';
import { confirmedItems, missingDecisions, unclearItems } from './selectors';
import {
  ReadinessSection,
  RequirementHistorySection,
} from './ReadinessHistorySection';
import { RequestInputSection } from './RequestInputSection';
import { RequirementAnalysisSection } from './RequirementAnalysisSection';
import { FOLDER_COLORS, type WorkspaceSection } from './types';
import { WarningBanner } from './WarningBanner';
import {
  useWorkspaceContext,
  type ProjectVersionConflict,
} from './WorkspaceContext';

const WORKSPACE_TABS: {
  id: WorkspaceSection;
  label: string;
  requiresProject: boolean;
}[] = [
  { id: 'input', label: 'Request', requiresProject: false },
  { id: 'analysis', label: 'Analysis', requiresProject: true },
  { id: 'questions', label: 'Questions', requiresProject: true },
  { id: 'checklist', label: 'Checklist', requiresProject: true },
  { id: 'brief', label: 'Brief', requiresProject: true },
  { id: 'readiness', label: 'Readiness', requiresProject: true },
  { id: 'history', label: 'History', requiresProject: true },
];

function VersionConflictBanner({
  conflict,
  projectName,
  onLoadLatest,
  onDismiss,
}: {
  conflict: ProjectVersionConflict;
  projectName: string;
  onLoadLatest: () => void;
  onDismiss: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);

  const unsavedJson = useMemo(() => {
    const formatted = formatProjectJson(conflict.unsavedProject);
    return formatted.ok ? formatted.json : null;
  }, [conflict.unsavedProject]);

  if (conflict.dismissedBanner) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BA1A1A]/35 bg-[#FCE4DC]/85 px-4 py-2.5 text-[13px] text-[#1A1B1F]"
      >
        <div className="flex items-center gap-2">
          <AlertTriangleIcon size={15} className="shrink-0 text-[#BA1A1A]" />
          <span className="font-semibold">
            A newer project version exists — local edits in this tab are not
            saved.
          </span>
        </div>
        <button
          type="button"
          onClick={onLoadLatest}
          className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full bg-[#1A1B1F] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#33353C]"
        >
          <RotateCcwIcon size={13} />
          Load latest version
        </button>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="rounded-2xl border border-[#BA1A1A]/35 bg-[#FCE4DC] px-5 py-4 text-[#1A1B1F]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangleIcon
            size={18}
            className="mt-0.5 shrink-0 text-[#BA1A1A]"
          />
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[#1A1B1F]">
              A newer project version exists.
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-[#43474F]">
              This project was updated elsewhere. Your latest changes have not
              been saved. Load the latest version before continuing.
            </p>
          </div>
        </div>

        <button
          type="button"
          aria-label="Minimize notice (changes remain unsaved)"
          title="Minimize notice without resolving conflict"
          onClick={onDismiss}
          className="br-icon-btn -mr-1 -mt-1 shrink-0"
        >
          <XIcon size={15} />
        </button>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onLoadLatest}
          className="br-btn-charcoal"
        >
          <RotateCcwIcon size={14} />
          Load latest version
        </button>

        {unsavedJson && (
          <CopyActionButton
            text={unsavedJson}
            label="Copy unsaved backup"
            variant="outline"
          />
        )}

        <button
          type="button"
          onClick={() =>
            downloadProjectJson(
              conflict.unsavedProject,
              `${projectName}-unsaved-backup`
            )
          }
          className="br-btn-outline"
        >
          <DownloadIcon size={14} />
          Download unsaved backup
        </button>

        <button
          type="button"
          aria-expanded={showDetails}
          onClick={() => setShowDetails((v) => !v)}
          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#43474F] hover:bg-white/60 hover:text-[#1A1B1F]"
        >
          {showDetails ? (
            <ChevronDownIcon size={13} />
          ) : (
            <ChevronRightIcon size={13} />
          )}
          Details
        </button>
      </div>

      {showDetails && (
        <div className="mt-3 rounded-xl border border-[#BA1A1A]/20 bg-white/80 px-3.5 py-2.5 text-xs text-[#43474F]">
          <p className="font-semibold text-[#1A1B1F]">
            Another tab or window saved a newer copy
            {conflict.latestSavedVersion !== null && (
              <>
                {' '}
                (v{conflict.latestSavedVersion}). Your copy (v
                {conflict.unsavedProject.version}) wasn&apos;t saved.
              </>
            )}
          </p>
          <p className="mt-1">{conflict.message}</p>
          <p className="mt-1 text-[#43474F]">
            Technical details: <span className="br-mono">{conflict.code}</span>
          </p>
        </div>
      )}
    </div>
  );
}

export function ProjectWorkspace() {
  const {
    setScreen,
    section,
    setSection,
    activeProjectId,
    activeMeta,
    activeProject,
    activeClient,
    error,
    clearError,
    warnings,
    dismissWarnings,
    storageSaved,
    activeVersionConflict,
    reloadLatestProjectVersion,
    dismissVersionConflictBanner,
    exportActiveProject,
  } = useWorkspaceContext();

  if (!activeMeta) {
    return null;
  }

  const folderDotColor = FOLDER_COLORS[activeMeta.color]?.hex ?? '#FA8F65';

  const analysisCount = activeProject
    ? confirmedItems(activeProject).length +
      unclearItems(activeProject).length +
      missingDecisions(activeProject).length
    : undefined;

  const openQuestionsCount = activeProject
    ? activeProject.decisions.filter(
        (d) =>
          d.status === 'open' && !activeMeta.hiddenDecisionIds.includes(d.id)
      ).length + activeMeta.customQuestions.length
    : undefined;

  return (
    <div className="br-fade-in flex min-h-dvh flex-col bg-[#F0F0EE] text-[#1A1B1F]">
      {/* Workspace Header: 56px non-sticky single row on phones (<768px) with only tabs pinned; full sticky header on >=768px */}
      <header className="contents md:sticky md:top-0 md:z-30 md:block">
        <div className="br-workspace-header relative z-40 md:z-auto">
          {/* Compact 56px single-row phone header (<768px) */}
          <div className="flex h-14 items-center gap-2 px-3 md:hidden">
            <button
              type="button"
              aria-label="Back to Client Workspace"
              onClick={() => setScreen('dashboard')}
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/80 text-[#1A1B1F] transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1A1B1F]"
            >
              <ArrowLeftIcon size={17} />
            </button>

            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-[#1A1B1F]/15"
                style={{ backgroundColor: folderDotColor }}
                aria-hidden="true"
              />
              <span className="truncate text-[15px] font-bold text-[#1A1B1F]">
                {activeMeta.name}
              </span>
            </div>

            <DropdownMenu
              label="Project menu"
              trigger={<MoreHorizontalIcon size={18} />}
            >
              {(close) => (
                <>
                  <MenuItem
                    onClick={() => {
                      close();
                      setScreen('landing');
                    }}
                  >
                    <HomeIcon size={14} />
                    Home
                  </MenuItem>
                  {activeProject && (
                    <MenuItem
                      onClick={() => {
                        close();
                        exportActiveProject();
                      }}
                    >
                      <DownloadIcon size={14} />
                      Export backup
                    </MenuItem>
                  )}
                </>
              )}
            </DropdownMenu>
          </div>

          {/* Full desktop/tablet header (>=768px) */}
          <div className="mx-auto hidden max-w-[86rem] items-center justify-between gap-2 px-4 py-2.5 md:flex lg:gap-3 lg:px-6 lg:py-3">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 lg:gap-2.5">
              <button
                type="button"
                onClick={() => setScreen('landing')}
                className="br-heading min-h-[44px] shrink-0 cursor-pointer text-[18px] font-bold tracking-tight text-[#1A1B1F] lg:text-[20px]"
              >
                BriefReady
              </button>

              <span
                className="hidden h-5 w-px shrink-0 bg-[#A8C3A8]/70 lg:inline-block"
                aria-hidden="true"
              />

              <button
                type="button"
                onClick={() => setScreen('landing')}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold text-[#1A1B1F] transition-colors hover:bg-white/55 lg:px-3"
              >
                <HomeIcon size={15} />
                <span>Home</span>
              </button>

              <button
                type="button"
                onClick={() => setScreen('dashboard')}
                className="br-btn-soft shrink-0 whitespace-nowrap"
              >
                <ArrowLeftIcon size={14} />
                <span>Client Workspace</span>
              </button>

              <div className="min-w-0 flex-1 pl-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full ring-1 ring-[#1A1B1F]/15"
                    style={{ backgroundColor: folderDotColor }}
                    aria-hidden="true"
                  />
                  <span
                    className="truncate text-sm font-bold text-[#1A1B1F]"
                    title={activeMeta.name}
                  >
                    {activeMeta.name}
                  </span>
                </div>
                <p
                  className="truncate text-xs text-[#43474F]"
                  title={`Home / Client Dashboard / ${activeClient?.name ?? 'Client'} / ${activeMeta.name}`}
                >
                  Home / Client Dashboard / {activeClient?.name ?? 'Client'} /{' '}
                  {activeMeta.name}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {activeProject && (
                <button
                  type="button"
                  onClick={exportActiveProject}
                  className="br-btn-charcoal whitespace-nowrap"
                >
                  <DownloadIcon size={14} />
                  Export backup
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Extended Full-Width Liquid Glass Navigation Plate + Integrated Geometric Artwork */}
        <div className="br-nav-row sticky top-0 z-30 md:static">
          <div className="mx-auto max-w-[86rem] px-3 py-1.5 md:px-6 md:py-2">
            <div className="br-nav-plate">
              <LiquidGlassNav
                embedded
                items={WORKSPACE_TABS.map((tab) => ({
                  id: tab.id,
                  label: tab.label,
                  count:
                    tab.id === 'analysis'
                      ? analysisCount
                      : tab.id === 'questions'
                        ? openQuestionsCount
                        : undefined,
                  disabled: tab.requiresProject && !activeProject,
                }))}
                activeId={section}
                onSelect={(next) => {
                  setSection(next);
                  if (typeof window !== 'undefined' && window.scrollY > 60) {
                    window.scrollTo({ top: 0, behavior: 'auto' });
                  }
                }}
                ariaLabel="Project workspace sections"
              />
              <span className="br-nav-divider" aria-hidden="true" />
              <NavGeometricStrip integrated />
            </div>
          </div>
        </div>
      </header>

      {/* Project-Scoped Version Conflict, Errors, Warnings & Storage Notice */}
      {(activeVersionConflict ||
        (error && section !== 'input' && section !== 'questions') ||
        !storageSaved ||
        warnings.length > 0) && (
        <div className="mx-auto w-full max-w-[86rem] space-y-2.5 px-6 pt-4">
          {activeVersionConflict && (
            <VersionConflictBanner
              conflict={activeVersionConflict}
              projectName={activeMeta.name}
              onLoadLatest={() => {
                void reloadLatestProjectVersion();
              }}
              onDismiss={dismissVersionConflictBanner}
            />
          )}
          {error && section !== 'input' && section !== 'questions' && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-[#BA1A1A]/30 bg-[#FCE4DC] px-4 py-3 text-sm font-medium text-[#BA1A1A]"
            >
              <span>{error.message}</span>
              <button
                type="button"
                onClick={clearError}
                className="cursor-pointer text-xs font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}
          {!storageSaved && !activeVersionConflict && (
            <p
              role="status"
              className="rounded-xl border border-[#E5A114]/45 bg-[#FFF0D9] px-4 py-2.5 text-xs font-medium text-[#1A1B1F]"
            >
              Couldn&apos;t save to this browser. Click Export backup to keep a
              copy of your latest changes.
            </p>
          )}
          {warnings.length > 0 && (
            <WarningBanner
              warnings={warnings}
              onDismiss={dismissWarnings}
              onOpenQuestions={
                activeProject ? () => setSection('questions') : undefined
              }
            />
          )}
        </div>
      )}

      {/* Active Section Content — keyed by project ID so switching projects clears stale section-local notices without ever unmounting while typing */}
      <main
        key={activeProjectId ?? 'no-project'}
        className="mx-auto w-full min-w-0 max-w-[86rem] flex-1 px-4 py-6 sm:px-6 sm:py-7"
      >
        {section === 'input' && <RequestInputSection />}
        {section === 'analysis' && activeProject && <RequirementAnalysisSection />}
        {section === 'questions' && activeProject && <ClientQuestionsSection />}
        {section === 'checklist' && activeProject && (
          <DeliverablesChecklistSection />
        )}
        {section === 'brief' && activeProject && <EditableBriefSection />}
        {section === 'readiness' && activeProject && <ReadinessSection />}
        {section === 'history' && activeProject && <RequirementHistorySection />}
      </main>

      <footer className="mt-8 border-t border-[#D4D5CF] bg-[#F0F0EE]">
        <div className="mx-auto flex max-w-[86rem] flex-wrap items-center justify-between gap-2 px-6 py-4 text-xs text-[#43474F]">
          <span className="font-semibold text-[#1A1B1F]">
            BriefReady — Clarity Before Creation
          </span>
          <span>
            Saved only in this browser (not private on a shared device). Always
            confirm final scope directly with your client.
          </span>
        </div>
      </footer>
    </div>
  );
}
