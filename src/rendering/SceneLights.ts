import * as THREE from 'three/webgpu';

export interface Lamp {
  position: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  /** How far the light reaches, in meters. */
  distance: number;
  /** Pulses per second, and how much brightness they take away or add. */
  pulseSpeed?: number;
  pulseAmplitude?: number;
}

interface Flash {
  position: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
  duration: number;
  age: number;
}

/** Lamps closer to the camera's focus than this shine fully, farther ones fade out. */
const LAMP_FULL_DISTANCE = 45;
const LAMP_FADE_DISTANCE = 75;
/** Lamps are chosen again when the view has moved this far. */
const RESELECT_DISTANCE = 4;

/**
 * SceneLights - The point lights of a match.
 *
 * Lamps are crystals and other scenery that glow for the whole match. Flashes
 * are explosions, muzzle flashes and energy weapons. They share a fixed number
 * of lights: flashes come first, and lamps near the middle of the view get the
 * rest.
 */
export class SceneLights {
  private readonly lamps: Lamp[] = [];
  private readonly flashes: Flash[] = [];
  private lights: THREE.PointLight[] = [];
  private nearestLamps: { lamp: Lamp; strength: number }[] = [];
  private readonly selectedAt = new THREE.Vector2(Infinity, Infinity);
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    maxLights: number
  ) {
    this.setMaxLights(maxLights);
  }

  public setMaxLights(count: number): void {
    // The oldest ones first. Each flash that is left needs a light of its own
    this.flashes.splice(0, Math.max(0, this.flashes.length - count));
    while (this.lights.length > count) {
      const light = this.lights.pop()!;
      this.scene.remove(light);
      light.dispose();
    }
    while (this.lights.length < count) {
      const light = new THREE.PointLight(0xffffff, 0, 10, 2);
      // Far below the map until something needs it
      light.position.y = -1000;
      this.lights.push(light);
      this.scene.add(light);
    }
    this.selectedAt.set(Infinity, Infinity);
  }

  public addLamp(lamp: Lamp): void {
    this.lamps.push(lamp);
    this.selectedAt.set(Infinity, Infinity);
  }

  public flash(
    position: THREE.Vector3,
    color: THREE.ColorRepresentation,
    intensity: number,
    distance: number,
    durationSeconds: number
  ): void {
    if (this.lights.length === 0) return;
    // The oldest flash is the darkest by now
    if (this.flashes.length >= this.lights.length) this.flashes.shift();
    this.flashes.push({
      position: position.clone(),
      color: new THREE.Color(color),
      intensity,
      distance,
      duration: durationSeconds,
      age: 0,
    });
  }

  /** `focus` is the point on the ground that the camera looks at. */
  public update(deltaSeconds: number, focus: THREE.Vector3): void {
    this.time += deltaSeconds;
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const flash = this.flashes[i];
      flash.age += deltaSeconds;
      if (flash.age >= flash.duration) this.flashes.splice(i, 1);
    }
    if (this.selectedAt.distanceTo(new THREE.Vector2(focus.x, focus.z)) > RESELECT_DISTANCE) {
      this.selectLamps(focus);
    }

    let used = 0;
    for (const { position, color, intensity, distance, duration, age } of this.flashes) {
      const remaining = 1 - age / duration;
      this.setLight(used++, position, color, intensity * remaining * remaining, distance);
    }
    for (const { lamp, strength } of this.nearestLamps) {
      if (used >= this.lights.length) break;
      const { position, color, intensity, distance, pulseSpeed = 0, pulseAmplitude = 0 } = lamp;
      const pulse = 1 + Math.sin(this.time * pulseSpeed * Math.PI * 2) * pulseAmplitude;
      this.setLight(used++, position, color, intensity * strength * pulse, distance);
    }
    for (; used < this.lights.length; used++) this.lights[used].intensity = 0;
  }

  private selectLamps(focus: THREE.Vector3): void {
    this.selectedAt.set(focus.x, focus.z);
    this.nearestLamps = this.lamps
      .map((lamp) => ({
        lamp,
        away: Math.hypot(lamp.position.x - focus.x, lamp.position.z - focus.z),
      }))
      .filter(({ away }) => away < LAMP_FADE_DISTANCE)
      .sort((a, b) => a.away - b.away)
      .slice(0, this.lights.length)
      .map(({ lamp, away }) => ({
        lamp,
        strength: 1 - THREE.MathUtils.smoothstep(away, LAMP_FULL_DISTANCE, LAMP_FADE_DISTANCE),
      }));
  }

  private setLight(
    index: number,
    position: THREE.Vector3,
    color: THREE.Color,
    intensity: number,
    distance: number
  ): void {
    const light = this.lights[index];
    light.position.copy(position);
    light.color.copy(color);
    light.intensity = intensity;
    light.distance = distance;
  }

  public dispose(): void {
    this.setMaxLights(0);
    this.lamps.length = 0;
    this.flashes.length = 0;
  }
}
