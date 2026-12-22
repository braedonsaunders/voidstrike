import * as Phaser from 'phaser';
import { debugAudio } from '@/utils/debugLogger';
import { BUILDING_DEFINITIONS } from '@/data/buildings/dominion';
import { EventBus } from '@/engine/core/EventBus';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { useGameSetupStore, isLocalPlayer } from '@/store/gameSetupStore';
import { useProjectionStore } from '@/store/projectionStore';
import { DamageNumberSystem } from '../systems/DamageNumberSystem';

/**
 * Flat graphics on top of the 3D view: alerts, order markers, damage numbers and
 * the countdown before a match.
 */

interface AlertMessage {
  text: string;
  color: number;
  x: number;
  y: number;
  createdAt: number;
  duration: number;
  graphics?: Phaser.GameObjects.Text;
}

interface AbilitySplash {
  x: number;
  y: number;
  abilityName: string;
  color: number;
  startTime: number;
  duration: number;
  container?: Phaser.GameObjects.Container;
}

interface AttackTargetIndicator {
  entityId: number;
  startTime: number;
  duration: number;
}

interface GroundClickIndicator {
  worldX: number;
  worldY: number;
  type: 'move' | 'attack';
  startTime: number;
  duration: number;
}

/** Lines at the top of the screen that alerts can take up. */
const ALERT_POSITIONS = [80, 124, 168, 212];

const COUNTDOWN_STEPS = ['3', '2', '1', 'GO'];

export class OverlayScene extends Phaser.Scene {
  private eventBus: EventBus | null = null;

  // Store unsubscribe functions for cleanup (EventBus.on returns unsubscribe fn)
  private eventUnsubscribers: Array<() => void> = [];
  private resizeHandler: (() => void) | null = null;

  // Alerts
  private alerts: AlertMessage[] = [];
  private alertContainer!: Phaser.GameObjects.Container;

  // Ability splashes
  private abilitySplashes: AbilitySplash[] = [];
  private splashContainer!: Phaser.GameObjects.Container;

  // Match start countdown
  private countdownActive = false;
  private hasMatchStarted = false;
  private countdownContainer: Phaser.GameObjects.Container | null = null;
  private countdownTimers: number[] = [];
  private countdownText: Phaser.GameObjects.Text | null = null;
  private countdownGlow: Phaser.GameObjects.Graphics | null = null;
  private countdownRingGraphics: Phaser.GameObjects.Graphics | null = null;

  // Attack target indicators (animated circles when right-clicking to attack)
  private attackTargetIndicators: AttackTargetIndicator[] = [];
  private attackTargetGraphics!: Phaser.GameObjects.Graphics;

  // Ground click indicators (visual feedback when clicking ground for move/attack commands)
  private groundClickIndicators: GroundClickIndicator[] = [];
  private groundClickGraphics!: Phaser.GameObjects.Graphics;

  // Effect systems
  private damageNumberSystem: DamageNumberSystem | null = null;

  constructor() {
    // Set active: false to prevent auto-start before eventBus is passed
    super({ key: 'OverlayScene', active: false });
  }

  // Check if we're in spectator mode (no human player)
  private isSpectator(): boolean {
    return useGameSetupStore.getState().isSpectator();
  }

  init(data: { eventBus: EventBus }): void {
    this.eventBus = data?.eventBus ?? null;
    if (!this.eventBus) {
      debugAudio.warn('[OverlayScene] init called without eventBus - scene will have limited functionality');
    } else {
      debugAudio.log('[OverlayScene] Initialized with eventBus');
    }
  }

  create(): void {
    debugAudio.log('[OverlayScene] create() called, eventBus:', this.eventBus ? 'present' : 'missing');

    // Attack target indicator graphics
    this.attackTargetGraphics = this.add.graphics();
    this.attackTargetGraphics.setDepth(35);

    // Ground click indicator graphics (move/attack commands)
    this.groundClickGraphics = this.add.graphics();
    this.groundClickGraphics.setDepth(36);

    // Ability splash container
    this.splashContainer = this.add.container(0, 0);
    this.splashContainer.setDepth(100);

    // Alert container (top of screen)
    this.alertContainer = this.add.container(0, 0);
    this.alertContainer.setDepth(200);

    this.setupEventListeners();

    // Initialize effect systems
    if (this.eventBus) {
      this.damageNumberSystem = new DamageNumberSystem(this, this.eventBus);
    }
  }

