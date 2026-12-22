import {
  BatteryCharging,
  Bone,
  CloudLightning,
  Droplets,
  Feather,
  Shovel,
  Sparkles,
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  Bomb,
  ChevronsRight,
  CircleDot,
  Crosshair,
  DoorClosed,
  DoorOpen,
  Drill,
  Eye,
  EyeOff,
  Flag,
  Flame,
  FlaskConical,
  Footprints,
  Gauge,
  Hammer,
  Hand,
  Heart,
  Lock,
  type LucideIcon,
  Move,
  Package,
  Pickaxe,
  PlaneLanding,
  PlaneTakeoff,
  Radar,
  Radiation,
  RefreshCw,
  Rocket,
  RotateCw,
  Shield,
  ShieldPlus,
  Skull,
  Square,
  Swords,
  Syringe,
  Target,
  TowerControl,
  Trash2,
  Undo2,
  Unlock,
  Users,
  Waves,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { memo } from 'react';
import { MODELS } from '@/data/models';

/** Commands, abilities and research. The first entry whose name is part of the ID wins. */
const SYMBOLS: readonly (readonly [name: string, icon: LucideIcon])[] = [
  ['watch_tower', TowerControl],
  ['attack', Swords],
  ['move', Move],
  ['stop', Square],
  ['hold', Hand],
  ['patrol', RotateCw],
  ['gather', Pickaxe],
  ['mule', Pickaxe],
  ['auto_repair', RefreshCw],
  ['repair', Wrench],
  ['rally', Flag],
  ['demolish', Trash2],
  ['cancel', X],
  ['back', Undo2],
  ['liftoff', PlaneTakeoff],
  ['unload', ArrowUpFromLine],
  ['load', ArrowDownToLine],
  ['land', PlaneLanding],
  ['lower', ArrowDownToLine],
  ['raise', ArrowUpFromLine],
  ['open', DoorOpen],
  ['close', DoorClosed],
  ['unlock', Unlock],
  ['lock', Lock],
  ['auto_tracking', Target],
  ['psionic_storm', CloudLightning],
  ['storm_mastery', CloudLightning],
  ['restore_shields', ShieldPlus],
  ['overcharge', BatteryCharging],
  ['quicken', BatteryCharging],
  ['recall', Sparkles],
  ['phase_step', Sparkles],
  ['burrow', Shovel],
  ['detonate', Bomb],
  ['acid', Droplets],
  ['mend', Heart],
  ['adrenal', Gauge],
  ['claws', Bone],
  ['hide', Shield],
  ['wings', Feather],
  ['hulls', Rocket],
  ['engines', Gauge],
  ['stim', Syringe],
  ['heal', Heart],
  ['medical', Heart],
  ['uncloak', Eye],
  ['cloak', EyeOff],
  ['stealth', EyeOff],
  ['snipe', Crosshair],
  ['siege', Crosshair],
  ['bombardment', Target],
  ['nuke', Radiation],
  ['emp', Zap],
  ['cannon', Zap],
  ['yamato', Zap],
  ['reactor', Zap],
  ['grenade', Bomb],
  ['shells', Bomb],
  ['depth_charge', Bomb],
  ['flak', Bomb],
  ['payload', Bomb],
  ['missile', Rocket],
  ['jet_pack', Rocket],
  ['ship', Rocket],
  ['jump', ChevronsRight],
  ['boost', Gauge],
  ['afterburner', Gauge],
  ['scan', Radar],
  ['supply', Package],
  ['turret', Target],
  ['matrix', Ban],
  ['inferno', Flame],
  ['igniter', Flame],
  ['drill', Drill],
  ['submerge', Waves],
  ['beach', Waves],
  ['transform', RefreshCw],
  ['fighter', RefreshCw],
  ['assault', RefreshCw],
  ['auto', RefreshCw],
  ['shield', ShieldPlus],
  ['armor', Shield],
  ['weapon', Swords],
  ['infantry', Users],
  ['vehicle', Footprints],
  ['kill', Skull],
  ['combat', Swords],
  ['research', FlaskConical],
  ['build', Hammer],
  ['damage', Swords],
  ['range', Target],
  ['health', Heart],
  ['speed', Gauge],
  ['energy', Zap],
  ['detection', Radar],
];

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

/** A picture of a unit or building, or a symbol for something it can do. */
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
  const Symbol = SYMBOLS.find(([name]) => key.includes(name))?.[1] ?? CircleDot;
  // Lines need less room than pictures to look the same size
  return <Symbol className={`${className} scale-75`} strokeWidth={1.75} aria-hidden />;
});
