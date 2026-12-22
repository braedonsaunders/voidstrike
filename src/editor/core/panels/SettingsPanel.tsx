'use client';

import { useState } from 'react';
import type { EditorMapData } from '../../config/EditorConfig';
import { MAX_MAP_SIZE, MIN_MAP_SIZE, resizeMap } from '../../mapData';
import {
  BORDER_STYLES,
  addBorderDecorations,
  removeBorderDecorations,
  type BorderSettings,
} from '../../tools/borderDecorations';
import type { PanelProps } from './EditorPanels';
import { ActionButton, OptionButton, Section, SelectField, Slider, TextField, Toggle } from './shared';

export function SettingsPanel({ config, store, visibility, onVisibilityChange }: PanelProps) {
  const { state, editMap } = store;
  const map = state.mapData;
  const [border, setBorder] = useState<BorderSettings>({ style: 'rocks', density: 0.7, scale: 1 });
  if (!map) return null;

  const setDetail = (change: Partial<EditorMapData>): void =>
    editMap((current) => ({ ...current, ...change }), Object.keys(change).join());

  return (
    <div className="space-y-3">
      <Section title="Map">
        <div className="space-y-2">
          <TextField label="Name" value={map.name} onChange={(name) => setDetail({ name })} />
          <TextField label="Author" value={map.author} onChange={(author) => setDetail({ author })} />
          <TextField
            label="Description"
            value={map.description}
            isMultiline
            onChange={(description) => setDetail({ description })}
          />
          <SizeFields
            key={`${map.width}x${map.height}`}
            map={map}
            onResize={(width, height) => editMap((current) => resizeMap(current, width, height))}
          />
        </div>
      </Section>

      <Section title="Biome">
        <div className="grid grid-cols-2 gap-1">
          {config.biomes.map(({ id, name }) => (
            <OptionButton
              key={id}
              isActive={map.biomeId === id}
              onClick={() => setDetail({ biomeId: id })}
            >
              {name}
            </OptionButton>
          ))}
        </div>
      </Section>

      <Section title="Edge decorations">
        <div className="space-y-2">
          <SelectField
            label="Style"
            value={border.style}
            options={BORDER_STYLES}
            onChange={(style) => setBorder({ ...border, style: style as BorderSettings['style'] })}
          />
          <Slider
            label="Density"
            value={border.density}
            min={0.1}
            max={1}
            step={0.1}
            format={(density) => `${Math.round(density * 100)}%`}
            onChange={(density) => setBorder({ ...border, density })}
          />
          <Slider
            label="Size"
            value={border.scale}
            min={0.5}
            max={4}
            step={0.5}
            format={(scale) => `${scale.toFixed(1)}×`}
            onChange={(scale) => setBorder({ ...border, scale })}
          />
          <div className="flex gap-2">
            <ActionButton isPrimary onClick={() => editMap((m) => addBorderDecorations(m, border))}>
              Generate
            </ActionButton>
            <ActionButton onClick={() => editMap(removeBorderDecorations)}>Clear</ActionButton>
          </div>
        </div>
      </Section>

      <Section title="Show">
        <Toggle
          label="Labels"
          isOn={visibility.labels}
          onChange={(labels) => onVisibilityChange({ ...visibility, labels })}
        />
        <Toggle
          label="Grid"
          isOn={visibility.grid}
          onChange={(grid) => onVisibilityChange({ ...visibility, grid })}
        />
        {[...new Set(config.objectTypes.map(({ category }) => category))].map((category) => (
          <Toggle
            key={category}
            label={category[0].toUpperCase() + category.slice(1)}
            isOn={visibility.categories[category] !== false}
            onChange={(isOn) =>
              onVisibilityChange({
                ...visibility,
                categories: { ...visibility.categories, [category]: isOn },
              })
            }
          />
        ))}
      </Section>
    </div>
  );
}

/** Resizing throws away terrain, so it waits for a button instead of every keystroke. */
function SizeFields({
  map,
  onResize,
}: {
  map: EditorMapData;
  onResize: (width: number, height: number) => void;
}) {
  const [width, setWidth] = useState(String(map.width));
  const [height, setHeight] = useState(String(map.height));
  const isChanged = Number(width) !== map.width || Number(height) !== map.height;
  const isValid = [width, height].every(
    (size) => Number(size) >= MIN_MAP_SIZE && Number(size) <= MAX_MAP_SIZE
  );

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <TextField label="Width" value={width} onChange={setWidth} />
        <TextField label="Height" value={height} onChange={setHeight} />
      </div>
      {isChanged && (
        <>
          <p className="text-[10px] text-void-300">
            {isValid
              ? 'The map grows or shrinks at its right and bottom edges.'
              : `Between ${MIN_MAP_SIZE} and ${MAX_MAP_SIZE}.`}
          </p>
          <ActionButton isDisabled={!isValid} onClick={() => onResize(Number(width), Number(height))}>
            Resize
          </ActionButton>
        </>
      )}
    </div>
  );
}