  /**
   * Set terrain height function for accurate damage number positioning
   */
  public setTerrainHeightFunction(fn: (x: number, z: number) => number): void {
    this.damageNumberSystem?.setTerrainHeightFunction(fn);
  }

  /**
   * Helper to register an event listener and track it for cleanup.
   * EventBus.on returns an unsubscribe function which we store.
   *
   * @param event - The event name to subscribe to
   * @param handler - Callback receiving the event data (typed per-call via generic)
   */
  private registerEvent<T = unknown>(event: string, handler: (data: T) => void): void {
    if (!this.eventBus) return;
    const unsubscribe = this.eventBus.on<T>(event, handler);
    this.eventUnsubscribers.push(unsubscribe);
  }

  private setupEventListeners(): void {
    if (!this.eventBus) {
      debugAudio.warn('[OverlayScene] setupEventListeners skipped - no eventBus');
      return;
    }
    debugAudio.log('[OverlayScene] Setting up event listeners');

    // Base under attack (only for local player)
    this.registerEvent('alert:underAttack', (data: { isBuilding?: boolean; playerId?: string }) => {
      // Skip in spectator mode or if not local player
      if (this.isSpectator()) return;
      if (data.playerId && !isLocalPlayer(data.playerId)) return;

      const target = data.isBuilding ? 'BASE IS' : 'FORCES ARE';
      this.showAlert(`YOUR ${target} UNDER ATTACK`, 0xff4444, 3000);
    });

    // Production complete notifications (only for local player)
    this.registerEvent('production:complete', (data: { unitName: string; buildingName?: string; playerId?: string }) => {
      // Skip in spectator mode or if not local player
      if (this.isSpectator()) return;
      if (data.playerId && !isLocalPlayer(data.playerId)) return;

      this.showAlert(`${data.unitName.toUpperCase()} READY`, 0x00ff88, 2000);
    });

    // Research complete (only for local player)
    this.registerEvent('research:complete', (data: { researchName: string; playerId?: string }) => {
      // Skip in spectator mode or if not local player
      if (this.isSpectator()) return;
      if (data.playerId && !isLocalPlayer(data.playerId)) return;

      this.showAlert(`RESEARCH COMPLETE: ${data.researchName.toUpperCase()}`, 0x00ffff, 3000);
    });

    // Building complete - only show for local player's buildings
    this.registerEvent('building:complete', (data: { buildingType: string; playerId?: string }) => {
      // Skip in spectator mode or if not local player
      if (this.isSpectator()) return;
      if (data.playerId && !isLocalPlayer(data.playerId)) return;

      const name = BUILDING_DEFINITIONS[data.buildingType]?.name ?? 'Building';
      this.showAlert(`${name.toUpperCase()} COMPLETE`, 0x88ff00, 2000);
    });

    // Resource warnings (only for human player)
    this.registerEvent('warning:lowMinerals', () => {
      // Skip in spectator mode
      if (this.isSpectator()) return;
      this.showAlert('NOT ENOUGH MINERALS', 0xffaa00, 1500);
    });

    this.registerEvent('warning:lowPlasma', () => {
      // Skip in spectator mode
      if (this.isSpectator()) return;
      this.showAlert('NOT ENOUGH PLASMA', 0x00ffaa, 1500);
    });

    this.registerEvent('warning:supplyBlocked', () => {
      // Skip in spectator mode
      if (this.isSpectator()) return;
      this.showAlert('SUPPLY BLOCKED', 0xff6600, 2000);
    });

    this.registerEvent('ability:nuke_incoming', () => {
      this.showAlert('NUCLEAR LAUNCH DETECTED', 0xff0000, 5000);
    });

    // Major ability used - show splash effect
    this.registerEvent('ability:major', (data: {
      abilityName: string;
      position: { x: number; y: number };
      color?: number;
    }) => {
      // Project world coordinates to screen space
      const projectionStore = useProjectionStore.getState();
      const screenPos = projectionStore.projectToScreen(data.position.x, data.position.y);
      this.addAbilitySplash(screenPos.x, screenPos.y, data.abilityName, data.color ?? 0xffffff);
      this.showAlert(data.abilityName.toUpperCase(), data.color ?? 0xffffff, 2000);
    });

    // Match start countdown
    this.registerEvent('game:countdown', () => {
      this.showMatchCountdown();
    });

    // Attack target indicator - shows animated circle when right-clicking to attack
    this.registerEvent('command:attack', (data: {
      entityIds?: number[];
      targetEntityId?: number;
      targetPosition?: { x: number; y: number };
      playerId?: string;
      queue?: boolean;
    }) => {
      // Only show indicator for local player's commands (not AI)
      if (data.playerId && !isLocalPlayer(data.playerId)) return;
      // Skip in spectator mode (would show all players' indicators)
      if (this.isSpectator()) return;
      // Only show indicator when attacking a specific target entity
      if (data.targetEntityId !== undefined) {
        this.addAttackTargetIndicator(data.targetEntityId);
      }
    });

    // Ground click indicator for move commands
    this.registerEvent('command:moveGround', (data: {
      targetPosition: { x: number; y: number };
      playerId?: string;
    }) => {
      // Only show indicator for local player's commands
      if (data.playerId && !isLocalPlayer(data.playerId)) return;
      if (this.isSpectator()) return;
      this.addGroundClickIndicator(data.targetPosition.x, data.targetPosition.y, 'move');
    });

    // Ground click indicator for attack-move commands (clicking ground in attack mode)
    this.registerEvent('command:attackGround', (data: {
      targetPosition: { x: number; y: number };
      playerId?: string;
    }) => {
      // Only show indicator for local player's commands
      if (data.playerId && !isLocalPlayer(data.playerId)) return;
      if (this.isSpectator()) return;
      this.addGroundClickIndicator(data.targetPosition.x, data.targetPosition.y, 'attack');
    });

    // UI error messages - show as alerts so user can see what went wrong
    this.registerEvent('ui:error', (data: { message: string; playerId?: string }) => {
      // Skip in spectator mode
      if (this.isSpectator()) return;
      // Only show errors from local player (skip AI player errors)
      if (data.playerId && !isLocalPlayer(data.playerId)) return;
      this.showAlert(data.message.toUpperCase(), 0xff4444, 2000);
    });

  }

