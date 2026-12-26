import * as THREE from 'three/webgpu';
import { debugAudio } from '@/utils/debugLogger';
import { audioConfig } from './audioConfig';
import { clamp } from '@/utils/math';

export type SoundCategory =
  'ui' | 'combat' | 'unit' | 'building' | 'ambient' | 'music' | 'voice' | 'alert';

/**
 * Priority levels for voice stealing (higher = more important)
 * Values loaded from sounds.config.json
 */
export enum SoundPriority {
  LOW = 0,
  NORMAL = 1,
  HIGH = 2,
  CRITICAL = 3,
}

export interface SoundConfig {
  id: string;
  /** Versions of the same sound, of which one is picked at random. */
  urls: readonly string[];
  category: SoundCategory;
  /** The race it belongs to, for sounds that other races do without. */
  race?: string;
  /** How far the pitch may stray, so that a hundred rifles do not sound like one. */
  pitch?: number;
  volume?: number;
  loop?: boolean;
  spatial?: boolean;
  maxInstances?: number;
  cooldown?: number;
  priority?: SoundPriority;
  maxDistance?: number;
  clusterRadius?: number;
}

interface PooledAudioSource {
  audio: THREE.PositionalAudio;
  inUse: boolean;
  soundId: string | null;
  priority: SoundPriority;
  startTime: number;
  position: THREE.Vector3;
}

interface SoundInstance {
  audio: THREE.Audio | HTMLAudioElement;
  startTime: number;
  priority: SoundPriority;
}

type VoiceKind = 'select' | 'move' | 'attack' | 'annoyed' | 'ready';

// Configuration constants
const PARALLEL_DOWNLOADS = 6;
/** Assumed for sounds that have not been loaded yet, in seconds. */
const TYPICAL_DURATION = 1.8;
const POOL_SIZE = 96;
const MAX_CONCURRENT_SOUNDS = 64;
/** Between what the player looks at, at 0, and the camera, at 1. */
const EAR_HEIGHT = 0.35;
/** Dozens of these play at once, where voices and alerts are alone. */
const BATTLEFIELD_VOLUME = 0.4;
const CLUSTER_TIME_WINDOW = 50;
const FIELD_VOLUME = 0.75;

const getFieldLine = (group: string, mood: string, index: number): string =>
  `field_${group}_${mood}_${index + 1}`;

/** Holds back the loudest moments, so that a hundred explosions do not distort. */
function createLimiter(context: AudioContext): DynamicsCompressorNode {
  return new DynamicsCompressorNode(context, {
    threshold: -12,
    knee: 4,
    ratio: 20,
    attack: 0.001,
    release: 0.15,
  });
}

/**
 * AudioManager - Fully data-driven sound effects system
 *
 * All sound definitions are loaded from public/audio/sounds.config.json.
 * Voice lines are loaded from public/audio/voices.config.json.
 *
 * To add new sounds:
 * 1. Drop audio files in the appropriate folder
 * 2. Add entries to sounds.config.json
 * 3. No code changes required
 */
class AudioManagerClass {
  private audioContext: AudioContext | null = null;
  private listener: THREE.AudioListener | null = null;
  private listenerPosition: THREE.Vector3 = new THREE.Vector3();
  /** By address, since sounds share files. */
  private loadedBuffers: Map<string, AudioBuffer> = new Map();
  private lastPicked: Map<string, string> = new Map();

  // Audio source pool for spatial sounds
  private audioPool: PooledAudioSource[] = [];
  private poolInitialized = false;

  // Active 2D sound instances
  private activeInstances: Map<string, SoundInstance[]> = new Map();

  // Cooldown and clustering tracking
  private lastPlayTimes: Map<string, number> = new Map();
  private spatialClusters: Map<string, { position: THREE.Vector3; time: number }[]> = new Map();

  // Current sound count for global budget
  private activeSoundCount = 0;

  // Event listeners for cleanup
  private resumeAudioHandler: (() => void) | null = null;
  private visibilityChangeHandler: (() => void) | null = null;

  // Volume controls per category
  private categoryVolumes: Record<SoundCategory, number> = {
    ui: 1,
    combat: 1,
    unit: 1,
    building: 1,
    ambient: 1,
    music: 0.5,
    voice: 1,
    alert: 1,
  };

