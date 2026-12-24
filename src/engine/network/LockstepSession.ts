/**
 * LockstepSession - Deterministic turn exchange for multiplayer matches.
 *
 * Every client runs the full simulation. For each tick, each player publishes
 * exactly one turn holding all of their commands for that tick (usually none),
 * and the simulation only advances once every player's turn has arrived. A
 * command can therefore never be late: it is part of the turn that gates its tick.
 *
 * Turns are published `inputDelay` ticks ahead so they normally arrive before
 * they are needed. Each player picks their own delay from their own latency.
 *
 * Sent turns are kept for a while. A client that loses its connection asks for
 * everything from the tick it is stalled on, which is all that reconnecting
 * needs because no client can run ahead of a missing turn.
 *
 * This class has no I/O or timers, so it can be tested directly.
 */

import type { GameCommand } from '../core/GameCommand';

export interface TurnPacket {
  playerId: string;
  tick: number;
  commands: GameCommand[];
  /** State hash the sender computed for an earlier tick. */
  checksum?: TickChecksum;
}

export interface TickChecksum {
  tick: number;
  value: number;
}

export interface LockstepOptions {
  localPlayerId: string;
  /** All human players in the match, including the local one. */
  playerIds: readonly string[];
  inputDelay: number;
  /** Deliver a turn to every other client. */
  send: (packet: TurnPacket) => void;
}

export interface ChecksumMismatch {
  tick: number;
  playerId: string;
  local: number;
  remote: number;
}

export interface Departure {
  playerId: string;
  atTick: number;
}

export const MIN_INPUT_DELAY = 2;
export const MAX_INPUT_DELAY = 20;

/** Ticks of sent turns kept for resending. */
const TURN_HISTORY = 1200;

/** Players are never further apart than this, so older turns have reached everybody. */
const HANDOVER_TICKS = 200;

/** Ticks of local checksums kept for comparison. */
const CHECKSUM_HISTORY = 600;

/** Turns further ahead than this are rejected as invalid. */
const MAX_TURN_LEAD = 200;

interface RemotePlayer {
  turns: Map<number, GameCommand[]>;
  /** Highest tick up to which every turn has arrived. */
  contiguousTick: number;
  /** First tick this player no longer takes part in. */
  leftAtTick: number;
}

export class LockstepSession {
  private readonly localPlayerId: string;
  private readonly playerOrder: string[];
  private readonly remotes = new Map<string, RemotePlayer>();
  private readonly send: (packet: TurnPacket) => void;

  private readonly localTurns = new Map<number, TurnPacket>();
  private readonly localChecksums = new Map<number, number>();
  private pendingCommands: GameCommand[] = [];
  private pendingChecksum: TickChecksum | undefined;
  private inputDelay: number;
  private nextLocalTurn = 1;
  private currentTick = 0;

  constructor(options: LockstepOptions) {
    this.localPlayerId = options.localPlayerId;
    this.playerOrder = [...options.playerIds].sort();
    this.inputDelay = clampDelay(options.inputDelay);
    this.send = options.send;

    for (const playerId of this.playerOrder) {
      if (playerId === this.localPlayerId) continue;
      this.remotes.set(playerId, {
        turns: new Map(),
        contiguousTick: 0,
        leftAtTick: Infinity,
      });
    }
  }

  /** Announce readiness by publishing the opening turns. */
  public begin(): void {
    this.publishTurns();
  }

  /** Add a command to the next unpublished local turn. */
  public queueCommand(command: GameCommand): void {
    this.pendingCommands.push(command);
  }

  public setInputDelay(ticks: number): void {
    this.inputDelay = clampDelay(ticks);
  }

  public getInputDelay(): number {
    return this.inputDelay;
  }

  /** Players whose turn for the next tick has not arrived yet. */
  public getWaitingFor(): string[] {
    const nextTick = this.currentTick + 1;
    const waiting: string[] = [];
    for (const [playerId, remote] of this.remotes) {
      if (nextTick < remote.leftAtTick && !remote.turns.has(nextTick)) waiting.push(playerId);
    }
    return waiting;
  }

  public canAdvance(): boolean {
    const nextTick = this.currentTick + 1;
    for (const remote of this.remotes.values()) {
      if (nextTick < remote.leftAtTick && !remote.turns.has(nextTick)) return false;
    }
    return true;
  }

  /**
   * Advance one tick and return its commands in an order every client agrees on.
   */
  public advance(): GameCommand[] {
    if (!this.canAdvance()) {
      throw new Error(`Lockstep cannot advance to tick ${this.currentTick + 1}`);
    }

    this.currentTick++;
    const tick = this.currentTick;
    const commands: GameCommand[] = [];

    for (const playerId of this.playerOrder) {
      const remote = this.remotes.get(playerId);
      if (!remote) {
        commands.push(...(this.localTurns.get(tick)?.commands ?? []));
        continue;
      }
      if (tick === remote.leftAtTick) {
        commands.push({ tick, playerId, type: 'SURRENDER', entityIds: [] });
      } else if (tick < remote.leftAtTick) {
        commands.push(...remote.turns.get(tick)!);
      }
      // Kept for a while, for others who may never get it from a player who is gone
      remote.turns.delete(tick - TURN_HISTORY);
    }

    this.localTurns.delete(tick - TURN_HISTORY);
    this.localChecksums.delete(tick - CHECKSUM_HISTORY);
    this.publishTurns();
    return commands;
  }

