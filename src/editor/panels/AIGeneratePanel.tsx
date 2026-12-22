'use client';

import { useState } from 'react';
import type { MapData } from '@/data/maps/MapTypes';
import type { EditorConfig } from '../config/EditorConfig';
import presets from '../configs/mapPresets.json';
import {
  ActionButton,
  OptionButton,
  Section,
  SelectField,
  TextField,
  Toggle,
} from '../core/panels/shared';
import {
  generateMapWithLLM,
  getStoredApiKey,
  listModels,
  storeApiKey,
  type LLMProvider,
  type MapGenerationSettings,
} from '../services/LLMMapGenerator';

const PROVIDERS: Array<{ value: LLMProvider; label: string }> = [
  { value: 'claude', label: 'Claude' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'gemini', label: 'Gemini' },
];
const PLAYER_COUNTS = [2, 4, 6, 8] as const;
const SIZES: Array<{ id: MapGenerationSettings['mapSize']; label: string }> = [
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' },
  { id: 'large', label: 'Large' },
  { id: 'huge', label: 'Huge' },
];
const BORDERS: Array<{ value: MapGenerationSettings['borderStyle']; label: string }> = [
  { value: 'rocks', label: 'Rocks' },
  { value: 'crystals', label: 'Crystals' },
  { value: 'trees', label: 'Trees' },
  { value: 'mixed', label: 'Mixed' },
  { value: 'none', label: 'None' },
];

const DEFAULT_SETTINGS: MapGenerationSettings = {
  playerCount: 2,
  mapSize: 'medium',
  biome: 'grassland',
  theme: '',
  includeWater: false,
  includeForests: true,
  islandMap: false,
  borderStyle: 'rocks',
};

type Status = { kind: 'idle' } | { kind: 'working' } | { kind: 'done' | 'failed'; message: string };

export interface AIGeneratePanelProps {
  config: EditorConfig;
  onMapGenerated: (map: MapData) => void;
}

/** Turns a description into a map with the player's own AI account. */
export function AIGeneratePanel({ config, onMapGenerated }: AIGeneratePanelProps) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [provider, setProvider] = useState<LLMProvider>('claude');
  const [apiKey, setApiKey] = useState(() => getStoredApiKey('claude') ?? '');
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const isWorking = status.kind === 'working';

  const change = (update: Partial<MapGenerationSettings>): void =>
    setSettings((current) => ({ ...current, ...update }));

  const changeAccount = (nextProvider: LLMProvider, nextKey: string): void => {
    setProvider(nextProvider);
    setApiKey(nextKey);
    setModels([]);
    setModel('');
  };

  /** Also the check that the key works. */
  const loadModels = async (): Promise<string> => {
    const available = await listModels(provider, apiKey.trim());
    if (available.length === 0) throw new Error('This account has no suitable models.');
    storeApiKey(provider, apiKey.trim());
    setModels(available);
    setModel(available[0]);
    return available[0];
  };

  const run = async (task: () => Promise<Status>): Promise<void> => {
    setStatus({ kind: 'working' });
    try {
      setStatus(await task());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Something went wrong.';
      setStatus({ kind: 'failed', message });
    }
  };

  const generate = (): Promise<void> =>
    run(async () => {
      const chosenModel = model || (await loadModels());
      const map = await generateMapWithLLM(
        { provider, apiKey: apiKey.trim(), model: chosenModel },
        settings
      );
      onMapGenerated(map);
      return { kind: 'done', message: `Created "${map.name}"` };
    });

  return (
    <div className="space-y-3">
      <SelectField
        label="Start from an idea"
        value=""
        options={[
          { value: '', label: 'Choose…' },
          ...presets.presets.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        onChange={(id) => {
          const preset = presets.presets.find((candidate) => candidate.id === id);
          if (!preset) return;
          change({
            ...(preset.suggestedSettings as Partial<MapGenerationSettings> | undefined),
            theme: preset.prompt.trim(),
          });
        }}
      />
      <TextField
        label="Describe the map"
        value={settings.theme}
        isMultiline
        onChange={(theme) => change({ theme })}
      />

      <Section title="Settings">
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-1">
            {PLAYER_COUNTS.map((count) => (
              <OptionButton
                key={count}
                isActive={settings.playerCount === count}
                onClick={() => change({ playerCount: count })}
              >
                {count}P
              </OptionButton>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {SIZES.map(({ id, label }) => (
              <OptionButton
                key={id}
                isActive={settings.mapSize === id}
                onClick={() => change({ mapSize: id })}
              >
                {label}
              </OptionButton>
            ))}
          </div>
          <SelectField
            label="Biome"
            value={settings.biome}
            options={config.biomes.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(biome) => change({ biome: biome as MapGenerationSettings['biome'] })}
          />
          <SelectField
            label="Map edge"
            value={settings.borderStyle}
            options={BORDERS}
            onChange={(style) =>
              change({ borderStyle: style as MapGenerationSettings['borderStyle'] })
            }
          />
          <Toggle
            label="Forests"
            isOn={settings.includeForests}
            onChange={(includeForests) => change({ includeForests })}
          />
          <Toggle
            label="Water"
            isOn={settings.includeWater}
            onChange={(includeWater) =>
              change({ includeWater, islandMap: includeWater && settings.islandMap })
            }
          />
          {settings.includeWater && (
            <Toggle
              label="Islands"
              isOn={settings.islandMap}
              onChange={(islandMap) => change({ islandMap })}
            />
          )}
        </div>
      </Section>

      <Section title="AI account">
        <div className="space-y-2">
          <SelectField
            label="Provider"
            value={provider}
            options={PROVIDERS}
            onChange={(value) =>
              changeAccount(value as LLMProvider, getStoredApiKey(value as LLMProvider) ?? '')
            }
          />
          <TextField
            label="API key"
            value={apiKey}
            type="password"
            onChange={(key) => changeAccount(provider, key)}
          />
          {models.length > 0 ? (
            <SelectField
              label="Model"
              value={model}
              options={models.map((id) => ({ value: id, label: id }))}
              onChange={setModel}
            />
          ) : (
            <ActionButton
              isDisabled={!apiKey.trim() || isWorking}
              onClick={() => run(async () => (await loadModels(), { kind: 'idle' }))}
            >
              Connect
            </ActionButton>
          )}
          <p className="text-[10px] text-void-300">
            The key goes straight from your browser to the provider, and is forgotten when you close
            this tab.
          </p>
        </div>
      </Section>

      <ActionButton isPrimary isDisabled={!apiKey.trim() || isWorking} onClick={generate}>
        {isWorking ? 'Working… this can take a minute' : 'Generate map'}
      </ActionButton>
      {(status.kind === 'done' || status.kind === 'failed') && (
        <p
          role="status"
          className={`text-xs ${status.kind === 'done' ? 'text-green-400' : 'text-red-400'}`}
        >
          {status.message}
        </p>
      )}
    </div>
  );
}