  // Note: Range overlay methods removed - now handled by TSLGameOverlayManager

  /**
   * Count down to the start. Plain timers rather than scene timers, because those stop
   * while the tab is in the background.
   */
  public showMatchCountdown(): void {
    if (this.countdownActive) return;
    this.countdownActive = true;

    const screenWidth = this.scale.width;
    const screenHeight = this.scale.height;
    const centerX = screenWidth / 2;
    const centerY = screenHeight / 2;

    // Create container for countdown elements
    this.countdownContainer = this.add.container(centerX, centerY);
    this.countdownContainer.setDepth(400);

    // Ring graphics for subtle expanding effect
    this.countdownRingGraphics = this.add.graphics();
    this.countdownRingGraphics.setDepth(395);

    // Create reusable glow graphics
    this.countdownGlow = this.add.graphics();
    this.countdownContainer.add(this.countdownGlow);

    // Create countdown text 
    this.countdownText = this.add.text(0, 0, '', {
      fontSize: '80px',
      fontFamily: 'Orbitron, Arial, sans-serif',
      color: '#ffffff',
      stroke: '#000000',
      strokeThickness: 2,
    });
    this.countdownText.setOrigin(0.5, 0.5);
    this.countdownText.setAlpha(0);
    this.countdownContainer.add(this.countdownText);

    COUNTDOWN_STEPS.forEach((step, index) => {
      this.countdownTimers.push(
        window.setTimeout(() => this.showCountdownStep(step, centerX, centerY), index * 1000)
      );
    });
    this.countdownTimers.push(
      window.setTimeout(() => this.handleCountdownComplete(), COUNTDOWN_STEPS.length * 1000)
    );
  }

  private showCountdownStep(step: string, centerX: number, centerY: number): void {
    const isGo = step === 'GO';
    if (isGo) this.startMatch();

    if (!this.countdownText || !this.countdownGlow || !this.countdownContainer) return;

    this.countdownText.setText(step);
    this.countdownText.setFontSize(isGo ? 64 : 80);

    // Animate in the new number
    this.countdownText.setScale(0.7);
    this.countdownText.setAlpha(0);

    // Draw glow
    this.countdownGlow.clear();
    this.countdownGlow.fillStyle(0xffffff, 0.03);
    this.countdownGlow.fillCircle(0, 0, 80);
    this.countdownGlow.fillStyle(0xffffff, 0.02);
    this.countdownGlow.fillCircle(0, 0, 50);
    this.countdownGlow.setScale(0.5);
    this.countdownGlow.setAlpha(0);

    // Create expanding ring effect
    this.createCountdownRing(centerX, centerY);

    // Entrance animation
    this.tweens.add({
      targets: this.countdownText,
      scale: 1,
      alpha: 0.9,
      duration: 150,
      ease: 'Quad.easeOut',
    });

    this.tweens.add({
      targets: this.countdownGlow,
      scale: 1,
      alpha: 1,
      duration: 200,
      ease: 'Quad.easeOut',
    });

    // Exit animation (timed to match the 1-second per state)
    const holdDuration = isGo ? 350 : 650;
    this.time.delayedCall(holdDuration, () => {
      if (!this.countdownText || !this.countdownGlow) return;

      this.tweens.add({
        targets: this.countdownText,
        scale: 1.15,
        alpha: 0,
        duration: 200,
        ease: 'Quad.easeIn',
      });

      this.tweens.add({
        targets: this.countdownGlow,
        scale: 1.3,
        alpha: 0,
        duration: 250,
        ease: 'Quad.easeOut',
      });
    });
  }

