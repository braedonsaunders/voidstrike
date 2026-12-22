'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MenuItem } from './Dropdown';

export interface ContextAction {
  label: string;
  icon: ReactNode;
  shortcut?: string;
  isDisabled?: boolean;
  onClick: () => void;
}

export interface EditorContextMenuProps {
  x: number;
  y: number;
  /** Shown with a line between groups. Empty groups are left out. */
  groups: ContextAction[][];
  onClose: () => void;
}

const SCREEN_MARGIN = 8;

export function EditorContextMenu({ x, y, groups, onClose }: EditorContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  // Keep the menu on the screen
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    setPosition({
      left: Math.min(x, window.innerWidth - menu.offsetWidth - SCREEN_MARGIN),
      top: Math.min(y, window.innerHeight - menu.offsetHeight - SCREEN_MARGIN),
    });
  }, [x, y]);

  useEffect(() => {
    const handlePointer = (event: PointerEvent): void => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', handlePointer, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-50 min-w-52 divide-y divide-void-800 rounded-lg border border-void-800 bg-editor shadow-2xl"
      style={position}
    >
      {groups
        .filter((group) => group.length > 0)
        .map((group, index) => (
          <div key={index} className="py-1">
            {group.map(({ onClick, ...action }) => (
              <MenuItem
                key={action.label}
                {...action}
                onClick={() => {
                  onClick();
                  onClose();
                }}
              />
            ))}
          </div>
        ))}
    </div>
  );
}
