import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { describe, it, expect, vi } from 'vitest';
import {
  BUILDING_RESEARCH_MAP,
  buildTechCategories,
  formatEffect,
  checkRequirements,
} from '@/data/tech-tree';
import { RESEARCH_DEFINITIONS, type UpgradeEffect } from '@/data/research/dominion';

describe('Tech Tree', () => {
  describe('buildTechCategories', () => {
    it('returns array of categories', () => {
      const categories = buildTechCategories('dominion');
      expect(Array.isArray(categories)).toBe(true);
      expect(categories.length).toBeGreaterThan(0);
    });

    it('each category has required properties', () => {
      const categories = buildTechCategories('dominion');
      for (const category of categories) {
        expect(category.id).toBeTruthy();
        expect(category.name).toBeTruthy();
        expect(category.buildingId).toBeTruthy();
        expect(category.buildingName).toBeTruthy();
        expect(Array.isArray(category.upgrades)).toBe(true);
        expect(Array.isArray(category.upgradeChains)).toBe(true);
      }
    });

    it('creates categories from BUILDING_RESEARCH_MAP', () => {
      const categories = buildTechCategories('dominion');
      const categoryIds = categories.map((c) => c.id);

      for (const buildingId of Object.keys(BUILDING_RESEARCH_MAP)) {
        const isOwn = BUILDING_DEFINITIONS[buildingId].faction === 'dominion';
        expect(categoryIds.includes(buildingId), buildingId).toBe(isOwn);
      }
    });

    it('groups upgrades by building', () => {
      const categories = buildTechCategories('dominion');

      for (const category of categories) {
        const expectedResearchIds = BUILDING_RESEARCH_MAP[category.buildingId];
        if (expectedResearchIds) {
          for (const researchId of expectedResearchIds) {
            const hasUpgrade = category.upgrades.some((u) => u.id === researchId);
            if (RESEARCH_DEFINITIONS[researchId]) {
              expect(hasUpgrade).toBe(true);
            }
          }
        }
      }
    });

    it('builds upgrade chains from level 1 upgrades', () => {
      const categories = buildTechCategories('dominion');

      for (const category of categories) {
        for (const chain of category.upgradeChains) {
          expect(chain.id).toBeTruthy();
          expect(chain.name).toBeTruthy();
          expect(Array.isArray(chain.levels)).toBe(true);
          expect(chain.levels.length).toBeGreaterThan(0);

          // First level should be level 1 or standalone
          const firstLevel = chain.levels[0];
          if (firstLevel.level !== undefined) {
            expect(firstLevel.level).toBe(1);
          }

          // Chain should be in order
          for (let i = 1; i < chain.levels.length; i++) {
            const prev = chain.levels[i - 1];
            const curr = chain.levels[i];
            expect(prev.nextLevel).toBe(curr.id);
          }
        }
      }
    });
  });

  describe('formatEffect', () => {
    it('formats damage bonus with percentage', () => {
      const effect: UpgradeEffect = { type: 'damage_bonus', value: 0.1, targets: ['infantry'] };
      const result = formatEffect(effect);
      expect(result).toContain('+10%');
      expect(result).toContain('Damage');
      expect(result).toContain('infantry');
    });

    it('formats armor bonus with integer', () => {
      const effect: UpgradeEffect = { type: 'armor_bonus', value: 2, targets: ['vehicle'] };
      const result = formatEffect(effect);
      expect(result).toContain('+2');
      expect(result).toContain('Armor');
    });

    it('formats attack speed bonus', () => {
      const effect: UpgradeEffect = { type: 'attack_speed', value: 0.15 };
      const result = formatEffect(effect);
      expect(result).toContain('+15%');
      expect(result).toContain('Attack Speed');
    });

    it('formats ability unlock', () => {
      const effect: UpgradeEffect = { type: 'ability_unlock', value: 1 };
      const result = formatEffect(effect);
      expect(result).toBe('Unlocks ability');
    });

    it('formats range bonus', () => {
      const effect: UpgradeEffect = { type: 'range_bonus', value: 1 };
      const result = formatEffect(effect);
      expect(result).toContain('+1');
      expect(result).toContain('Range');
    });

    it('formats health bonus', () => {
      const effect: UpgradeEffect = { type: 'health_bonus', value: 0.2 };
      const result = formatEffect(effect);
      expect(result).toContain('+20%');
      expect(result).toContain('Health');
    });

    it('formats speed bonus', () => {
      const effect: UpgradeEffect = { type: 'speed_bonus', value: 0.1 };
      const result = formatEffect(effect);
      expect(result).toContain('+10%');
      expect(result).toContain('Speed');
    });

    it('includes unit types when specified', () => {
      const effect: UpgradeEffect = {
        type: 'damage_bonus',
        value: 1,
        unitTypes: ['infantry', 'vehicle'],
      };
      const result = formatEffect(effect);
      expect(result).toContain('infantry');
      expect(result).toContain('vehicle');
    });
  });

  describe('checkRequirements', () => {
    it('returns met=true for research with no requirements', () => {
      // Find a research with no requirements
      const noReqResearch = Object.entries(RESEARCH_DEFINITIONS).find(
        ([_, def]) => !def.requirements || def.requirements.length === 0
      );

      if (noReqResearch) {
        const hasResearch = vi.fn(() => false);
        const result = checkRequirements(noReqResearch[0], hasResearch, 'player1');
        expect(result.met).toBe(true);
        expect(result.missing).toEqual([]);
      }
    });

    it('returns met=true when all research requirements are met', () => {
      // Find a level 2 research that requires level 1
      const level2Research = Object.entries(RESEARCH_DEFINITIONS).find(
        ([_, def]) => def.level === 2 && def.requirements && def.requirements.length > 0
      );

      if (level2Research) {
        const hasResearch = vi.fn(() => true);
        const result = checkRequirements(level2Research[0], hasResearch, 'player1');
        expect(result.met).toBe(true);
        expect(result.missing).toEqual([]);
      }
    });

    it('returns met=false with missing requirements', () => {
      // Find a level 2 research that requires level 1
      const level2Research = Object.entries(RESEARCH_DEFINITIONS).find(
        ([_, def]) => def.level === 2 && def.requirements && def.requirements.length > 0
      );

      if (level2Research) {
        const hasResearch = vi.fn(() => false);
        const result = checkRequirements(level2Research[0], hasResearch, 'player1');
        expect(result.met).toBe(false);
        expect(result.missing.length).toBeGreaterThan(0);
      }
    });

    it('returns met=true for unknown research', () => {
      const hasResearch = vi.fn(() => false);
      const result = checkRequirements('nonexistent_research', hasResearch, 'player1');
      expect(result.met).toBe(true);
      expect(result.missing).toEqual([]);
    });
  });

  describe('upgrade chain integrity', () => {
    it('all chains have valid effect types', () => {
      const validTypes = [
        'damage_bonus',
        'armor_bonus',
        'attack_speed',
        'ability_unlock',
        'range_bonus',
        'health_bonus',
        'speed_bonus',
        'starting_energy',
        'energy_regen',
        'transform_speed',
        'detection',
      ];

      for (const category of buildTechCategories('dominion')) {
        for (const chain of category.upgradeChains) {
          expect(validTypes).toContain(chain.effectType);
        }
      }
    });

    it('chain names are derived from first level', () => {
      for (const category of buildTechCategories('dominion')) {
        for (const chain of category.upgradeChains) {
          if (chain.levels.length > 0) {
            // Name should be similar to first level name (minus "Level X")
            const firstName = chain.levels[0].name.replace(/ Level \d+$/, '');
            expect(chain.name).toBe(firstName);
          }
        }
      }
    });
  });

  describe('category properties', () => {
    it('tech_center has infantry upgrades', () => {
      const techCenter = buildTechCategories('dominion').find((c) => c.id === 'tech_center');
      if (techCenter) {
        expect(techCenter.name).toContain('Infantry');
      }
    });

    it('arsenal has vehicle/ship upgrades', () => {
      const arsenal = buildTechCategories('dominion').find((c) => c.id === 'arsenal');
      if (arsenal) {
        expect(arsenal.name).toContain('Vehicle');
      }
    });
  });
});
