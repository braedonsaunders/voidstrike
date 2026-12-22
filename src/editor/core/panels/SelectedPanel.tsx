'use client';

import { GameIcon } from '@/components/ui/GameIcon';
import type { ObjectPropertyConfig } from '../../config/EditorConfig';
import { getObjectType, removeObjects, setObjectProperty } from '../../objects';
import type { PanelProps } from './EditorPanels';
import { ActionButton, SelectField, Slider } from './shared';

const DEGREES = 180 / Math.PI;

export function SelectedPanel({ config, store }: PanelProps) {
  const { state, editMap } = store;
  const selected = (state.mapData?.objects ?? []).filter(({ id }) =>
    state.selectedObjects.includes(id)
  );
  const [first] = selected;
  const type = first && getObjectType(config, first);

  if (!type) {
    return (
      <p className="py-10 text-center text-xs text-void-300">
        Choose the Select tool and click something on the map to change it here.
      </p>
    );
  }

  const isSameType = selected.every((object) => object.type === first.type);
  const setProperty = (key: string, value: unknown): void =>
    editMap(
      (map) => selected.reduce((result, { id }) => setObjectProperty(result, id, key, value), map),
      `${key}:${state.selectedObjects.join()}`
    );

  const renderProperty = (property: ObjectPropertyConfig): React.ReactNode => {
    const { key, name, options, min = 0, max = 100 } = property;
    const value = first.properties?.[key] ?? property.defaultValue;
    if (options) {
      return (
        <SelectField
          key={key}
          label={name}
          value={String(value)}
          options={options}
          onChange={(next) => setProperty(key, next)}
        />
      );
    }
    if (key === 'rotation') {
      // Maps store radians, which nobody wants to look at
      const degrees = Math.round((((Number(value) * DEGREES) % 360) + 360) % 360);
      return (
        <Slider
          key={key}
          label={name}
          value={degrees}
          min={0}
          max={360}
          step={5}
          format={(angle) => `${angle}°`}
          onChange={(next) => setProperty(key, next / DEGREES)}
        />
      );
    }
    if (key === 'scale') {
      return (
        <Slider
          key={key}
          label={name}
          value={Number(value)}
          min={min}
          max={max}
          step={0.05}
          format={(scale) => `${scale.toFixed(2)}×`}
          onChange={(next) => setProperty(key, next)}
        />
      );
    }
    return (
      <Slider
        key={key}
        label={name}
        value={Number(value)}
        min={min}
        max={max}
        onChange={(next) => setProperty(key, next)}
      />
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <GameIcon id={type.icon} className="h-10 w-10" />
        <div>
          <h3 className="text-sm font-medium">
            {selected.length > 1 ? `${selected.length} objects` : type.name}
          </h3>
          {selected.length === 1 && (
            <p className="font-mono text-[10px] text-void-300">
              {Math.round(first.x)}, {Math.round(first.y)}
            </p>
          )}
        </div>
      </div>
      {isSameType && <div className="space-y-3">{(type.properties ?? []).map(renderProperty)}</div>}
      <ActionButton onClick={() => editMap((map) => removeObjects(map, state.selectedObjects))}>
        Delete
      </ActionButton>
    </div>
  );
}
