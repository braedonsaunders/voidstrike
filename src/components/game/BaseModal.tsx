'use client';

import { X } from 'lucide-react';
import React, { memo, useEffect, useCallback, useRef, ReactNode } from 'react';
import { playInterfaceSound } from '@/audio/interfaceSounds';

export interface BaseModalProps {
  /** Modal title displayed in header */
  title: string;
  /** Content to render inside modal */
  children: ReactNode;
  /** Whether modal is visible */
  isOpen: boolean;
  /** Close callback */
  onClose: () => void;
  /** Modal width (default: 900px) */
  width?: string;
  /** Maximum width (default: 95vw) */
  maxWidth?: string;
  /** Modal height (default: auto) */
  height?: string;
  /** Maximum height (default: 90vh) */
  maxHeight?: string;
  /** Backdrop opacity (default: 0.7) */
  backdropOpacity?: number;
  /** Additional close keys (Escape is always included) */
  closeKeys?: string[];
  /** What the close button says when pointed at */
  closeHint?: string;
  /** Custom class name for modal content */
  className?: string;
  /** Test ID for testing */
  testId?: string;
}

/**
 * BaseModal - Shared fullscreen modal component for large dialogs
 *
 * Used by: TechTreePanel, KeyboardShortcutsPanel
 *
 * Provides:
 * - Fullscreen backdrop overlay
 * - Centered modal content
 * - Header with title, close hint, and close button
 * - ESC key and backdrop click to close
 * - Pointer event isolation
 */
export const BaseModal = memo(function BaseModal({
  title,
  children,
  isOpen,
  onClose,
  width = '900px',
  maxWidth = '95vw',
  height,
  maxHeight = '90vh',
  backdropOpacity = 0.7,
  closeKeys = [],
  closeHint,
  className = '',
  testId,
}: BaseModalProps) {
  const latest = useRef({ onClose, closeKeys });
  useEffect(() => {
    latest.current = { onClose, closeKeys };
  });

  // Listens before the game does, so that keys pressed here never reach it
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      event.stopImmediatePropagation();
      if (event.key === 'Escape' || latest.current.closeKeys.includes(event.key)) {
        latest.current.onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => document.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    playInterfaceSound('open');
    return () => playInterfaceSound('close');
  }, [isOpen]);

  // Handle backdrop click
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) {
        onClose();
      }
    },
    [onClose]
  );

  if (!isOpen) return null;

  const defaultCloseHint =
    closeKeys.length > 0
      ? `Press ESC${closeKeys.map((k) => ` or ${k}`).join('')} to close`
      : 'Press ESC or click outside to close';

  return (
    <div
      data-testid={testId}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center pointer-events-auto"
      style={{ backgroundColor: `rgba(0, 0, 0, ${backdropOpacity})` }}
      onClick={handleBackdropClick}
    >
      <div
        className={`game-window flex flex-col ${className}`}
        style={{ width, maxWidth, height, maxHeight }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative mb-4 flex shrink-0 items-center justify-center">
          <h2 className="console-readout font-display text-lg font-semibold uppercase tracking-[0.18em]">
            {title}
          </h2>
          <button
            onClick={onClose}
            className="absolute right-0 rounded-sm p-1 text-white/50 transition-colors hover:text-white"
            aria-label="Close"
            title={closeHint ?? defaultCloseHint}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        {children}
      </div>
    </div>
  );
});

export default BaseModal;