  /**
   * Create a subtle expanding ring effect for countdown transitions
   */
  private createCountdownRing(centerX: number, centerY: number): void {
    if (!this.countdownRingGraphics) return;

    const startTime = Date.now();
    const duration = 400;

    const animateRing = () => {
      if (!this.countdownRingGraphics || !this.countdownActive) return;

      const elapsed = Date.now() - startTime;
      const progress = elapsed / duration;

      if (progress >= 1) {
        this.countdownRingGraphics.clear();
        return;
      }

      this.countdownRingGraphics.clear();
      const radius = 40 + 60 * this.easeOutQuart(progress);
      const alpha = (1 - progress) * 0.25;

      this.countdownRingGraphics.lineStyle(1.5, 0xffffff, alpha);
      this.countdownRingGraphics.strokeCircle(centerX, centerY, radius);

      requestAnimationFrame(animateRing);
    };

    animateRing();
  }

  private handleCountdownComplete(): void {
    this.cleanupCountdown();

    this.startMatch();
  }

  /** The match starts on "GO", or right away if the countdown was cut short. */
  private startMatch(): void {
    if (this.hasMatchStarted) return;
    this.hasMatchStarted = true;
    this.eventBus?.emit('game:countdownComplete', {});
  }

  /**
   * Cleanup countdown visual elements
   */
  private cleanupCountdown(): void {
    this.countdownActive = false;

    if (this.countdownRingGraphics) {
      this.countdownRingGraphics.destroy();
      this.countdownRingGraphics = null;
    }

    if (this.countdownContainer) {
      this.countdownContainer.destroy();
      this.countdownContainer = null;
    }

    this.countdownText = null;
    this.countdownGlow = null;
    for (const timer of this.countdownTimers) window.clearTimeout(timer);
    this.countdownTimers = [];
  }
  // Easing function for smooth animations
  private easeOutQuart(t: number): number {
    return 1 - Math.pow(1 - t, 4);
  }

  private showAlert(text: string, color: number, duration: number): void {
    // Saying the same thing twice at once helps nobody, and neither does a wall of text
    if (this.alerts.some((alert) => alert.text === text)) return;
    const yPosition = ALERT_POSITIONS.find((y) => this.alerts.every((alert) => alert.y !== y));
    if (yPosition === undefined) return;

    const screenWidth = this.scale.width;
    const colorHex = `#${color.toString(16).padStart(6, '0')}`;

    // Use device pixel ratio for crisp text on high-DPI displays
    const resolution = Math.min(window.devicePixelRatio || 1, 2);

    // Create container for the alert elements
    const alertContainer = this.add.container(screenWidth / 2, yPosition);
    alertContainer.setDepth(250);

    // Subtle glow/bloom layer behind text
    const glowText = this.add.text(0, 0, text, {
      fontSize: '22px',
      fontFamily: 'Orbitron, Arial Black, Arial, sans-serif',
      color: colorHex,
      stroke: colorHex,
      strokeThickness: 8,
      resolution,
    });
    glowText.setOrigin(0.5, 0.5);
    glowText.setAlpha(0.3);
    alertContainer.add(glowText);

    // Main alert text - crisp and readable
    const alertText = this.add.text(0, 0, text, {
      fontSize: '22px',
      fontFamily: 'Orbitron, Arial Black, Arial, sans-serif',
      color: colorHex,
      stroke: '#000000',
      strokeThickness: 4,
      shadow: {
        offsetX: 0,
        offsetY: 2,
        color: '#000000',
        blur: 6,
        fill: true,
      },
      resolution,
    });
    alertText.setOrigin(0.5, 0.5);
    alertContainer.add(alertText);

    // Decorative underline accent
    const textWidth = alertText.width;
    const underline = this.add.graphics();
    underline.lineStyle(2, color, 0.6);
    underline.lineBetween(-textWidth / 2, 14, textWidth / 2, 14);
    underline.setAlpha(0);
    alertContainer.add(underline);

    const alert: AlertMessage = {
      text,
      color,
      x: screenWidth / 2,
      y: yPosition,
      createdAt: Date.now(),
      duration,
      graphics: alertText,
    };

    this.alerts.push(alert);
    this.alertContainer.add(alertContainer);

    // Entrance animation: scale + alpha + slide
    alertContainer.setScale(0.8, 0.6);
    alertContainer.setAlpha(0);
    alertContainer.y = yPosition - 20;

    // Glow starts larger for bloom effect
    glowText.setScale(1.2);

    this.tweens.add({
      targets: alertContainer,
      scale: 1,
      alpha: 1,
      y: yPosition,
      duration: 200,
      ease: 'Back.easeOut',
    });

    // Glow settles to normal size
    this.tweens.add({
      targets: glowText,
      scale: 1,
      alpha: 0.25,
      duration: 300,
      ease: 'Quad.easeOut',
    });

    // Underline slides in from center
    this.tweens.add({
      targets: underline,
      alpha: 0.5,
      duration: 250,
      delay: 100,
      ease: 'Quad.easeOut',
    });

    // Exit animation: fade and slide up
    this.tweens.add({
      targets: alertContainer,
      alpha: 0,
      y: yPosition - 15,
      scale: 0.95,
      duration: 300,
      delay: duration - 300,
      ease: 'Quad.easeIn',
      onComplete: () => {
        alertContainer.destroy();
      },
    });
  }