  private masterVolume = 1;
  private muted = false;

  // Cached sound configs loaded from JSON
  private soundConfigs: Map<string, SoundConfig> = new Map();
  private configLoaded = false;

  // ============================================================================
  // INITIALIZATION
  // ============================================================================

  /**
   * Load sound configurations from JSON files
   */
  public async loadConfig(): Promise<void> {
    if (this.configLoaded) return;

    await audioConfig.load();

    // Build sound configs from the loaded JSON
    const soundsConfig = audioConfig.getSounds();
    this.soundConfigs.clear();

    for (const [category, categorySounds] of Object.entries(soundsConfig.sounds)) {
      for (const [soundId, soundDef] of Object.entries(categorySounds)) {
        const priorityValue = soundDef.priority
          ? audioConfig.getPriorityValue(soundDef.priority)
          : audioConfig.getPriorityValue(soundsConfig.defaults.priority);

        this.soundConfigs.set(soundId, {
          id: soundId,
          urls: typeof soundDef.url === 'string' ? [soundDef.url] : soundDef.url,
          race: soundDef.race,
          pitch: soundDef.pitch,
          category: category as SoundCategory,
          volume: soundDef.volume ?? soundsConfig.defaults.volume,
          loop: soundDef.loop ?? soundsConfig.defaults.loop,
          spatial: soundDef.spatial ?? soundsConfig.defaults.spatial,
          maxInstances: soundDef.maxInstances ?? soundsConfig.defaults.maxInstances,
          cooldown: soundDef.cooldown ?? soundsConfig.defaults.cooldown,
          priority: priorityValue,
          maxDistance: soundDef.maxDistance ?? soundsConfig.defaults.maxDistance,
          clusterRadius: soundDef.clusterRadius ?? soundsConfig.defaults.clusterRadius,
        });
      }
    }

    // Also load voice sounds from voices.config.json
    const voicesConfig = audioConfig.getVoices();
    const voicePriority = audioConfig.getPriorityValue(voicesConfig.defaults.priority);
    const voiceVolume = voicesConfig.defaults.volume;

    for (const [groupId, group] of Object.entries(voicesConfig.voiceGroups)) {
      const add = (id: string, file: string, volume: number): void => {
        this.soundConfigs.set(id, {
          id,
          urls: [`${group.basePath}/${file}`],
          category: 'voice',
          race: group.race,
          volume,
          priority: voicePriority,
        });
      };
      for (const kind of ['select', 'move', 'attack', 'annoyed'] as const) {
        group[kind].forEach((file, i) =>
          add(`voice_${groupId}_${kind}_${i + 1}`, file, voiceVolume)
        );
      }
      for (const [mood, files] of Object.entries(group.field ?? {})) {
        files?.forEach((file, i) => {
          const id = getFieldLine(groupId, mood, i);
          add(id, file, FIELD_VOLUME);
          this.soundConfigs.get(id)!.spatial = !group.hasRadio;
        });
      }
      // Arriving is worth hearing over the noise of battle
      if (group.ready) add(`voice_${groupId}_ready`, group.ready, voiceVolume + 0.1);
    }

    this.configLoaded = true;
    debugAudio.log(`AudioManager loaded ${this.soundConfigs.size} sound configs`);
  }

  /**
   * Get a sound config by ID
   */
  public getSoundConfig(soundId: string): SoundConfig | undefined {
    return this.soundConfigs.get(soundId);
  }

  /** The ids of what a group of voices can say. */
  public getVoiceLines(voiceGroupId: string): Record<VoiceKind, string[]> {
    const group = this.configLoaded ? audioConfig.getVoiceGroup(voiceGroupId) : undefined;
    const list = (kind: Exclude<VoiceKind, 'ready'>): string[] =>
      (group?.[kind] ?? []).map((_, i) => `voice_${voiceGroupId}_${kind}_${i + 1}`);
    return {
      select: list('select'),
      move: list('move'),
      attack: list('attack'),
      annoyed: list('annoyed'),
      ready: group?.ready ? [`voice_${voiceGroupId}_ready`] : [],
    };
  }

