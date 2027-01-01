'use client';

import { useMemo, useState } from 'react';
import {
  ClientAvatar,
  DashboardHeroShapes,
  NewProjectFolderCard,
  SidebarShapeCluster,
} from '@/components/ui';
import {
  ArrowUpRightIcon,
  FolderIcon,
  HomeIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from './icons';
import { ColorPicker, DropdownMenu, MenuItem, ModalDialog } from './primitives';
import {
  dashboardReadinessStatus,
  stableClientAvatarIndex,
} from './selectors';
import { WarningBanner } from './WarningBanner';
import {
  FOLDER_COLORS,
  FOLDER_COLOR_ORDER,
  type ClientRecord,
  type FolderColor,
  type ProjectFolderMeta,
} from './types';
import { useWorkspaceContext } from './WorkspaceContext';

export function DashboardView() {
  const {
    setScreen,
    clients,
    selectedClientId,
    selectClient,
    createClient,
    renameClient,
    deleteClient,
    projectsMeta,
    projectsById,
    createProject,
    renameProject,
    recolorProject,
    deleteProject,
    openProject,
    importProjectFile,
    error,
    clearError,
    dashboardWarnings,
    dismissDashboardWarnings,
  } = useWorkspaceContext();

  const [clientSearch, setClientSearch] = useState('');
  const [newClientOpen, setNewClientOpen] = useState(false);
  const [newClientName, setNewClientName] = useState('');

  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [editClientName, setEditClientName] = useState('');

  const [deletingClient, setDeletingClient] = useState<ClientRecord | null>(null);

  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectColor, setNewProjectColor] = useState<FolderColor>('cobalt');

  const [editingProject, setEditingProject] = useState<ProjectFolderMeta | null>(
    null
  );
  const [editProjectName, setEditProjectName] = useState('');
  const [editProjectColor, setEditProjectColor] = useState<FolderColor>('cobalt');

  const [deletingProject, setDeletingProject] =
    useState<ProjectFolderMeta | null>(null);
  const [openClientMenuId, setOpenClientMenuId] = useState<string | null>(null);
  const [openProjectMenuId, setOpenProjectMenuId] = useState<string | null>(
    null
  );

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) => c.name.toLowerCase().includes(q));
  }, [clients, clientSearch]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? clients[0] ?? null,
    [clients, selectedClientId]
  );

  const visibleProjects = useMemo(() => {
    if (!selectedClient) return [];
    return projectsMeta.filter((p) => p.clientId === selectedClient.id);
  }, [projectsMeta, selectedClient]);

  const countForClient = (clientId: string) =>
    projectsMeta.filter((p) => p.clientId === clientId).length;

  function openNewProjectModal() {
    const nextColor =
      FOLDER_COLOR_ORDER[visibleProjects.length % FOLDER_COLOR_ORDER.length]!;
    setNewProjectName('');
    setNewProjectColor(nextColor);
    setNewProjectOpen(true);
  }

  return (
    <div className="br-dashboard br-fade-in flex min-h-dvh flex-col bg-[var(--dash-canvas-bg)] text-[#1A1B1F]">
      {/* Top Header matching approved visual reference */}
      <header className="br-dash-header sticky top-0 z-30">
        <div className="mx-auto flex max-w-[92rem] flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setScreen('landing')}
              className="br-heading min-h-[44px] cursor-pointer text-[22px] font-bold tracking-tight text-[#1A1B1F] hover:opacity-75"
            >
              BriefReady
            </button>
            <button
              type="button"
              onClick={() => setScreen('landing')}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium text-[#2E332E] transition-colors hover:bg-black/5 hover:text-[#1A1B1F]"
            >
              <HomeIcon size={15} />
              <span>Home</span>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <label
              title="Import backup"
              className="br-dash-outline-pill file-picker cursor-pointer focus-within:ring-2 focus-within:ring-[#1A1B1F] focus-within:ring-offset-2"
            >
              <UploadIcon size={15} />
              <span className="sr-only sm:not-sr-only">Import backup</span>
              <input
                type="file"
                accept="application/json"
                aria-label="Import backup"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importProjectFile(file);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setNewClientName('');
                setNewClientOpen(true);
              }}
              className="br-dash-cta-pill"
            >
              <PlusIcon size={15} />
              New client
            </button>
          </div>
        </div>
      </header>

      {/* Banners — strictly app-wide notices (project warnings never leak here) */}
      {(error || dashboardWarnings.length > 0) && (
        <div className="mx-auto w-full max-w-[92rem] space-y-2 px-6 pt-4">
          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-[#BA1A1A]/30 bg-[#FCE4DC] px-4 py-3 text-sm font-medium text-[#BA1A1A]"
            >
              <span>{error.message}</span>
              <button
                type="button"
                onClick={clearError}
                className="text-xs font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          )}
          {dashboardWarnings.length > 0 && (
            <WarningBanner
              warnings={dashboardWarnings}
              onDismiss={dismissDashboardWarnings}
            />
          )}
        </div>
      )}

      {/* Main Two-Column Dashboard matching approved visual reference */}
      <div className="mx-auto grid w-full max-w-[92rem] flex-1 grid-cols-1 md:grid-cols-[292px_minmax(0,1fr)]">
        {/* Left Sidebar — Clients */}
        <aside
          aria-label="Clients"
          className="br-dash-sidebar flex min-w-0 flex-col border-b md:border-b-0 md:border-r"
        >
          <div className="p-4 pb-4">
            <p className="text-[13px] font-semibold text-[#1A1B1F]">
              Clients
            </p>

            {/* Search Clients */}
            <div className="relative mt-3">
              <SearchIcon
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#525652]"
              />
              <input
                type="search"
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="Search clients…"
                aria-label="Search clients"
                className="br-input br-input-search rounded-xl border-[#D9DBD5] bg-white py-2 pr-3 text-sm"
              />
            </div>

            <ul className="mt-4 space-y-2.5">
              {filteredClients.map((client) => {
                const isSelected = selectedClient?.id === client.id;
                const count = countForClient(client.id);
                return (
                  <li
                    key={client.id}
                    className={
                      openClientMenuId === client.id ? 'relative z-30' : ''
                    }
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      data-selected={isSelected}
                      onClick={() => selectClient(client.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectClient(client.id);
                        }
                      }}
                      className="br-dash-client-row group flex cursor-pointer items-center justify-between gap-2 rounded-2xl px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ClientAvatar
                          name={client.name}
                          index={stableClientAvatarIndex(client.id)}
                          selected={isSelected}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[15px] font-semibold text-[#1A1B1F]">
                            {client.name}
                          </p>
                          <p
                            className={`text-[13px] ${
                              isSelected
                                ? 'text-[var(--dash-selected-muted)]'
                                : 'text-[#525652]'
                            }`}
                          >
                            {count} {count === 1 ? 'project' : 'projects'}
                          </p>
                        </div>
                      </div>
                      <DropdownMenu
                        label={`Manage ${client.name}`}
                        trigger={<MoreHorizontalIcon size={15} />}
                        onOpenChange={(isOpen) =>
                          setOpenClientMenuId(isOpen ? client.id : null)
                        }
                      >
                        {(close) => (
                          <>
                            <MenuItem
                              onClick={() => {
                                close();
                                setEditingClient(client);
                                setEditClientName(client.name);
                              }}
                            >
                              <PencilIcon size={14} /> Rename client
                            </MenuItem>
                            <MenuItem
                              danger
                              onClick={() => {
                                close();
                                setDeletingClient(client);
                              }}
                            >
                              <TrashIcon size={14} /> Delete client
                            </MenuItem>
                          </>
                        )}
                      </DropdownMenu>
                    </div>
                  </li>
                );
              })}
            </ul>

            {filteredClients.length === 0 && (
              <p className="mt-4 rounded-xl border border-dashed border-[#C7CCC3] p-4 text-center text-sm text-[#4A5349]">
                {clients.length ? 'No matching clients.' : 'No clients yet.'}
              </p>
            )}
          </div>

          <div className="mt-auto hidden pt-6 md:block">
            <SidebarShapeCluster />
          </div>
        </aside>

        {/* Main Project Folders Grid */}
        <main className="min-w-0 bg-[var(--dash-canvas-bg)] p-6 sm:px-10 sm:py-9">
          {!selectedClient ? (
            <div className="br-card mx-auto mt-10 max-w-md p-8 text-center">
              <h1 className="text-xl font-bold text-[#1A1B1F]">
                Create your first client
              </h1>
              <p className="mt-2 text-sm text-[#43474F]">
                Organise client requests, quote-checked requirements, and
                editable briefs into dedicated project folders.
              </p>
              <button
                type="button"
                onClick={() => {
                  setNewClientName('');
                  setNewClientOpen(true);
                }}
                className="br-dash-cta-pill mt-5"
              >
                <PlusIcon size={15} />
                New client
              </button>
            </div>
          ) : (
            <div className="mx-auto min-w-0 max-w-5xl">
              <div className="flex items-start justify-between gap-6">
                <div className="min-w-0 flex-1 pt-1">
                  <h1 className="break-words [overflow-wrap:anywhere] text-[34px] font-bold leading-[1.06] tracking-[-0.03em] text-[#1A1B1F] sm:text-[44px]">
                    {selectedClient.name}
                  </h1>
                  <p className="mt-2 text-[15px] font-medium text-[#4A5349]">
                    Projects
                  </p>
                </div>

                <div className="hidden w-[168px] shrink-0 sm:block lg:w-[208px]">
                  <DashboardHeroShapes />
                </div>
              </div>

              {visibleProjects.length === 0 ? (
                <div className="mt-6 rounded-2xl border border-dashed border-[#C7CCC3] bg-[#F1F2EF] p-10 text-center">
                  <p className="break-words [overflow-wrap:anywhere] font-semibold text-[#1A1B1F]">
                    No projects for {selectedClient.name} yet
                  </p>
                  <p className="mt-1 text-sm text-[#4A5349]">
                    Create a project folder to paste a client request and get a
                    brief backed by the client&apos;s words.
                  </p>
                  <button
                    type="button"
                    onClick={openNewProjectModal}
                    className="br-dash-cta-pill mt-5"
                  >
                    <PlusIcon size={15} />
                    Create first project
                  </button>
                </div>
              ) : (
                <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
                  {visibleProjects.map((folder) => {
                    const palette = FOLDER_COLORS[folder.color];
                    const projectState = projectsById[folder.id];
                    const readinessBadge = projectState
                      ? dashboardReadinessStatus(projectState)
                      : null;
                    return (
                      <div
                        key={folder.id}
                        role="button"
                        tabIndex={0}
                        data-menu-open={
                          openProjectMenuId === folder.id ? 'true' : undefined
                        }
                        onClick={() => openProject(folder.id)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openProject(folder.id);
                          }
                        }}
                        className="br-folder focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1A1B1F]"
                      >
                        {/* Raised Folder Tab */}
                        <div
                          className="br-folder-tab"
                          style={{ backgroundColor: palette.tabHex }}
                        />
                        {/* Folder Card Body */}
                        <div
                          className="br-folder-body"
                          style={{
                            backgroundColor: palette.hex,
                            color: palette.text,
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <FolderIcon size={20} />
                              {folder.isSample && (
                                <span
                                  className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    backgroundColor:
                                      palette.text === '#FFFFFF'
                                        ? 'rgba(255,255,255,0.22)'
                                        : 'rgba(26,27,31,0.12)',
                                  }}
                                >
                                  Sample
                                </span>
                              )}
                            </div>

                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="-mr-2 -mt-2 flex items-center"
                            >
                              <button
                                type="button"
                                aria-label={`Edit ${folder.name}`}
                                onClick={() => {
                                  setEditingProject(folder);
                                  setEditProjectName(folder.name);
                                  setEditProjectColor(folder.color);
                                }}
                                style={{ color: palette.text }}
                                className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg hover:bg-black/10"
                              >
                                <PencilIcon size={16} />
                              </button>
                              <DropdownMenu
                                label={`More actions for ${folder.name}`}
                                triggerClassName="br-folder-icon-btn"
                                onOpenChange={(isOpen) =>
                                  setOpenProjectMenuId(
                                    isOpen ? folder.id : null
                                  )
                                }
                                trigger={
                                  <MoreHorizontalIcon
                                    size={16}
                                    style={{ color: palette.text }}
                                  />
                                }
                              >
                                {(close) => (
                                  <>
                                    <MenuItem
                                      onClick={() => {
                                        close();
                                        openProject(folder.id);
                                      }}
                                    >
                                      <ArrowUpRightIcon size={14} /> Open project
                                    </MenuItem>
                                    <MenuItem
                                      onClick={() => {
                                        close();
                                        setEditingProject(folder);
                                        setEditProjectName(folder.name);
                                        setEditProjectColor(folder.color);
                                      }}
                                    >
                                      <PencilIcon size={14} /> Rename &amp; colour
                                    </MenuItem>
                                    <MenuItem
                                      danger
                                      onClick={() => {
                                        close();
                                        setDeletingProject(folder);
                                      }}
                                    >
                                      <TrashIcon size={14} /> Delete project
                                    </MenuItem>
                                  </>
                                )}
                              </DropdownMenu>
                            </div>
                          </div>

                          <div className="mt-7 min-w-0">
                            <h2
                              className="truncate text-[21px] font-bold tracking-[-0.015em]"
                              style={{ color: palette.text }}
                              title={folder.name}
                            >
                              {folder.name}
                            </h2>
                            <div
                              className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[13.5px] font-medium"
                              style={{ color: palette.muted }}
                            >
                              <span className="inline-flex items-center gap-1">
                                Open project
                                <ArrowUpRightIcon size={14} />
                              </span>
                              {readinessBadge ? (
                                <span
                                  data-readiness={readinessBadge.tone}
                                  style={{
                                    backgroundColor: readinessBadge.bg,
                                    color: readinessBadge.fg,
                                  }}
                                  className="inline-flex items-center rounded-full border border-[#1A1B1F]/12 px-2.5 py-0.5 text-[11px] font-semibold leading-tight"
                                >
                                  {readinessBadge.label}
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full border border-[#1A1B1F]/15 bg-white/80 px-2.5 py-0.5 text-[11px] font-semibold leading-tight text-[#1A1B1F]">
                                  New request
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <NewProjectFolderCard onClick={openNewProjectModal} />
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Create Client Dialog */}
      <ModalDialog
        open={newClientOpen}
        title="New client"
        description="Add a client to keep their projects and briefs together."
        onClose={() => setNewClientOpen(false)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newClientName.trim()) return;
            createClient(newClientName);
            setNewClientOpen(false);
          }}
        >
          <div>
            <label
              htmlFor="new-client-name"
              className="mb-1.5 block text-sm font-semibold text-[#1A1B1F]"
            >
              Client name
            </label>
            <input
              id="new-client-name"
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              placeholder="e.g. Olive & Co."
              className="br-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewClientOpen(false)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newClientName.trim()}
              className="br-btn-navy"
            >
              Create client
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Rename Client Dialog */}
      <ModalDialog
        open={Boolean(editingClient)}
        title="Rename client"
        onClose={() => setEditingClient(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingClient || !editClientName.trim()) return;
            renameClient(editingClient.id, editClientName);
            setEditingClient(null);
          }}
        >
          <div>
            <label
              htmlFor="rename-client-name"
              className="mb-1.5 block text-sm font-semibold text-[#1A1B1F]"
            >
              Client name
            </label>
            <input
              id="rename-client-name"
              value={editClientName}
              onChange={(e) => setEditClientName(e.target.value)}
              className="br-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingClient(null)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!editClientName.trim()}
              className="br-btn-navy"
            >
              Save name
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Delete Client Confirm Dialog */}
      <ModalDialog
        open={Boolean(deletingClient)}
        title="Delete client?"
        description={
          deletingClient
            ? `This will permanently remove "${deletingClient.name}" and its ${countForClient(deletingClient.id)} ${countForClient(deletingClient.id) === 1 ? 'project' : 'projects'} from this browser.`
            : undefined
        }
        onClose={() => setDeletingClient(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setDeletingClient(null)}
            className="br-btn-outline"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (deletingClient) deleteClient(deletingClient.id);
              setDeletingClient(null);
            }}
            className="inline-flex min-h-[2.5rem] cursor-pointer items-center rounded-[10px] bg-[#BA1A1A] px-4 text-sm font-semibold text-white hover:bg-[#991515]"
          >
            Delete client
          </button>
        </div>
      </ModalDialog>

      {/* Create Project Dialog */}
      <ModalDialog
        open={newProjectOpen}
        title="New project folder"
        description={
          selectedClient
            ? `Start a new project under ${selectedClient.name.replace(/\.+$/, '')}.`
            : undefined
        }
        onClose={() => setNewProjectOpen(false)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!selectedClient || !newProjectName.trim()) return;
            createProject(selectedClient.id, newProjectName, newProjectColor);
            setNewProjectOpen(false);
          }}
        >
          <div>
            <label
              htmlFor="new-project-name"
              className="mb-1.5 block text-sm font-semibold text-[#1A1B1F]"
            >
              Project name
            </label>
            <input
              id="new-project-name"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="e.g. Restaurant website"
              className="br-input"
            />
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-[#1A1B1F]">
              Folder colour
            </p>
            <ColorPicker value={newProjectColor} onChange={setNewProjectColor} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewProjectOpen(false)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newProjectName.trim()}
              className="br-btn-navy"
            >
              Create &amp; open
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Edit Project Dialog */}
      <ModalDialog
        open={Boolean(editingProject)}
        title="Edit project folder"
        onClose={() => setEditingProject(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingProject || !editProjectName.trim()) return;
            renameProject(editingProject.id, editProjectName);
            recolorProject(editingProject.id, editProjectColor);
            setEditingProject(null);
          }}
        >
          <div>
            <label
              htmlFor="edit-project-name"
              className="mb-1.5 block text-sm font-semibold text-[#1A1B1F]"
            >
              Project name
            </label>
            <input
              id="edit-project-name"
              value={editProjectName}
              onChange={(e) => setEditProjectName(e.target.value)}
              className="br-input"
            />
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-[#1A1B1F]">
              Folder colour
            </p>
            <ColorPicker
              value={editProjectColor}
              onChange={setEditProjectColor}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingProject(null)}
              className="br-btn-outline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!editProjectName.trim()}
              className="br-btn-navy"
            >
              Save changes
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Delete Project Confirm Dialog */}
      <ModalDialog
        open={Boolean(deletingProject)}
        title="Delete project?"
        description={
          deletingProject
            ? `Delete "${deletingProject.name}" and its saved brief data from this browser? Other projects will remain untouched.`
            : undefined
        }
        onClose={() => setDeletingProject(null)}
      >
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setDeletingProject(null)}
            className="br-btn-outline"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (deletingProject) deleteProject(deletingProject.id);
              setDeletingProject(null);
            }}
            className="inline-flex min-h-[2.5rem] cursor-pointer items-center rounded-[10px] bg-[#BA1A1A] px-4 text-sm font-semibold text-white hover:bg-[#991515]"
          >
            Delete project
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
