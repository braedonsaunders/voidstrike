'use client';

import { TOOL_GROUPS } from '../../configs/voidstrike';
import type { PanelProps } from './EditorPanels';
import { OptionButton, Section, Slider } from './shared';

export function PaintPanel({ config, store: { state, configure } }: PanelProps) {
  const activeTool = config.tools.find(({ id }) => id === state.activeTool);
  const { elevations, features } = config.terrain;

  return (
    <div className="space-y-3">
      <Section title="Tools">
        <div className="space-y-2">
          {TOOL_GROUPS.map((group) => (
            <div key={group.id}>
              <h4 className="mb-1 text-[10px] uppercase tracking-wider text-void-400">
                {group.name}
              </h4>
              <div className="grid grid-cols-2 gap-1">
                {config.tools
                  .filter(({ id }) => group.tools.includes(id))
                  .map((tool) => (
                    <OptionButton
                      key={tool.id}
                      isActive={tool.id === state.activeTool && !state.placingType}
                      onClick={() => configure({ activeTool: tool.id, placingType: null })}
                      title={`${tool.name} (${tool.shortcut})`}
                      className="flex items-center gap-1.5 text-left"
                    >
                      <tool.icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{tool.name}</span>
                    </OptionButton>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </Section>

      {activeTool?.hasBrushSize && (
        <Section title="Brush">
          <Slider
            label="Size"
            value={state.brushSize}
            min={activeTool.minBrushSize ?? 1}
            max={activeTool.maxBrushSize ?? 30}
            onChange={(brushSize) => configure({ brushSize })}
          />
        </Section>
      )}

      <Section title="Height">
        <div className="mb-2 grid grid-cols-3 gap-1">
          {elevations.map((level) => (
            <OptionButton
              key={level.id}
              isActive={level.id === state.selectedElevation}
              onClick={() => configure({ selectedElevation: level.id })}
              title={level.description}
              className="flex items-center gap-1.5"
            >
              <span className="h-3 w-3 rounded-xs" style={{ backgroundColor: level.color }} />
              {level.name}
            </OptionButton>
          ))}
        </div>
        <Slider
          label="Exact height"
          value={state.selectedElevation}
          min={0}
          max={255}
          onChange={(selectedElevation) => configure({ selectedElevation })}
        />
      </Section>

      <Section title="Surface">
        <div className="grid grid-cols-2 gap-1">
          {features.map((feature) => (
            <OptionButton
              key={feature.id}
              isActive={feature.id === state.selectedFeature}
              onClick={() => configure({ selectedFeature: feature.id })}
              title={describeFeature(feature)}
              className="flex items-center gap-1.5 text-left"
            >
              <feature.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{feature.name}</span>
            </OptionButton>
          ))}
        </div>
      </Section>
    </div>
  );
}

function describeFeature(feature: PanelProps['config']['terrain']['features'][number]): string {
  if (!feature.walkable) return `${feature.name}: blocks ground units`;
  const effects: string[] = [];
  if (feature.speedModifier) effects.push(`${Math.round(feature.speedModifier * 100)}% speed`);
  if (feature.blocksVision) effects.push('blocks vision');
  if (!feature.buildable) effects.push('no building');
  return effects.length > 0 ? `${feature.name}: ${effects.join(', ')}` : 'Plain ground';
}