  private addAbilitySplash(x: number, y: number, abilityName: string, color: number): void {
    const container = this.add.container(x, y);

    // Create burst effect
    const burst = this.add.graphics();
    burst.fillStyle(color, 0.8);

    // Draw starburst pattern
    const points = 8;
    const innerRadius = 20;
    const outerRadius = 60;

    for (let i = 0; i < points; i++) {
      const angle1 = (i / points) * Math.PI * 2;
      const angle2 = ((i + 0.5) / points) * Math.PI * 2;

      burst.beginPath();
      burst.moveTo(0, 0);
      burst.lineTo(Math.cos(angle1) * outerRadius, Math.sin(angle1) * outerRadius);
      burst.lineTo(Math.cos(angle2) * innerRadius, Math.sin(angle2) * innerRadius);
      burst.closePath();
      burst.fill();
    }

    container.add(burst);

    // Add ability name text
    const text = this.add.text(0, 0, abilityName.toUpperCase(), {
      fontSize: '18px',
      fontFamily: 'Arial Black',
      color: '#ffffff',
      stroke: '#000000',
      strokeThickness: 3,
    });
    text.setOrigin(0.5, 0.5);
    container.add(text);

    this.splashContainer.add(container);

    const splash: AbilitySplash = {
      x, y,
      abilityName,
      color,
      startTime: Date.now(),
      duration: 500,
      container,
    };

    this.abilitySplashes.push(splash);

    // Animate
    container.setScale(0);
    container.setAlpha(0);
    this.tweens.add({
      targets: container,
      scale: 1.5,
      alpha: 1,
      duration: 100,
      ease: 'Back.easeOut',
      onComplete: () => {
        this.tweens.add({
          targets: container,
          scale: 2,
          alpha: 0,
          duration: 400,
          ease: 'Quad.easeOut',
        });
      },
    });
  }

  update(): void {
    const now = Date.now();
    this.cleanupAlerts(now);
    this.cleanupSplashes(now);
    this.updateAttackTargetIndicators(now);
    this.updateGroundClickIndicators(now);
    this.damageNumberSystem?.update();
  }

  private cleanupAlerts(now: number): void {
    for (let i = this.alerts.length - 1; i >= 0; i--) {
      const alert = this.alerts[i];
      const age = now - alert.createdAt;

      if (age > alert.duration) {
        if (alert.graphics) {
          alert.graphics.destroy();
        }
        this.alerts.splice(i, 1);
      }
    }
  }

  private cleanupSplashes(now: number): void {
    for (let i = this.abilitySplashes.length - 1; i >= 0; i--) {
      const splash = this.abilitySplashes[i];
      const age = now - splash.startTime;

      if (age > splash.duration) {
        if (splash.container) {
          splash.container.destroy();
        }
        this.abilitySplashes.splice(i, 1);
      }
    }
  }

