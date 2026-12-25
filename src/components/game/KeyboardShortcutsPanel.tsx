'use client';

import { useGameStore } from '@/store/gameStore';
import { BaseModal } from './BaseModal';

interface ShortcutCategory {
  name: string;
  shortcuts: { key: string; description: string }[];
}

const SHORTCUTS: ShortcutCategory[] = [
  {
    name: 'Camera',
    shortcuts: [
      { key: 'Arrow keys', description: 'Move the camera' },
      { key: 'Screen edge', description: 'Move the camera that way' },
      { key: 'Mouse wheel', description: 'Zoom' },
      { key: 'Middle drag', description: 'Turn and tilt' },
      { key: 'Space', description: 'Jump to where you were last attacked' },
    ],
  },
  {
    name: 'Selection',
    shortcuts: [
      { key: 'Click', description: 'Select a unit or building' },
      { key: 'Drag', description: 'Select units in a box' },
      { key: 'Shift + click', description: 'Add to the selection, or remove from it' },
      { key: 'Double click', description: 'Select everything of that type on screen' },
      { key: 'Ctrl + 0-9', description: 'Make a control group' },
      { key: 'Shift + 0-9', description: 'Add to a control group' },
      { key: '0-9', description: 'Select a control group, twice to go there' },
      { key: 'Tab', description: 'Give orders to the next kind of unit in a mixed group' },
      { key: 'F1', description: 'Select the next idle worker' },
      { key: 'Esc', description: 'Cancel, or clear the selection' },
    ],
  },
  {
    name: 'Orders',
    shortcuts: [
      {
        key: 'Right click',
        description: 'Move, attack, gather, repair, board or set a rally point',
      },
      { key: 'A', description: 'Attack everything on the way to a point' },
      { key: 'M', description: 'Move without stopping to fight' },
      { key: 'P', description: 'Patrol' },
      { key: 'S', description: 'Stop' },
      { key: 'H', description: 'Hold position' },
      { key: 'Shift + order', description: 'Do it after the current orders' },
    ],
  },
  {
    name: 'Commands',
    shortcuts: [
      { key: 'Letter', description: 'Every button on the command card shows its key' },
      { key: 'B', description: 'Worker: basic buildings' },
      { key: 'V', description: 'Worker: advanced buildings' },
      { key: 'Shift + place', description: 'Keep placing the same building' },
    ],
  },
  {
    name: 'First person',
    shortcuts: [
      { key: 'Enter', description: 'Take control of the selected unit, and leave it again' },
      { key: 'W A S D, mouse', description: 'Move, look and fire' },
      { key: 'Right button', description: 'Zoom' },
      { key: 'Space, Shift', description: 'Jump. Aircraft: up and down' },
      { key: '1-9', description: 'Abilities, at whatever is in the crosshairs' },
      { key: 'E', description: 'Gather, repair, build or get in' },
      { key: 'F / G', description: 'Units nearby attack there, or follow you' },
      { key: 'V / Tab', description: 'View from behind, next unit' },
    ],
  },
  {
    name: 'Views',
    shortcuts: [
      { key: 'Alt + A', description: 'Hold to see attack ranges' },
      { key: 'Alt + V', description: 'Hold to see vision ranges' },
      { key: 'O', description: 'Next map overlay' },
      { key: 'T', description: 'Tech tree, unless a command uses it' },
      { key: '`', description: 'Console (single player)' },
      { key: '?', description: 'This list' },
    ],
  },
];

export function KeyboardShortcutsPanel() {
  const { showKeyboardShortcuts, setShowKeyboardShortcuts } = useGameStore();

  const handleClose = () => setShowKeyboardShortcuts(false);

  return (
    <BaseModal
      title="Keyboard Shortcuts"
      isOpen={showKeyboardShortcuts}
      onClose={handleClose}
      width="auto"
      maxWidth="64rem"
      maxHeight="90vh"
      backdropOpacity={0.8}
      closeKeys={['?']}
      closeHint="Press ? or Esc to close"
      className="bg-void-950 border-void-700"
      testId="keyboard-shortcuts-panel"
    >
      <div className="p-6 overflow-y-auto max-h-[calc(90vh-80px)]">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {SHORTCUTS.map((category) => (
            <div key={category.name}>
              <h3 className="font-display text-lg text-void-300 mb-3 border-b border-void-800 pb-2">
                {category.name}
              </h3>
              <div className="space-y-2">
                {category.shortcuts.map((shortcut, index) => (
                  <div key={index} className="flex items-start gap-3">
                    <kbd className="bg-void-800 text-void-200 px-2 py-1 rounded-sm text-xs font-mono min-w-[80px] text-center shrink-0">
                      {shortcut.key}
                    </kbd>
                    <span className="text-void-200 text-sm">{shortcut.description}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </BaseModal>
  );
}
