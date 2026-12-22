import { memo } from 'react';
import { MODELS } from '@/data/models';

/**
 * Commands, abilities and research, and their pictures in `public/icons/commands`.
 * The first entry whose name is part of the ID wins.
 */
const PICTURES: readonly (readonly [name: string, picture: string])[] = [
  ['infantry_weapons', 'infantry_weapons'],
  ['infantry_armor', 'infantry_armor'],
  ['vehicle_weapons', 'vehicle_weapons'],
  ['vehicle_armor', 'vehicle_armor'],
  ['ship_weapons', 'ship_weapons'],
  ['ship_armor', 'ship_armor'],
  ['naval_weapons', 'naval_weapons'],
  ['naval_armor', 'naval_armor'],
  ['reinforced_hull', 'naval_armor'],
  ['syn_weapons', 'syn_weapons'],
  ['syn_armor', 'syn_armor'],
  ['syn_hulls', 'syn_hulls'],
  ['swarm_claws', 'swarm_claws'],
  ['swarm_hide', 'swarm_hide'],
  ['swarm_wings', 'swarm_wings'],
  ['anti_armor', 'anti_armor_missile'],
  ['building_armor', 'building_armor'],
  ['auto_repair', 'auto_repair'],
  ['repair_drone', 'drone'],
  ['repair', 'repair'],
  ['auto_turret', 'auto_turret'],
  ['auto_tracking', 'auto_tracking'],
  ['wall_reinforced', 'build_walls'],
  ['wall_shielded', 'wall_shield'],
  ['wall_weapon', 'wall_turret'],
  ['upgrade_reinforced', 'build_walls'],
  ['upgrade_shielded', 'wall_shield'],
  ['upgrade_weapon', 'wall_turret'],
  ['build_basic', 'build_basic'],
  ['build_advanced', 'build_advanced'],
  ['build_walls', 'build_walls'],
  ['psionic_storm', 'psionic_storm'],
  ['storm_mastery', 'psionic_storm'],
  ['restore_shields', 'restore_shields'],
  ['overcharge', 'overcharge'],
  ['recall', 'recall'],
  ['phase_step', 'phase_step'],
  ['seraph_engines', 'light_engines'],
  ['burrow', 'burrow'],
  ['detonate', 'detonate'],
  ['acid', 'acid_barrage'],
  ['tendril', 'plant_tendril'],
  ['mend', 'mend'],
  ['quicken', 'quicken'],
  ['spawn_gnats', 'spawn_gnats'],
  ['adrenal', 'adrenal'],
  ['stim', 'stim_pack'],
  ['emp', 'emp_round'],
  ['snipe', 'snipe'],
  ['nuke', 'nuke'],
  ['scan', 'scanner_sweep'],
  ['sensor', 'scanner_sweep'],
  ['sonar', 'sonar'],
  ['mule', 'mule'],
  ['supply_drop', 'supply_drop'],
  ['cannon', 'power_cannon'],
  ['weapon_refit', 'weapon_refit'],
  ['warp_jump', 'warp_jump'],
  ['uncloak', 'uncloak'],
  ['cloak', 'cloak'],
  ['stealth', 'cloak'],
  ['inferno', 'transform_inferno'],
  ['igniter', 'thermal_igniter'],
  ['beach_assault', 'beach_assault'],
  ['transform', 'transform_assault'],
  ['shore_bombardment', 'shore_bombardment'],
  ['bombardment', 'bombardment_mode'],
  ['siege', 'bombardment_mode'],
  ['payload', 'high_impact_payload'],
  ['jet_pack', 'jet_pack'],
  ['grenade', 'grenade'],
  ['concussive', 'concussive_shells'],
  ['combat_shield', 'combat_shield'],
  ['drilling', 'drilling_claws'],
  ['medical', 'medical_reactor'],
  ['heal', 'heal'],
  ['reactor', 'reactor'],
  ['afterburner', 'afterburners'],
  ['matrix', 'interference_matrix'],
  ['boost', 'boost'],
  ['flak', 'flak_barrage'],
  ['submerge', 'submerge'],
  ['depth_charge', 'depth_charge_defense'],
  ['attack', 'attack'],
  ['move', 'move'],
  ['stop', 'stop'],
  ['hold', 'hold'],
  ['patrol', 'patrol'],
  ['gather', 'gather'],
  ['rally', 'rally'],
  ['demolish', 'demolish'],
  ['cancel', 'cancel'],
  ['back', 'back'],
  ['liftoff', 'liftoff'],
  ['unload', 'unload'],
  ['load', 'load'],
  ['land', 'land'],
  ['lower', 'lower'],
  ['raise', 'raise'],
  ['unlock', 'unlock'],
  ['lock', 'lock'],
  ['open', 'open'],
  ['close', 'close'],
  ['auto', 'auto_repair'],
];
const ANY_COMMAND = 'research';

/** The picture for something that can be ordered. */
export function getCommandPicture(id: string): string {
  return PICTURES.find(([name]) => id.includes(name))?.[1] ?? ANY_COMMAND;
}

/** Walls have more names than models. */
const ALIASES: Record<string, string> = {
  wall: 'wall_segment',
  gate: 'wall_gate',
};

/** The unit, building or resource an ID is about, such as `train_trooper`. */
function findModel(id: string): string | null {
  const subject = id.slice(id.indexOf('_') + 1);
  for (const name of [id, ALIASES[id], subject, ALIASES[subject]]) {
    if (name && name in MODELS) return name;
  }
  return null;
}

interface GameIconProps {
  /** Of a unit, building, command, ability or research. */
  id: string;
  className?: string;
}

/** A picture of a unit or building, or of something it can do. */
export const GameIcon = memo(function GameIcon({ id, className = 'h-8 w-8' }: GameIconProps) {
  const key = id.toLowerCase();
  const model = findModel(key);
  if (model) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- tiny, and already in its final format
      <img
        src={`/icons/${model}.webp`}
        alt=""
        draggable={false}
        className={`${className} object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]`}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- see above
    <img
      src={`/icons/commands/${getCommandPicture(key)}.webp`}
      alt=""
      draggable={false}
      className={`${className} rounded-[3px] object-cover`}
    />
  );
});

/** Whether it is about a unit or building, whose picture has no background. */
export const showsModel = (id: string): boolean => findModel(id.toLowerCase()) !== null;