  /**
   * Add an attack target indicator for the specified entity
   * Shows an animated red circle under the target
   */
  private addAttackTargetIndicator(entityId: number): void {
    // Remove any existing indicator for this entity
    this.attackTargetIndicators = this.attackTargetIndicators.filter(
      (indicator) => indicator.entityId !== entityId
    );

    // Add new indicator
    this.attackTargetIndicators.push({
      entityId,
      startTime: Date.now(),
      duration: 600, // 600ms animation
    });
  }

  /**
   * Update and draw attack target indicators
   * Draws animated expanding/fading circles at target positions
   */
  private updateAttackTargetIndicators(now: number): void {
    this.attackTargetGraphics.clear();

    const projectionStore = useProjectionStore.getState();

    // Process indicators in reverse to safely remove expired ones
    for (let i = this.attackTargetIndicators.length - 1; i >= 0; i--) {
      const indicator = this.attackTargetIndicators[i];
      const elapsed = now - indicator.startTime;
      const progress = elapsed / indicator.duration;

      // Remove expired indicators
      if (progress >= 1) {
        this.attackTargetIndicators.splice(i, 1);
        continue;
      }

      // Get entity position from RenderStateWorldAdapter (has entity data from worker)
      const worldAdapter = RenderStateWorldAdapter.getInstance();
      if (!worldAdapter) continue;

      let entityPos: { x: number; y: number } | null = null;
      const entity = worldAdapter.getEntity(indicator.entityId);
      if (entity) {
        const transform = entity.get<{ x: number; y: number }>('Transform');
        if (transform) {
          entityPos = { x: transform.x, y: transform.y };
        }
      }

      if (!entityPos) {
        // Entity no longer exists, remove indicator
        this.attackTargetIndicators.splice(i, 1);
        continue;
      }

      // Project world position to screen
      const screenPos = projectionStore.projectToScreen(entityPos.x, entityPos.y);

      // Draw animated indicator - multiple rings that expand and fade
      const baseRadius = 25;
      const maxRadius = 50;

      // Ring 1: Primary expanding ring
      const ring1Progress = Math.min(1, progress * 1.5);
      const ring1Radius = baseRadius + (maxRadius - baseRadius) * ring1Progress;
      const ring1Alpha = (1 - ring1Progress) * 0.8;

      if (ring1Alpha > 0.01) {
        this.attackTargetGraphics.lineStyle(3, 0xff3333, ring1Alpha);
        this.attackTargetGraphics.strokeCircle(screenPos.x, screenPos.y, ring1Radius);
      }

      // Ring 2: Secondary ring (delayed)
      if (progress > 0.15) {
        const ring2Progress = Math.min(1, (progress - 0.15) * 1.8);
        const ring2Radius = baseRadius * 0.7 + (maxRadius * 0.8 - baseRadius * 0.7) * ring2Progress;
        const ring2Alpha = (1 - ring2Progress) * 0.5;

        if (ring2Alpha > 0.01) {
          this.attackTargetGraphics.lineStyle(2, 0xff6666, ring2Alpha);
          this.attackTargetGraphics.strokeCircle(screenPos.x, screenPos.y, ring2Radius);
        }
      }

      // Inner fill pulse (quick flash at start)
      if (progress < 0.3) {
        const fillProgress = progress / 0.3;
        const fillAlpha = (1 - fillProgress) * 0.25;
        this.attackTargetGraphics.fillStyle(0xff0000, fillAlpha);
        this.attackTargetGraphics.fillCircle(screenPos.x, screenPos.y, baseRadius * (1 - fillProgress * 0.3));
      }

      // Crosshair lines (X pattern) that fade
      if (progress < 0.5) {
        const lineProgress = progress / 0.5;
        const lineAlpha = (1 - lineProgress) * 0.6;
        const lineLength = 15 + 10 * lineProgress;

        this.attackTargetGraphics.lineStyle(2, 0xff4444, lineAlpha);

        // Diagonal lines forming X
        const offset = baseRadius * 0.5 + lineLength * lineProgress;
        this.attackTargetGraphics.lineBetween(
          screenPos.x - offset, screenPos.y - offset,
          screenPos.x - offset + lineLength, screenPos.y - offset + lineLength
        );
        this.attackTargetGraphics.lineBetween(
          screenPos.x + offset, screenPos.y - offset,
          screenPos.x + offset - lineLength, screenPos.y - offset + lineLength
        );
        this.attackTargetGraphics.lineBetween(
          screenPos.x - offset, screenPos.y + offset,
          screenPos.x - offset + lineLength, screenPos.y + offset - lineLength
        );
        this.attackTargetGraphics.lineBetween(
          screenPos.x + offset, screenPos.y + offset,
          screenPos.x + offset - lineLength, screenPos.y + offset - lineLength
        );
      }
    }
  }