  /** What a group of voices shouts at somebody who fights next to them. */
  public getFieldLines(voiceGroupId: string, mood: string): string[] {
    const group = this.configLoaded ? audioConfig.getVoiceGroup(voiceGroupId) : undefined;
    return (group?.field?.[mood] ?? []).map((_, i) => getFieldLine(voiceGroupId, mood, i));
  }

  public hasRadio(voiceGroupId: string): boolean {
    return audioConfig.getVoiceGroup(voiceGroupId)?.hasRadio === true;
  }

  /**
   * Get biome ambient sound mapping from config
   */
  public getBiomeAmbient(): Record<string, string> {
    if (!this.configLoaded) return {};
    return audioConfig.getBiomeAmbient();
  }

  public async initialize(): Promise<void> {
    await this.loadConfig();
    this.listener = new THREE.AudioListener();
    this.audioContext = this.listener.context;
    this.listener.setFilter(createLimiter(this.audioContext));
    this.initializePool();

    // Resume audio context - handle both initial autoplay policy and subsequent suspensions
    // Browsers can suspend AudioContext when tabs go to background for power saving
    this.setupAudioContextResume();

    debugAudio.log(
      `AudioManager initialized with pool size: ${POOL_SIZE}, max concurrent: ${MAX_CONCURRENT_SOUNDS}`
    );
  }

