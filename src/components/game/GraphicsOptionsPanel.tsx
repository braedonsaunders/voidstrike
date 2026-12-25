'use client';

import { ChevronRight } from 'lucide-react';
import React, { memo } from 'react';
import { useUIStore } from '@/store/uiStore';
import {
  AUTOMATIC_FPS,
  findPreset,
  GRAPHICS_PRESETS,
  PRESET_DESCRIPTIONS,
  type AntiAliasing,
  type GraphicsPresetName,
  type GraphicsQuality,
  type GraphicsSettings,
} from '@/data/graphicsSettings';
import { BasePanel } from './BasePanel';

type KeysOf<T> = {
  [K in keyof GraphicsSettings]: GraphicsSettings[K] extends T ? K : never;
}[keyof GraphicsSettings];

const asPercent = (value: number): string => `${Math.round(value * 100)}%`;
const asAmount = (value: number): string => (value === 0 ? 'Off' : asPercent(value));

const SHADOW_OPTIONS: { value: GraphicsQuality; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'ultra', label: 'Ultra' },
];

const FRAME_RATE_OPTIONS = [
  { value: AUTOMATIC_FPS, label: 'Auto' },
  { value: 30, label: '30' },
  { value: 60, label: '60' },
  { value: 120, label: '120' },
  { value: 0, label: 'No limit' },
];

const EDGE_OPTIONS: { value: AntiAliasing; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'fast', label: 'Fast' },
  { value: 'temporal', label: 'Best' },
];