  private publishTurns(): void {
    while (this.nextLocalTurn <= this.currentTick + this.inputDelay) {
      const tick = this.nextLocalTurn++;
      const commands = this.pendingCommands;
      this.pendingCommands = [];
      for (const command of commands) command.tick = tick;

      const packet: TurnPacket = { playerId: this.localPlayerId, tick, commands };
      if (this.pendingChecksum) {
        packet.checksum = this.pendingChecksum;
        this.pendingChecksum = undefined;
      }
      this.localTurns.set(tick, packet);
      this.send(packet);
    }
  }

  /**
   * Accept a turn from another client. Duplicates and stale turns are ignored.
   * Returns a mismatch when the sender's state differs from ours.
   */
  public receive(packet: TurnPacket): ChecksumMismatch | null {
    const remote = this.remotes.get(packet.playerId);
    if (!remote || !Number.isInteger(packet.tick) || !Array.isArray(packet.commands)) return null;
    if (packet.tick <= this.currentTick || packet.tick > this.currentTick + MAX_TURN_LEAD) {
      return null;
    }

    if (!remote.turns.has(packet.tick) && packet.tick < remote.leftAtTick) {
      // The sender may only act as themselves, on the tick the turn is for
      for (const command of packet.commands) {
        command.playerId = packet.playerId;
        command.tick = packet.tick;
      }
      remote.turns.set(packet.tick, packet.commands);
      remote.contiguousTick = Math.max(remote.contiguousTick, this.currentTick);
      while (remote.turns.has(remote.contiguousTick + 1)) remote.contiguousTick++;
    }

    return packet.checksum ? this.compareChecksum(packet.playerId, packet.checksum) : null;
  }

  /** Every local turn from a tick onward, for a client that missed some. */
  public getTurnsFrom(tick: number): TurnPacket[] {
    const packets: TurnPacket[] = [];
    for (let t = tick; t < this.nextLocalTurn; t++) {
      const packet = this.localTurns.get(t);
      if (packet) packets.push(packet);
    }
    return packets;
  }

  // ==================== HANDOVER ====================

  /** What the others have done lately, as far as it got here. */
  public getKnownTurns(): TurnPacket[] {
    const first = Math.max(1, this.currentTick - HANDOVER_TICKS);
    return [...this.remotes].flatMap(([playerId, { turns }]) =>
      [...turns]
        .filter(([tick]) => tick >= first)
        .map(([tick, commands]) => ({ playerId, tick, commands }))
    );
  }

  /** Who has left, and since when. */
  public getDepartures(): Departure[] {
    return [...this.remotes]
      .filter(([, { leftAtTick }]) => leftAtTick !== Infinity)
      .map(([playerId, { leftAtTick }]) => ({ playerId, atTick: leftAtTick }));
  }

  // ==================== CHECKSUMS ====================

  /** Record the local state hash and attach it to the next published turn. */
  public recordChecksum(value: number): void {
    this.localChecksums.set(this.currentTick, value);
    this.pendingChecksum = { tick: this.currentTick, value };
  }

  /**
   * Input delay means a remote hash always describes a tick we either already
   * simulated or are about to, so unknown ticks are held until we reach them.
   */
  private readonly unverified: Array<{ playerId: string; checksum: TickChecksum }> = [];

  private compareChecksum(playerId: string, checksum: TickChecksum): ChecksumMismatch | null {
    const local = this.localChecksums.get(checksum.tick);
    if (local === undefined) {
      if (checksum.tick > this.currentTick) this.unverified.push({ playerId, checksum });
      return null;
    }
    if (local === checksum.value) return null;
    return { tick: checksum.tick, playerId, local, remote: checksum.value };
  }

  /** Compare remote hashes that arrived before we reached their tick. */
  public verifyPendingChecksums(): ChecksumMismatch | null {
    let mismatch: ChecksumMismatch | null = null;
    for (let i = this.unverified.length - 1; i >= 0; i--) {
      const { playerId, checksum } = this.unverified[i];
      if (checksum.tick > this.currentTick) continue;
      this.unverified.splice(i, 1);
      mismatch ??= this.compareChecksum(playerId, checksum);
    }
    return mismatch;
  }

  // ==================== DEPARTURES ====================

  /**
   * First tick for which nobody has this player's turn. Only the host may use
   * this to decide a departure: it relays all turns, so every other client has
   * received at least as many as the host forwarded.
   */
  public getDepartureTick(playerId: string): number | null {
    const remote = this.remotes.get(playerId);
    if (!remote) return null;
    return Math.max(remote.contiguousTick, this.currentTick) + 1;
  }

  /**
   * Stop waiting for a player. From the given tick they surrender and submit
   * nothing. All clients must use the same tick.
   */
  public removePlayer(playerId: string, atTick: number): void {
    const remote = this.remotes.get(playerId);
    if (!remote || remote.leftAtTick !== Infinity) return;
    remote.leftAtTick = atTick;
    for (const tick of remote.turns.keys()) {
      if (tick >= atTick) remote.turns.delete(tick);
    }
  }

  public hasActiveRemotePlayers(): boolean {
    for (const remote of this.remotes.values()) {
      if (remote.leftAtTick === Infinity) return true;
    }
    return false;
  }
}

function clampDelay(ticks: number): number {
  return Math.min(MAX_INPUT_DELAY, Math.max(MIN_INPUT_DELAY, Math.round(ticks)));
}

/**
 * Input delay in ticks that keeps turns arriving on time.
 *
 * A turn takes half a round trip to arrive. Jitter is budgeted twice and one
 * extra tick covers the phase difference between two independently timed loops.
 */
export function calculateInputDelay(rttMs: number, jitterMs: number, tickMs: number): number {
  return clampDelay(Math.ceil((rttMs / 2 + jitterMs * 2) / tickMs) + 1);
}