  /**
   * Set up robust AudioContext resume handling.
   * Browsers suspend AudioContext for autoplay policy and can re-suspend when tabs go to background.
   * This ensures audio resumes when:
   * 1. Tab becomes visible again
   * 2. User interacts with the page (click/keydown)
   */
  private setupAudioContextResume(): void {
    if (!this.audioContext) return;

    // Try immediate resume (works if still within user gesture context)
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {
        // Silent catch - will rely on event listeners below
      });
    }

    // Visibility change handler - resume when tab becomes visible
    // This handles the case where browser suspends audio when tab goes to background
    this.visibilityChangeHandler = () => {
      if (!document.hidden && this.audioContext?.state === 'suspended') {
        this.audioContext.resume().catch(() => {
          // Silent catch - will try again on user interaction
        });
        debugAudio.log('Resumed AudioContext on visibility change');
      }
    };
    document.addEventListener('visibilitychange', this.visibilityChangeHandler);

    // User interaction handler - resume on click/keydown
    // Keep persistent (don't remove) to handle repeated suspensions
    this.resumeAudioHandler = () => {
      if (this.audioContext?.state === 'suspended') {
        this.audioContext.resume().catch(() => {
          // Silent catch
        });
        debugAudio.log('Resumed AudioContext on user interaction');
      }
    };
    document.addEventListener('click', this.resumeAudioHandler);
    document.addEventListener('keydown', this.resumeAudioHandler);
  }

  /**
   * Initialize the audio source pool for spatial sounds
   */
  private initializePool(): void {
    if (!this.listener || this.poolInitialized) return;

    for (let i = 0; i < POOL_SIZE; i++) {
      const audio = new THREE.PositionalAudio(this.listener);
      audio.setRefDistance(20);
      audio.setMaxDistance(200);
      audio.setDistanceModel('exponential');
      audio.setRolloffFactor(1.5);

      this.audioPool.push({
        audio,
        inUse: false,
        soundId: null,
        priority: SoundPriority.LOW,
        startTime: 0,
        position: new THREE.Vector3(),
      });
    }

    this.poolInitialized = true;
    debugAudio.log(`Audio pool initialized with ${POOL_SIZE} sources`);
  }

  /**
   * Call once per frame. The ear is closer to what the player looks at than the camera
   * is, so that battles are loud and what is far away is not.
   */
  public updateListener(camera: THREE.Camera, focus: THREE.Vector3): void {
    this.listenerPosition.lerpVectors(focus, camera.position, EAR_HEIGHT);
    if (!this.listener) return;
    this.listener.position.copy(this.listenerPosition);
    this.listener.quaternion.copy(camera.quaternion);
    this.listener.updateMatrixWorld();
  }

  // ============================================================================
  // PRELOADING
  // ============================================================================

  public async preload(soundIds: readonly string[]): Promise<void> {
    const audioLoader = new THREE.AudioLoader();
    const urls = new Set(soundIds.flatMap((id) => this.soundConfigs.get(id)?.urls ?? []));
    const queue = [...urls].filter((url) => !this.loadedBuffers.has(url));
    // A few at a time, since the match has already started
    const work = async (): Promise<void> => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        try {
          this.loadedBuffers.set(url, await audioLoader.loadAsync(url));
        } catch {
          debugAudio.warn(`Failed to load sound: ${url}`);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, work));
    debugAudio.log(`Preloaded ${this.loadedBuffers.size} sounds`);
  }

  /**
   * What a match between these races needs. Units only speak to their own player,
   * so nobody waits for the voices of the others.
   */
  public getPreloadSoundIds(races: ReadonlySet<string>, commanded: ReadonlySet<string>): string[] {
    const isNeeded = ({ category, race }: SoundConfig): boolean => {
      if (!race) return true;
      const isSpoken = category === 'voice' || category === 'alert';
      return (isSpoken ? commanded : races).has(race);
    };
    return [...this.soundConfigs.values()].filter(isNeeded).map(({ id }) => id);
  }

  /** One of the versions of a sound, but not the one that was heard last. */
  private pickUrl({ id, urls }: SoundConfig): string {
    if (urls.length === 1) return urls[0];
    const choices = urls.filter((url) => url !== this.lastPicked.get(id));
    const url = choices[Math.floor(Math.random() * choices.length)];
    this.lastPicked.set(id, url);
    return url;
  }

  private pickRate({ pitch = 0 }: SoundConfig): number {
    return 1 + (Math.random() * 2 - 1) * pitch;
  }

  // ============================================================================
  // 2D SOUND PLAYBACK
  // ============================================================================

  /** Returns how many seconds it lasts, or 0 when it is not played. */
  public play(soundId: string, volumeMultiplier = 1): number {
    if (this.muted) return 0;

    // Proactively try to resume suspended AudioContext
    // This ensures audio works even if visibility/interaction events haven't fired
    if (this.audioContext?.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    const config = this.soundConfigs.get(soundId);
    if (!config) {
      debugAudio.warn(`Unknown sound: ${soundId}`);
      return 0;
    }

    // Check cooldown
    if (!this.checkCooldown(soundId, config)) return 0;

    // Check global budget (except for critical sounds)
    if (
      config.priority !== SoundPriority.CRITICAL &&
      this.activeSoundCount >= MAX_CONCURRENT_SOUNDS
    ) {
      if (!this.stealLowestPrioritySound(config.priority ?? SoundPriority.NORMAL)) {
        return 0;
      }
    }

    // Check max instances for this sound
    const instances = this.activeInstances.get(soundId) || [];
    if (config.maxInstances && instances.length >= config.maxInstances) {
      this.stopOldestInstance(soundId, instances);
    }

    const url = this.pickUrl(config);
    const buffer = this.loadedBuffers.get(url);

    if (buffer && this.listener) {
      const sound = new THREE.Audio(this.listener);
      sound.setBuffer(buffer);
      sound.setVolume(this.getEffectiveVolume(config) * volumeMultiplier);
      sound.setLoop(config.loop || false);
      sound.setPlaybackRate(this.pickRate(config));

      const instance: SoundInstance = {
        audio: sound,
        startTime: Date.now(),
        priority: config.priority ?? SoundPriority.NORMAL,
      };

      instances.push(instance);
      this.activeInstances.set(soundId, instances);
      this.activeSoundCount++;

      if (!config.loop) {
        sound.onEnded = () => {
          THREE.Audio.prototype.onEnded.call(sound);
          const idx = instances.indexOf(instance);
          if (idx !== -1) {
            instances.splice(idx, 1);
            this.activeSoundCount--;
          }
        };
      }
      // Three.js holds on to whatever is there when it starts, and never looks again
      sound.play();
      return buffer.duration;
    }
    // Not loaded yet, so it plays straight from its file
    this.playFromUrl(soundId, url, config, volumeMultiplier);
    return TYPICAL_DURATION;
  }

  /**
   * Play sound directly from URL (when not preloaded)
   */
  private playFromUrl(
    soundId: string,
    url: string,
    config: SoundConfig,
    volumeMultiplier: number
  ): void {
    const audio = new Audio(url);
    audio.volume = clamp(this.getEffectiveVolume(config) * volumeMultiplier, 0, 1);
    audio.loop = config.loop || false;

    const instance: SoundInstance = {
      audio,
      startTime: Date.now(),
      priority: config.priority ?? SoundPriority.NORMAL,
    };

    const instances = this.activeInstances.get(soundId) || [];
    instances.push(instance);
    this.activeInstances.set(soundId, instances);
    this.activeSoundCount++;

    audio.play().catch(() => {
      // Silent fail for sounds that can't play
      const idx = instances.indexOf(instance);
      if (idx !== -1) {
        instances.splice(idx, 1);
        this.activeSoundCount--;
      }
    });

    if (!config.loop) {
      audio.addEventListener('ended', () => {
        const idx = instances.indexOf(instance);
        if (idx !== -1) {
          instances.splice(idx, 1);
          this.activeSoundCount--;
        }
      });
    }
  }

  // ============================================================================
  // 3D SPATIAL SOUND PLAYBACK
  // ============================================================================

  public playAt(soundId: string, position: THREE.Vector3, volumeMultiplier = 1): void {
    if (this.muted) return;

    // Proactively try to resume suspended AudioContext
    if (this.audioContext?.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    // Fall back to 2D audio if no listener (e.g., spectator mode or initialization issue)
    if (!this.listener) {
      this.play(soundId, volumeMultiplier);
      return;
    }

    const config = this.soundConfigs.get(soundId);
    if (!config) {
      debugAudio.warn(`Unknown sound: ${soundId}`);
      return;
    }

    if (!config.spatial) {
      this.play(soundId, volumeMultiplier);
      return;
    }

    // Distance culling
    const distance = position.distanceTo(this.listenerPosition);
    const maxDistance = config.maxDistance ?? 200;
    if (distance > maxDistance) {
      return;
    }

    // Check cooldown
    if (!this.checkCooldown(soundId, config)) return;

    const isPlayingIt = ({ inUse, soundId: id }: PooledAudioSource): boolean =>
      inUse && id === soundId;
    if (config.maxInstances && this.audioPool.filter(isPlayingIt).length >= config.maxInstances) {
      return;
    }

    // Spatial clustering
    if (config.clusterRadius && this.isClusteredSound(soundId, position, config.clusterRadius)) {
      return;
    }

    // Check global budget
    if (
      config.priority !== SoundPriority.CRITICAL &&
      this.activeSoundCount >= MAX_CONCURRENT_SOUNDS
    ) {
      if (!this.stealLowestPrioritySound(config.priority ?? SoundPriority.NORMAL)) {
        return;
      }
    }

    const buffer = this.loadedBuffers.get(this.pickUrl(config));
    if (!buffer) {
      this.play(soundId, volumeMultiplier);
      return;
    }

    const pooledSource = this.acquirePooledSource(
      soundId,
      config.priority ?? SoundPriority.NORMAL,
      position
    );
    if (!pooledSource) {
      return;
    }

    const sound = pooledSource.audio;
    sound.setBuffer(buffer);

    const distanceFactor = 1 - Math.min(distance / maxDistance, 1);
    const attenuatedVolume =
      this.getEffectiveVolume(config) *
      volumeMultiplier *
      BATTLEFIELD_VOLUME *
      (0.3 + 0.7 * distanceFactor);
    sound.setVolume(attenuatedVolume);

    sound.setLoop(config.loop || false);
    sound.setPlaybackRate(this.pickRate(config));
    if (!config.loop) {
      // Has to be there before it starts. Otherwise nobody hears that it is over, and each
      // sound falls silent for good after as many times as it may play at once
      sound.onEnded = () => {
        THREE.Audio.prototype.onEnded.call(sound);
        this.releasePooledSource(pooledSource);
        this.activeSoundCount--;
      };
    }
    sound.play();
    // The graphics card never sees it, so nobody else tells the panner where it is. That
    // only has an effect on what is already playing
    sound.position.copy(position);
    sound.updateMatrixWorld(true);

    this.activeSoundCount++;

    if (config.clusterRadius) {
      this.recordClusterPosition(soundId, position);
    }
  }

  // ============================================================================
  // POOL MANAGEMENT
  // ============================================================================

  private acquirePooledSource(
    soundId: string,
    priority: SoundPriority,
    position: THREE.Vector3
  ): PooledAudioSource | null {
    const occupy = (source: PooledAudioSource): PooledAudioSource => {
      source.inUse = true;
      source.soundId = soundId;
      source.priority = priority;
      source.startTime = Date.now();
      source.position.copy(position);
      return source;
    };
    const free = this.audioPool.find((source) => !source.inUse);
    if (free) return occupy(free);

    let lowestPrioritySource: PooledAudioSource | null = null;
    let lowestPriority = priority;
    let oldestTime = Date.now();

    for (const source of this.audioPool) {
      if (
        source.priority < lowestPriority ||
        (source.priority === lowestPriority && source.startTime < oldestTime)
      ) {
        lowestPriority = source.priority;
        oldestTime = source.startTime;
        lowestPrioritySource = source;
      }
    }

    if (lowestPrioritySource && lowestPriority < priority) {
      this.releasePooledSource(lowestPrioritySource);
      this.activeSoundCount--;
      return occupy(lowestPrioritySource);
    }

    return null;
  }

  private releasePooledSource(source: PooledAudioSource): void {
    source.inUse = false;
    source.soundId = null;
    source.priority = SoundPriority.LOW;
    if (source.audio.isPlaying) {
      source.audio.stop();
    }
  }

  // ============================================================================
  // SPATIAL CLUSTERING
  // ============================================================================

  private isClusteredSound(soundId: string, position: THREE.Vector3, radius: number): boolean {
    const clusters = this.spatialClusters.get(soundId);
    if (!clusters) return false;

    const now = Date.now();
    const validClusters = clusters.filter((c) => now - c.time < CLUSTER_TIME_WINDOW);
    this.spatialClusters.set(soundId, validClusters);

    for (const cluster of validClusters) {
      if (position.distanceTo(cluster.position) < radius) {
        return true;
      }
    }

    return false;
  }

  private recordClusterPosition(soundId: string, position: THREE.Vector3): void {
    let clusters = this.spatialClusters.get(soundId);
    if (!clusters) {
      clusters = [];
      this.spatialClusters.set(soundId, clusters);
    }

    clusters.push({
      position: position.clone(),
      time: Date.now(),
    });

    if (clusters.length > 50) {
      clusters.shift();
    }
  }

  // ============================================================================
  // VOICE STEALING & BUDGET MANAGEMENT
  // ============================================================================

  private stealLowestPrioritySound(requiredPriority: SoundPriority): boolean {
    for (const [soundId, instances] of this.activeInstances) {
      const config = this.soundConfigs.get(soundId);
      if (!config) continue;

      const instancePriority = config.priority ?? SoundPriority.NORMAL;
      if (instancePriority < requiredPriority && instances.length > 0) {
        this.stopOldestInstance(soundId, instances);
        return true;
      }
    }

    for (const source of this.audioPool) {
      if (source.inUse && source.priority < requiredPriority) {
        this.releasePooledSource(source);
        this.activeSoundCount--;
        return true;
      }
    }

    return false;
  }

  // ============================================================================
  // UTILITY METHODS
  // ============================================================================

  private checkCooldown(soundId: string, config: SoundConfig): boolean {
    if (!config.cooldown) return true;

    const lastPlay = this.lastPlayTimes.get(soundId) || 0;
    if (Date.now() - lastPlay < config.cooldown) return false;

    this.lastPlayTimes.set(soundId, Date.now());
    return true;
  }

  private stopOldestInstance(soundId: string, instances: SoundInstance[]): void {
    const oldest = instances.shift();
    if (oldest) {
      if (oldest.audio instanceof THREE.Audio) {
        oldest.audio.stop();
      } else if (oldest.audio instanceof HTMLAudioElement) {
        oldest.audio.pause();
        oldest.audio.currentTime = 0;
      }
      this.activeSoundCount--;
    }
  }

  /** Keeps a loop going, at this volume and pitch. Starts it if it does not play yet. */
  public sustain(soundId: string, volumeMultiplier: number, rate: number): void {
    const config = this.soundConfigs.get(soundId);
    const isLoaded = config && this.loadedBuffers.has(config.urls[0]);
    if (this.muted || !isLoaded) return;
    if (!this.activeInstances.get(soundId)?.length) this.play(soundId, volumeMultiplier);
    for (const { audio } of this.activeInstances.get(soundId) ?? []) {
      if (!(audio instanceof THREE.Audio)) continue;
      audio.setVolume(this.getEffectiveVolume(config) * volumeMultiplier);
      audio.setPlaybackRate(rate);
    }
  }

  public stop(soundId: string): void {
    const instances = this.activeInstances.get(soundId) || [];
    for (const instance of instances) {
      if (instance.audio instanceof THREE.Audio) {
        instance.audio.stop();
      } else if (instance.audio instanceof HTMLAudioElement) {
        instance.audio.pause();
        instance.audio.currentTime = 0;
      }
      this.activeSoundCount--;
    }
    this.activeInstances.delete(soundId);

    for (const source of this.audioPool) {
      if (source.inUse && source.soundId === soundId) {
        this.releasePooledSource(source);
        this.activeSoundCount--;
      }
    }
  }

  public stopCategory(category: SoundCategory): void {
    for (const [soundId, config] of this.soundConfigs) {
      if (config.category === category) {
        this.stop(soundId);
      }
    }
  }

  public stopAll(): void {
    for (const soundId of this.activeInstances.keys()) {
      this.stop(soundId);
    }
    for (const source of this.audioPool) {
      if (source.inUse) {
        this.releasePooledSource(source);
      }
    }
    this.activeSoundCount = 0;
  }

  // ============================================================================
  // VOLUME CONTROLS
  // ============================================================================

  public setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 1);
    this.updateAllVolumes();
  }

  public setCategoryVolume(category: SoundCategory, volume: number): void {
    this.categoryVolumes[category] = clamp(volume, 0, 1);
    this.updateAllVolumes();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopAll();
    }
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public getCategoryVolume(category: SoundCategory): number {
    return this.categoryVolumes[category];
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private getEffectiveVolume(config: SoundConfig): number {
    return (config.volume || 1) * this.categoryVolumes[config.category] * this.masterVolume;
  }

  private updateAllVolumes(): void {
    for (const [soundId, instances] of this.activeInstances) {
      const config = this.soundConfigs.get(soundId);
      if (!config) continue;

      const volume = this.getEffectiveVolume(config);
      for (const instance of instances) {
        if (instance.audio instanceof THREE.Audio) {
          instance.audio.setVolume(volume);
        } else if (instance.audio instanceof HTMLAudioElement) {
          instance.audio.volume = volume;
        }
      }
    }
  }

  // ============================================================================
  // STATISTICS
  // ============================================================================

  public getStats(): { activeSounds: number; poolUsed: number; poolTotal: number } {
    let poolUsed = 0;
    for (const source of this.audioPool) {
      if (source.inUse) poolUsed++;
    }

    return {
      activeSounds: this.activeSoundCount,
      poolUsed,
      poolTotal: POOL_SIZE,
    };
  }

  // ============================================================================
  // CLEANUP
  // ============================================================================

  public dispose(): void {
    this.stopAll();
    this.loadedBuffers.clear();
    this.activeInstances.clear();
    this.spatialClusters.clear();
    this.soundConfigs.clear();
    this.lastPicked.clear();
    this.configLoaded = false;

    for (const source of this.audioPool) {
      source.audio.disconnect();
    }
    this.audioPool = [];
    this.poolInitialized = false;

    if (this.listener) {
      this.listener.parent?.remove(this.listener);
      this.listener = null;
    }

    // Clean up event listeners
    if (this.visibilityChangeHandler) {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
      this.visibilityChangeHandler = null;
    }
    if (this.resumeAudioHandler) {
      document.removeEventListener('click', this.resumeAudioHandler);
      document.removeEventListener('keydown', this.resumeAudioHandler);
      this.resumeAudioHandler = null;
    }
  }
}

// Export singleton
export const AudioManager = new AudioManagerClass();
