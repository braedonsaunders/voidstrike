'use client';

import { X } from 'lucide-react';
import { GameIcon } from '@/components/ui/GameIcon';
import { getObjectType, removeObjects } from '../../objects';
import type { PanelProps } from './EditorPanels';
import { OptionButton, Section } from './shared';

const CATEGORIES = [
  { id: 'bases', name: 'Bases' },
  { id: 'objects', name: 'Objectives' },
  { id: 'decorations', name: 'Decorations' },
];
/** Decorations number in the thousands, which no one wants to scroll through. */
const MAX_LISTED = 100;

export function ObjectsPanel({ config, store, onFocus }: PanelProps) {
  const { state, configure, editMap } = store;
  const objects = state.mapData?.objects ?? [];

  return (
    <div className="space-y-3">
      {CATEGORIES.map((category) => {
        const placed = objects.filter(
          (object) => getObjectType(config, object)?.category === category.id
        );
        return (
          <Section key={category.id} title={category.name} badge={placed.length}>
            <div className="grid grid-cols-2 gap-1">
              {config.objectTypes
                .filter((type) => type.category === category.id)
                .map((type) => {
                  const isPlacing = state.placingType === type.id;
                  return (
                    <OptionButton
                      key={type.id}
                      isActive={isPlacing}
                      onClick={() => configure({ placingType: isPlacing ? null : type.id })}
                      title={`Place ${type.name}`}
                      className="flex items-center gap-1.5 text-left"
                    >
                      <GameIcon id={type.icon} className="h-6 w-6 shrink-0" />
                      <span className="truncate">{type.name}</span>
                    </OptionButton>
                  );
                })}
            </div>
            {placed.length > 0 && placed.length <= MAX_LISTED && (
              <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto">
                {placed.map((object) => {
                  const type = getObjectType(config, object)!;
                  const slot = object.properties?.playerSlot;
                  return (
                    <li key={object.id} className="flex gap-1">
                      <OptionButton
                        isActive={state.selectedObjects.includes(object.id)}
                        onClick={() => {
                          configure({
                            selectedObjects: [object.id],
                            activeTool: 'select',
                            placingType: null,
                          });
                          onFocus({ x: object.x, y: object.y });
                        }}
                        className="flex min-w-0 flex-1 justify-between gap-2"
                      >
                        <span className="truncate">
                          {type.name}
                          {slot ? ` ${slot}` : ''}
                        </span>
                        <span className="font-mono opacity-60">
                          {Math.round(object.x)}, {Math.round(object.y)}
                        </span>
                      </OptionButton>
                      <button
                        onClick={() => editMap((map) => removeObjects(map, [object.id]))}
                        aria-label={`Delete ${type.name}`}
                        className="px-1.5 text-xs text-red-400 hover:opacity-70"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        );
      })}
    </div>
  );
}
