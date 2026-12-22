import { System } from '../ecs/System';
import type { IGameInstance } from '../core/IGameInstance';
import { Building } from '../components/Building';
import { Health } from '../components/Health';
import { Selectable } from '../components/Selectable';
import { Unit } from '../components/Unit';
import { Transform } from '../components/Transform';

export interface PlayerStats {
  playerId: string;
  unitsProduced: number;
  unitsLost: number;
  unitsKilled: number;
  buildingsConstructed: number;
  buildingsLost: number;
  buildingsDestroyed: number;
  resourcesGathered: { minerals: number; plasma: number };
  apm: number; // Actions per minute
  actionCount: number;
}

export type GameEndReason = 'elimination' | 'surrender';

export interface VictoryEvent {
  winner: string;
  /** Everyone on the winning side. */
  winningPlayers: string[];
  loser: string;
  reason: GameEndReason;
  duration: number;
  stats: Record<string, PlayerStats>;
}

export interface PlayerEliminatedEvent {
  playerId: string;
  reason: GameEndReason;
  duration: number;
  /** No opponents are left, so the match ends as well. */
  gameOver: boolean;
  stats: Record<string, PlayerStats>;
}

export interface GameResult {
  winner: string | null;
  loser: string | null;
  reason: GameEndReason;
  duration: number; // in seconds
  stats: Map<string, PlayerStats>;
}

export class GameStateSystem extends System {
  public readonly name = 'GameStateSystem';
  // Priority is set by SystemRegistry based on dependencies (runs late, after gameplay systems)

  private readonly playerStats = new Map<string, PlayerStats>();
  private readonly eliminatedPlayers = new Set<string>();
  private readonly surrenderedPlayers = new Set<string>();
  private isGameOver = false;
  private gameResult: GameResult | null = null;
  private lastVictoryCheck = 0;
  private readonly victoryCheckInterval = 1; // Seconds

  constructor(game: IGameInstance) {
    super(game);
    this.setupEventListeners();
  }

  private statsFor(playerId: string): PlayerStats {
    let stats = this.playerStats.get(playerId);
    if (!stats) {
      stats = {
        playerId,
        unitsProduced: 0,
        unitsLost: 0,
        unitsKilled: 0,
        buildingsConstructed: 0,
        buildingsLost: 0,
        buildingsDestroyed: 0,
        resourcesGathered: { minerals: 0, plasma: 0 },
        apm: 0,
        actionCount: 0,
      };
      this.playerStats.set(playerId, stats);
    }
    return stats;
  }

  private setupEventListeners(): void {
    // Track unit production
    this.game.eventBus.on('unit:spawned', (data: { playerId: string }) => {
      const stats = this.statsFor(data.playerId);
      stats.unitsProduced++;
    });

    // Track unit deaths
    this.game.eventBus.on('unit:died', (data: { playerId: string; killedBy?: string | null }) => {
      const stats = this.statsFor(data.playerId);
      stats.unitsLost++;

      if (data.killedBy) {
        const killerStats = this.statsFor(data.killedBy);
        killerStats.unitsKilled++;
      }
    });

    // Track building construction
    this.game.eventBus.on('building:complete', (data: { playerId: string }) => {
      const stats = this.statsFor(data.playerId);
      stats.buildingsConstructed++;
    });

    // Track building destruction
    this.game.eventBus.on(
      'building:destroyed',
      (data: { playerId: string; destroyedBy?: string | null }) => {
        const stats = this.statsFor(data.playerId);
        stats.buildingsLost++;

        if (data.destroyedBy) {
          const destroyerStats = this.statsFor(data.destroyedBy);
          destroyerStats.buildingsDestroyed++;
        }
      }
    );

    // Track resources gathered
    this.game.eventBus.on(
      'resource:delivered',
      (data: { playerId: string; minerals?: number; plasma?: number }) => {
        const stats = this.statsFor(data.playerId);
        if (stats) {
          stats.resourcesGathered.minerals += data.minerals || 0;
          stats.resourcesGathered.plasma += data.plasma || 0;
        }
      }
    );

    // Track player actions (for APM)
    this.game.eventBus.on('command:received', (data: { playerId: string }) => {
      const stats = this.statsFor(data.playerId);
      stats.actionCount++;
    });

    // Handle surrender
    this.game.eventBus.on('player:surrender', (data: { playerId: string }) => {
      this.handleSurrender(data.playerId);
    });
  }

  public update(_deltaTime: number): void {
    if (this.isGameOver) return;

    const gameTime = this.game.getGameTime();

    // Update APM calculations
    this.updateAPM(gameTime);

    // Check victory conditions periodically
    if (gameTime - this.lastVictoryCheck >= this.victoryCheckInterval) {
      this.lastVictoryCheck = gameTime;
      this.checkVictoryConditions();
    }
  }

  private updateAPM(gameTime: number): void {
    if (gameTime <= 0) return;

    const minutes = gameTime / 60;
    for (const stats of this.playerStats.values()) {
      stats.apm = Math.round(stats.actionCount / Math.max(minutes, 1));
    }
  }

