'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, CopyIcon, XIcon } from './icons';
import {
  FOLDER_COLORS,
  FOLDER_COLOR_ORDER,
  type FolderColor,
} from './types';

export function ModalDialog({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Focus the first editable input once on open without stealing focus on re-renders.
    if (panel && !panel.contains(document.activeElement)) {
      const firstInput = panel.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)'
      );
      (firstInput ?? panel).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1B1F]/35 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="br-dialog-title"
        tabIndex={-1}
        style={{ backgroundColor: '#FFFFFF' }}
        className="br-card w-full max-w-md bg-white p-6 shadow-xl focus:outline-none"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2
              id="br-dialog-title"
              className="break-words [overflow-wrap:anywhere] text-lg font-bold text-[#1A1B1F]"
            >
              {title}
            </h2>
            {description && (
              <p className="mt-1 break-words [overflow-wrap:anywhere] text-sm text-[#43474F]">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="br-icon-btn -mr-1 -mt-1"
          >
            <XIcon size={17} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function DropdownMenu({
  label,
  trigger,
  children,
  align = 'right',
  triggerClassName = '',
  onOpenChange,
}: {
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  triggerClassName?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  const didMountRef = useRef(false);

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    onOpenChangeRef.current?.(open);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`br-icon-btn ${triggerClassName}`.trim()}
      >
        {trigger}
      </button>
      {open && (
        <div
          role="menu"
          onClick={(e) => e.stopPropagation()}
          style={{ backgroundColor: '#FFFFFF' }}
          className={`br-card absolute top-full z-[60] mt-1 min-w-[176px] bg-white p-1.5 shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  onClick,
  danger = false,
  disabled = false,
  children,
}: {
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors disabled:opacity-45 ${
        danger
          ? 'text-[#BA1A1A] hover:bg-[#FCE4DC]/60'
          : 'text-[#1A1B1F] hover:bg-[#ECECE8]'
      }`}
    >
      {children}
    </button>
  );
}

export function ColorPicker({
  value,
  onChange,
}: {
  value: FolderColor;
  onChange: (color: FolderColor) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Folder colour">
      {FOLDER_COLOR_ORDER.map((key) => {
        const swatch = FOLDER_COLORS[key];
        const selected = value === key;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={swatch.label}
            title={swatch.label}
            onClick={() => onChange(key)}
            style={{ backgroundColor: swatch.hex }}
            className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:scale-105 ${
              selected ? 'border-[#1A1B1F] ring-2 ring-[#DCE7D9]' : 'border-white shadow-sm'
            }`}
          >
            {selected && <CheckIcon size={14} style={{ color: swatch.text }} />}
          </button>
        );
      })}
    </div>
  );
}

export function CopyActionButton({
  text,
  label,
  variant = 'pill',
  ariaLabel,
  onCopied,
}: {
  text: string;
  label?: string;
  variant?: 'pill' | 'icon' | 'outline';
  ariaLabel?: string;
  onCopied?: () => void;
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
      onCopied?.();
    } catch {
      setStatus('error');
    }
    window.setTimeout(() => setStatus('idle'), 1700);
  }

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={handleCopy}
        aria-label={ariaLabel ?? label ?? 'Copy'}
        title={status === 'copied' ? 'Copied' : label ?? 'Copy'}
        className="br-icon-btn"
      >
        {status === 'copied' ? (
          <CheckIcon size={16} className="text-[#128770]" />
        ) : (
          <CopyIcon size={16} />
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={
        variant === 'pill' ? 'br-btn-navy br-btn-pill-navy' : 'br-btn-outline'
      }
    >
      {status === 'copied' ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
      <span aria-live="polite">
        {status === 'copied'
          ? 'Copied'
          : status === 'error'
            ? 'Copy manually'
            : label ?? 'Copy'}
      </span>
    </button>
  );
}
