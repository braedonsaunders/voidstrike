import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SoundsConfig, VoicesConfig } from '@/audio/audioConfig';
import { RACES } from '@/data/races';

const readJson = <T>(path: string): T => JSON.parse(readFileSync(`public/${path}`, 'utf8')) as T;

interface Definition {
  audio?: { voiceGroupId?: string; weaponSound?: string; deathSound?: string };
  weaponSound?: string;
  attackDamage?: number;
}

const { sounds, biomeAmbient } = readJson<SoundsConfig>('audio/sounds.config.json');
const { voiceGroups } = readJson<VoicesConfig>('audio/voices.config.json');
const definitions = new Map(Object.values(sounds).flatMap((group) => Object.entries(group)));

const races = RACES.map(({ id }) => ({
  id,
  units: readJson<Record<string, Definition>>(`data/factions/${id}/units.json`),
  buildings: readJson<Record<string, Definition>>(`data/factions/${id}/buildings.json`),
  abilities: readJson<Record<string, { targetType: string }>>(`data/factions/${id}/abilities.json`),
}));

const isMissing = (url: string): boolean => !existsSync(`public${url}`);

describe('sounds', () => {
  it('has every file that is mentioned', () => {
    const files = [...definitions.values()].flatMap(({ url }) => url);
    for (const { basePath, select, move, attack, annoyed, ready } of Object.values(voiceGroups)) {
      const lines = [...select, ...move, ...attack, ...annoyed, ...(ready ? [ready] : [])];
      files.push(...lines.map((line) => `${basePath}/${line}`));
    }
    expect(files.filter(isMissing)).toEqual([]);
  });

  it.each(races)('gives every unit of the $id a voice and a death', ({ id, units }) => {
    for (const [unitId, { audio, attackDamage }] of Object.entries(units)) {
      const voices = voiceGroups[audio?.voiceGroupId ?? ''];
      expect(voices, unitId).toBeDefined();
      expect(voices.race, unitId).toBe(id);
      expect(voices.select.length, unitId).toBeGreaterThan(1);
      expect(voices.move.length, unitId).toBeGreaterThan(1);
      expect(voices.annoyed.length, unitId).toBeGreaterThan(1);
      expect(voices.ready, unitId).toBeDefined();
      expect(definitions.has(audio?.deathSound ?? ''), unitId).toBe(true);
      if (!attackDamage) continue;
      expect(voices.attack.length, unitId).toBeGreaterThan(0);
      expect(definitions.has(audio?.weaponSound ?? ''), unitId).toBe(true);
    }
  });

  it.each(races)('gives every building of the $id a sound of its own', ({ buildings }) => {
    for (const [buildingId, { weaponSound, attackDamage }] of Object.entries(buildings)) {
      expect(definitions.has(`select_${buildingId}`), buildingId).toBe(true);
      if (attackDamage) expect(definitions.has(weaponSound ?? ''), buildingId).toBe(true);
    }
  });

  it.each(races)('gives every ability of the $id that is used a sound', ({ abilities }) => {
    for (const [abilityId, { targetType }] of Object.entries(abilities)) {
      if (targetType === 'none') continue;
      expect(definitions.has(`ability_${abilityId}`), abilityId).toBe(true);
    }
  });

  it('has the same announcements for every race', () => {
    const list = (race: string): string[] =>
      Object.keys(sounds.alert)
        .filter((id) => id.startsWith(`announce_${race}_`))
        .map((id) => id.replace(`announce_${race}_`, ''));
    expect(list('dominion').length).toBeGreaterThan(10);
    for (const { id } of races) expect(list(id)).toEqual(list('dominion'));
  });

  it('only names sounds in the environment that exist', () => {
    for (const sound of Object.values(biomeAmbient)) expect(definitions.has(sound)).toBe(true);
  });
});