  /**
   * Players who still have a completed building.
   */
  private getActivePlayers(): Set<string> {
    const active = new Set<string>();
    for (const entity of this.world.getEntitiesWith('Building', 'Selectable', 'Health')) {
      const { playerId } = entity.get<Selectable>('Selectable')!;
      if (this.surrenderedPlayers.has(playerId)) continue;
      if (entity.get<Health>('Health')!.isDead()) continue;
      // Blueprints do not keep a player alive; flying buildings do
      if (entity.get<Building>('Building')!.isOperational()) active.add(playerId);
    }
    return active;
  }

  /** Allied players share a key. Players without a team stand alone. */
  private getAllianceKey(playerId: string): string {
    const team = this.game.getPlayerTeam(playerId);
    return team === 0 ? playerId : `team${team}`;
  }

  /**
   * End the match once a single alliance remains.
   *
   * Participants come from the match setup rather than from living entities:
   * an eliminated player has none left and would otherwise be forgotten.
   */
  private checkVictoryConditions(): void {
    if (!this.game.config.victoryConditions) return;

    const participants = this.game.getPlayerIds();
    if (participants.length < 2) return;

    const active = this.getActivePlayers();
    const alliances = new Set([...active].map((playerId) => this.getAllianceKey(playerId)));

    for (const playerId of participants) {
      if (active.has(playerId) || this.eliminatedPlayers.has(playerId)) continue;
      this.eliminatedPlayers.add(playerId);
      this.game.eventBus.emit('game:playerEliminated', {
        playerId,
        reason: this.surrenderedPlayers.has(playerId) ? 'surrender' : 'elimination',
        duration: this.game.getGameTime(),
        gameOver: alliances.size <= 1,
        stats: Object.fromEntries(this.playerStats),
      });
    }

    // Everyone on one team from the start is a sandbox game with no opponent
    const initialAlliances = new Set(participants.map((id) => this.getAllianceKey(id)));
    if (initialAlliances.size < 2) return;

    if (alliances.size === 1) {
      const [winner] = active;
      const loser = participants.find(
        (id) => this.getAllianceKey(id) !== this.getAllianceKey(winner)
      )!;
      this.declareVictory(
        winner,
        loser,
        this.surrenderedPlayers.has(loser) ? 'surrender' : 'elimination'
      );
    } else if (alliances.size === 0) {
      this.declareDraw();
    }
  }

  /**
   * Remove everything a surrendering player owns, then re-check the outcome.
   */
  private handleSurrender(playerId: string): void {
    if (this.isGameOver || this.surrenderedPlayers.has(playerId)) return;
    this.surrenderedPlayers.add(playerId);

    for (const entity of [...this.world.getEntitiesWith('Selectable', 'Transform')]) {
      if (entity.get<Selectable>('Selectable')!.playerId !== playerId) continue;
      const { x, y } = entity.get<Transform>('Transform')!;
      const building = entity.get<Building>('Building');
      const unit = entity.get<Unit>('Unit');

      if (building) {
        building.state = 'destroyed';
        this.game.eventBus.emit('building:destroyed', {
          entityId: entity.id,
          playerId,
          buildingType: building.buildingId,
          position: { x, y },
          width: building.width,
          height: building.height,
        });
      } else if (unit) {
        this.game.eventBus.emit('unit:died', {
          entityId: entity.id,
          playerId,
          unitType: unit.unitId,
          position: { x, y },
          isFlying: unit.isFlying,
          faction: unit.faction,
        });
      } else {
        continue;
      }
      this.world.destroyEntity(entity.id);
    }

    this.checkVictoryConditions();
  }

  private declareVictory(
    winner: string,
    loser: string,
    reason: GameEndReason
  ): void {
    if (this.isGameOver) return;

    this.isGameOver = true;
    const duration = this.game.getGameTime();

    this.gameResult = {
      winner,
      loser,
      reason,
      duration,
      stats: new Map(this.playerStats),
    };

    this.game.eventBus.emit('game:victory', {
      winner,
      winningPlayers: this.game
        .getPlayerIds()
        .filter((id) => this.getAllianceKey(id) === this.getAllianceKey(winner)),
      loser,
      reason,
      duration,
      stats: Object.fromEntries(this.playerStats),
    });
  }

  private declareDraw(): void {
    if (this.isGameOver) return;

    this.isGameOver = true;
    const duration = this.game.getGameTime();

    this.gameResult = {
      winner: null,
      loser: null,
      reason: 'elimination',
      duration,
      stats: new Map(this.playerStats),
    };

    this.game.eventBus.emit('game:draw', {
      duration,
      stats: Object.fromEntries(this.playerStats),
    });
  }

  // Public getters for UI
  public getPlayerStats(playerId: string): PlayerStats | undefined {
    return this.playerStats.get(playerId);
  }

  public getAllStats(): Map<string, PlayerStats> {
    return new Map(this.playerStats);
  }

  public getGameResult(): GameResult | null {
    return this.gameResult;
  }

  public isGameFinished(): boolean {
    return this.isGameOver;
  }

  public getGameDuration(): number {
    return this.game.getGameTime();
  }
}
