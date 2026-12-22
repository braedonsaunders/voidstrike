'use client';

import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** A button with a menu that closes on a choice, an outside click or Escape. */
export function Dropdown({
  label,
  title,
  isHighlighted = false,
  align = 'left',
  children,
}: {
  label: ReactNode;
  title?: string;
  isHighlighted?: boolean;
  align?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = (): void => setIsOpen(false);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointer = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('pointerdown', handlePointer, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        title={title}
        aria-expanded={isOpen}
        className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs transition-colors ${
          isHighlighted
            ? 'border-accent bg-accent/25 text-white'
            : 'border-transparent text-void-300 hover:bg-white/5'
        }`}
      >
        {label}
        <ChevronDown className="h-3 w-3 opacity-60" />
      </button>
      {isOpen && (
        <div
          className={`absolute top-full z-50 mt-1 min-w-44 rounded-lg border border-void-800 bg-editor py-1 shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  icon,
  label,
  shortcut,
  isActive = false,
  isDisabled = false,
  onClick,
}: {
  icon?: ReactNode;
  label: ReactNode;
  shortcut?: string;
  isActive?: boolean;
  isDisabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={isDisabled}
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-white/10 disabled:pointer-events-none disabled:opacity-40 ${
        isActive ? 'text-white' : 'text-void-300'
      }`}
    >
      {icon !== undefined && <span className="w-4 *:h-4 *:w-4">{icon}</span>}
      <span className="flex-1 truncate">{label}</span>
      {shortcut && <kbd className="font-mono text-[10px] opacity-60">{shortcut}</kbd>}
      {isActive && <Check className="h-3.5 w-3.5" />}
    </button>
  );
}