  /**
   * Add a ground click indicator at the specified world position
   * Shows visual feedback when clicking ground for move or attack commands
   */
  private addGroundClickIndicator(worldX: number, worldY: number, type: 'move' | 'attack'): void {
    this.groundClickIndicators.push({
      worldX,
      worldY,
      type,
      startTime: Date.now(),
      duration: 500,
    });
  }

  /**
   * Update and draw ground click indicators
   * Move: Green expanding ring with chevron arrows pointing inward
   * Attack: Red expanding ring with crosshair pattern
   */
  private updateGroundClickIndicators(now: number): void {
    this.groundClickGraphics.clear();

    const projectionStore = useProjectionStore.getState();

    for (let i = this.groundClickIndicators.length - 1; i >= 0; i--) {
      const indicator = this.groundClickIndicators[i];
      const elapsed = now - indicator.startTime;
      const progress = elapsed / indicator.duration;

      if (progress >= 1) {
        this.groundClickIndicators.splice(i, 1);
        continue;
      }

      // Project world position to screen
      const screenPos = projectionStore.projectToScreen(indicator.worldX, indicator.worldY);

      if (indicator.type === 'move') {
        this.drawMoveIndicator(screenPos.x, screenPos.y, progress);
      } else {
        this.drawAttackGroundIndicator(screenPos.x, screenPos.y, progress);
      }
    }
  }

  /**
   * Draw move command indicator - green ring with inward-pointing chevrons
   */
  private drawMoveIndicator(x: number, y: number, progress: number): void {
    const baseRadius = 20;
    const maxRadius = 40;

    // Primary expanding ring
    const ringProgress = Math.min(1, progress * 1.5);
    const ringRadius = baseRadius + (maxRadius - baseRadius) * ringProgress;
    const ringAlpha = (1 - ringProgress) * 0.8;

    if (ringAlpha > 0.01) {
      this.groundClickGraphics.lineStyle(2.5, 0x00ff66, ringAlpha);
      this.groundClickGraphics.strokeCircle(x, y, ringRadius);
    }

    // Secondary ring (delayed)
    if (progress > 0.1) {
      const ring2Progress = Math.min(1, (progress - 0.1) * 1.6);
      const ring2Radius = baseRadius * 0.6 + (maxRadius * 0.7 - baseRadius * 0.6) * ring2Progress;
      const ring2Alpha = (1 - ring2Progress) * 0.5;

      if (ring2Alpha > 0.01) {
        this.groundClickGraphics.lineStyle(1.5, 0x44ff88, ring2Alpha);
        this.groundClickGraphics.strokeCircle(x, y, ring2Radius);
      }
    }

    // Center dot that pulses
    if (progress < 0.6) {
      const dotProgress = progress / 0.6;
      const dotAlpha = (1 - dotProgress) * 0.6;
      const dotRadius = 4 + 2 * dotProgress;
      this.groundClickGraphics.fillStyle(0x00ff66, dotAlpha);
      this.groundClickGraphics.fillCircle(x, y, dotRadius);
    }

    // Inward-pointing chevrons (4 directions)
    if (progress < 0.5) {
      const chevronProgress = progress / 0.5;
      const chevronAlpha = (1 - chevronProgress) * 0.7;
      const chevronDist = baseRadius + 8 - 6 * chevronProgress;
      const chevronSize = 6;

      this.groundClickGraphics.lineStyle(2, 0x00ff66, chevronAlpha);

      // Draw 4 chevrons pointing inward
      const directions = [
        { angle: 0, dx: 1, dy: 0 },       // Right
        { angle: Math.PI / 2, dx: 0, dy: 1 },   // Down
        { angle: Math.PI, dx: -1, dy: 0 },      // Left
        { angle: -Math.PI / 2, dx: 0, dy: -1 }, // Up
      ];

      for (const dir of directions) {
        const cx = x + dir.dx * chevronDist;
        const cy = y + dir.dy * chevronDist;

        // Chevron pointing toward center
        const perpX = -dir.dy;
        const perpY = dir.dx;

        this.groundClickGraphics.lineBetween(
          cx + perpX * chevronSize - dir.dx * chevronSize,
          cy + perpY * chevronSize - dir.dy * chevronSize,
          cx,
          cy
        );
        this.groundClickGraphics.lineBetween(
          cx - perpX * chevronSize - dir.dx * chevronSize,
          cy - perpY * chevronSize - dir.dy * chevronSize,
          cx,
          cy
        );
      }
    }
  }