function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <div className="mb-2" role="radiogroup" aria-label={label}>
      <div className="mb-1 text-[11px] text-neutral-400">{label}</div>
      <div className="flex gap-0.5 rounded-sm bg-neutral-800 p-0.5">
        {options.map((option) => (
          <button
            key={option.value}
            role="radio"
            aria-checked={option.value === value}
            onClick={() => onChange(option.value)}
            className={`flex-1 rounded px-1.5 py-1 text-[11px] transition-colors ${
              option.value === value
                ? 'bg-blue-500 text-white'
                : 'text-neutral-400 hover:text-white'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Slider({
  setting,
  label,
  min,
  max,
  step = 0.05,
  format = asAmount,
}: {
  setting: KeysOf<number>;
  label: string;
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
}) {
  const value = useUIStore((state) => state.graphicsSettings[setting]);
  const setGraphicsSettings = useUIStore((state) => state.setGraphicsSettings);
  return (
    <label className="mb-1.5 block">
      <span className="flex justify-between text-[11px] text-neutral-400">
        {label}
        <span className="font-mono text-[11px] text-neutral-500">{format(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => setGraphicsSettings({ [setting]: Number(event.target.value) })}
        className="h-1 w-full cursor-pointer accent-blue-500"
      />
    </label>
  );
}

function Toggle({
  setting,
  label,
  hint,
}: {
  setting: KeysOf<boolean>;
  label: string;
  hint?: string;
}) {
  const isOn = useUIStore((state) => state.graphicsSettings[setting]);
  const setGraphicsSettings = useUIStore((state) => state.setGraphicsSettings);
  return (
    <label className="mb-1.5 flex cursor-pointer items-center justify-between" title={hint}>
      <span className="text-[11px] text-neutral-400">{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={isOn}
        checked={isOn}
        onChange={() => setGraphicsSettings({ [setting]: !isOn })}
        className="peer sr-only"
      />
      <span className="relative h-4 w-8 rounded-full bg-neutral-700 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-3 after:w-3 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-green-500 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-400" />
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group border-t border-neutral-800 py-1.5">
      <summary className="cursor-pointer list-none text-xs font-medium text-neutral-200">
        <ChevronRight className="mr-1 inline-block h-3.5 w-3.5 text-neutral-500 transition-transform group-open:rotate-90" />
        {title}
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}

export const GraphicsOptionsPanel = memo(function GraphicsOptionsPanel() {
  const isOpen = useUIStore((state) => state.showGraphicsOptions);
  const settings = useUIStore((state) => state.graphicsSettings);
  const gpuInfo = useUIStore((state) => state.gpuInfo);
  const toggleGraphicsOptions = useUIStore((state) => state.toggleGraphicsOptions);
  const setGraphicsSettings = useUIStore((state) => state.setGraphicsSettings);
  const applyGraphicsPreset = useUIStore((state) => state.applyGraphicsPreset);
  if (!isOpen) return null;

  const preset = findPreset(settings);
  const presetOptions = (Object.keys(GRAPHICS_PRESETS) as GraphicsPresetName[]).map((name) => ({
    value: name,
    label: name.charAt(0).toUpperCase() + name.slice(1),
  }));

  return (
    <BasePanel
      title="Graphics"
      onClose={toggleGraphicsOptions}
      width={300}
      testId="graphics-options-panel"
    >
      {gpuInfo && (
        <p className="mb-2 text-[11px] text-neutral-500">
          {gpuInfo.name}
          {gpuInfo.isIntegrated && (
            <span className="block text-yellow-500">
              If this computer has a second, faster graphics card, set your browser to use it.
            </span>
          )}
        </p>
      )}

      <Choice
        label="Quality"
        options={presetOptions}
        value={preset}
        onChange={applyGraphicsPreset}
      />
      <p className="mb-2 text-[11px] text-neutral-500">
        {preset ? PRESET_DESCRIPTIONS[preset] : 'Your own settings'}
      </p>

      <Section title="Resolution">
        <Slider setting="renderScale" label="Render scale" min={0.5} max={1} format={asPercent} />
        <Slider
          setting="maxPixelRatio"
          label="Highest pixel density"
          min={1}
          max={3}
          step={0.25}
          format={(value) => `${value}x`}
        />
        <Choice
          label="Smooth edges"
          options={EDGE_OPTIONS}
          value={settings.antiAliasing}
          onChange={(antiAliasing) => setGraphicsSettings({ antiAliasing })}
        />
        <Slider setting="sharpness" label="Sharpness" min={0} max={1} />
        <Choice
          label="Frame rate limit"
          options={FRAME_RATE_OPTIONS}
          value={settings.maxFPS}
          onChange={(maxFPS) => setGraphicsSettings({ maxFPS })}
        />
      </Section>

      <Section title="Light">
        <Choice
          label="Shadows"
          options={SHADOW_OPTIONS}
          value={settings.shadows}
          onChange={(shadows) => setGraphicsSettings({ shadows })}
        />
        <Toggle setting="ambientOcclusion" label="Contact shading" />
        <Toggle
          setting="globalIllumination"
          label="Bounced light"
          hint="Needs a fast graphics card"
        />
        <Toggle setting="reflections" label="Reflections" hint="Needs a fast graphics card" />
        <Slider
          setting="dynamicLights"
          label="Lights from explosions and crystals"
          min={0}
          max={96}
          step={8}
          format={(value) => (value === 0 ? 'Off' : String(value))}
        />
        <Slider setting="bloom" label="Glow" min={0} max={1} />
        <Slider setting="haze" label="Distance haze" min={0} max={2} step={0.1} />
      </Section>

      <Section title="Detail">
        <Toggle setting="surfaceDetail" label="Fine ground and sky light" />
        <Slider setting="detailDistance" label="Model detail" min={0.25} max={3} step={0.25} />
        <Slider setting="groundCover" label="Grass and pebbles" min={0} max={1} />
        <Slider setting="particles" label="Smoke, sparks and weather" min={0} max={2} step={0.1} />
      </Section>

      <Section title="Color">
        <Slider setting="exposure" label="Brightness" min={0.5} max={2} format={asPercent} />
        <Slider setting="contrast" label="Contrast" min={0.8} max={1.3} format={asPercent} />
        <Slider setting="saturation" label="Saturation" min={0} max={1.6} format={asPercent} />
        <Slider setting="vignette" label="Darker corners" min={0} max={1} />
      </Section>
    </BasePanel>
  );
});
