import { Color } from 'three/webgpu';
import { getLocalPlayerId, isSpectatorMode } from '@/store/gameSetupStore';

const OWN = new Color(0x30d8ff);
const ENEMY = new Color(0xff3a2a);
const NEUTRAL = new Color(0xffd84a);
const HEALTHY = new Color(0x3be05a);
const HURT = new Color(0xffc02a);
const CRITICAL = new Color(0xff3020);
export const SHIELD_COLOR = new Color(0x40e0ff);
export const PROGRESS_COLOR = new Color(0x4ab4ff);
export const CONSTRUCTION_COLOR = new Color(0xffa030);

export function getHealthColor(share: number): Color {
  if (share > 0.6) return HEALTHY;
  return share > 0.3 ? HURT : CRITICAL;
}

export function getRingColor(ownerId: string | null): Color {
  if (ownerId === null) return NEUTRAL;
  return isSpectatorMode() || ownerId === getLocalPlayerId() ? OWN : ENEMY;
}

const _dim = new Color();

/** For what the mouse only points at. Valid until the next call. */
export const dim = (color: Color): Color => _dim.copy(color).multiplyScalar(0.45);

/** Plans, cloaked units and energy barriers. */
export const HOLOGRAM_COLOR = new Color().setRGB(0.12, 0.5, 1);
export const INVALID_COLOR = new Color().setRGB(1, 0.08, 0.05);
export const ORDER_COLOR = new Color(0x48ff9a);
export const ATTACK_ORDER_COLOR = new Color(0xff3a2a);
export const ATTACK_RANGE_COLOR = new Color(0xff4a3a);
export const VISION_RANGE_COLOR = new Color(0x58a8ff);
export const HELD_TOWER_COLOR = new Color(0x4ccfff);
export const IDLE_TOWER_COLOR = new Color(0x53606e);