  /**
   * Draw attack-ground command indicator - red ring with X crosshair
   */
  private drawAttackGroundIndicator(x: number, y: number, progress: number): void {
    const baseRadius = 22;
    const maxRadius = 45;

    // Primary expanding ring
    const ringProgress = Math.min(1, progress * 1.5);
    const ringRadius = baseRadius + (maxRadius - baseRadius) * ringProgress;
    const ringAlpha = (1 - ringProgress) * 0.8;

    if (ringAlpha > 0.01) {
      this.groundClickGraphics.lineStyle(2.5, 0xff4444, ringAlpha);
      this.groundClickGraphics.strokeCircle(x, y, ringRadius);
    }

    // Secondary ring
    if (progress > 0.12) {
      const ring2Progress = Math.min(1, (progress - 0.12) * 1.7);
      const ring2Radius = baseRadius * 0.65 + (maxRadius * 0.75 - baseRadius * 0.65) * ring2Progress;
      const ring2Alpha = (1 - ring2Progress) * 0.5;

      if (ring2Alpha > 0.01) {
        this.groundClickGraphics.lineStyle(1.5, 0xff6666, ring2Alpha);
        this.groundClickGraphics.strokeCircle(x, y, ring2Radius);
      }
    }

    // Inner fill flash
    if (progress < 0.25) {
      const fillProgress = progress / 0.25;
      const fillAlpha = (1 - fillProgress) * 0.2;
      this.groundClickGraphics.fillStyle(0xff0000, fillAlpha);
      this.groundClickGraphics.fillCircle(x, y, baseRadius * (1 - fillProgress * 0.2));
    }

    // X crosshair pattern
    if (progress < 0.55) {
      const xProgress = progress / 0.55;
      const xAlpha = (1 - xProgress) * 0.7;
      const xSize = 10 + 5 * xProgress;
      const xOffset = baseRadius * 0.4;

      this.groundClickGraphics.lineStyle(2, 0xff4444, xAlpha);

      // Draw X pattern
      this.groundClickGraphics.lineBetween(
        x - xOffset - xSize * 0.5, y - xOffset - xSize * 0.5,
        x - xOffset + xSize * 0.5, y - xOffset + xSize * 0.5
      );
      this.groundClickGraphics.lineBetween(
        x + xOffset - xSize * 0.5, y - xOffset + xSize * 0.5,
        x + xOffset + xSize * 0.5, y - xOffset - xSize * 0.5
      );
      this.groundClickGraphics.lineBetween(
        x - xOffset - xSize * 0.5, y + xOffset + xSize * 0.5,
        x - xOffset + xSize * 0.5, y + xOffset - xSize * 0.5
      );
      this.groundClickGraphics.lineBetween(
        x + xOffset - xSize * 0.5, y + xOffset - xSize * 0.5,
        x + xOffset + xSize * 0.5, y + xOffset + xSize * 0.5
      );
    }
  }

  // Note: Attack range, vision range, and resource overlay methods have been removed.
  // These are now handled by TSLGameOverlayManager in the WebGPU renderer.

  destroy(): void {
    // Clean up all EventBus listeners to prevent memory leaks
    for (const unsubscribe of this.eventUnsubscribers) {
      unsubscribe();
    }
    this.eventUnsubscribers = [];

    // Clean up Phaser scale resize listener
    if (this.resizeHandler) {
      this.scale.off('resize', this.resizeHandler);
      this.resizeHandler = null;
    }

    // Clean up all graphics and containers
    this.alertContainer?.destroy();
    this.splashContainer?.destroy();
    this.cleanupCountdown();
    this.attackTargetGraphics?.destroy();
    this.groundClickGraphics?.destroy();

    for (const alert of this.alerts) {
      alert.graphics?.destroy();
    }
    for (const splash of this.abilitySplashes) {
      splash.container?.destroy();
    }

    this.alerts = [];
    this.abilitySplashes = [];
    this.attackTargetIndicators = [];
    this.groundClickIndicators = [];
    this.countdownContainer = null;

    // Dispose effect systems
    this.damageNumberSystem?.dispose();
    this.damageNumberSystem = null;
  }
}
