/**
 * LobbySession - Hosting, joining and staying connected to a multiplayer match.
 *
 * Lives outside React so that a match keeps its connections while the page
 * changes from the lobby to the game. Players form a star around the host.
 *
 * Reconnecting is the same handshake as joining: the guest asks again with the
 * same key, and the host recognizes it and swaps in the new link. The lockstep
 * layer then asks for whatever turns were missed.
 *
 * When the host of a running match leaves, the first guest on the list everybody has takes
 * over: the others join them the same way as they joined the host. The new host collects
 * what each of them got from the one who left, so that all agree on where that ended.
 */

import { isRace } from '@/data/races';
import { debugNetworking } from '@/utils/debugLogger';
import { useMultiplayerStore, type GuestInfo } from '@/store/multiplayerStore';
import { calculateInputDelay } from '../LockstepSession';
import type { MapJson } from '@/data/maps/schema/MapJsonSchema';
import type { LobbyState, MatchMessage, PeerMessage, RosterEntry } from './messages';
import {
  EVENT_KINDS,
  NostrSignaling,
  PUBLIC_LOBBY_TAG,
  createId,
  type JoinRequest,
} from './NostrSignaling';
import { getIceServers } from './iceServers';
import { PeerLink } from './PeerLink';

// No easily confused characters
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const LOBBY_CODE_LENGTH = 4;

/** A new attempt often works where the last one got stuck. */
const JOIN_ATTEMPTS = 3;
/** Codes are mistyped more often than nobody hears the question. */
const JOIN_ATTEMPTS_UNANSWERED = 2;
const ATTEMPT_MS = 12_000;
/** How long everyone waits for a player who lost their connection. */
export const RECONNECT_WINDOW_MS = 60_000;
const NO_CONNECTION = 'Your network and the host’s do not let you connect to each other';
const LATENCY_REPORT_INTERVAL_MS = 2_000;
const SIMULATION_TICK_MS = 50;

export interface PublicListing {
  hostName: string;
  mapName: string;
  currentPlayers: number;
  maxPlayers: number;
  /** The host closed the lobby or started the game. */
  isClosed?: boolean;
}

export interface LobbyCallbacks {
  /** Assign a slot to a new guest, or return null when the lobby is full. */
  onGuestJoin: (name: string) => string | null;
  onGuestLeave: (slotId: string) => void;
  onGuestRace: (slotId: string, race: string) => void;
  /** Throws when the map is not usable. */
  onCustomMap: (map: MapJson) => void;
  onLobbyState: (state: LobbyState, slotId: string) => void;
  onGameStart: (state: LobbyState, slotId: string) => void;
}

export interface MatchHandler {
  onMessage: (message: MatchMessage) => void;
  /** Stop waiting for a player. Only called on the host. */
  onPlayerGone: (playerId: string) => void;
  onHostGone: () => void;
  /** This player is the host now, and knows what everybody else knew. */
  onHandover: (gone: string[]) => void;
  onInputDelay: (ticks: number) => void;
}

interface Guest {
  pubkey: string;
  name: string;
  slotId: string;
  link: PeerLink;
  dropTimer: ReturnType<typeof setTimeout> | null;
  /** The custom map this link has received. */
  sentMap: MapJson | null;
}

/** Whoever opens the lobby plays this one. */
const HOST_SLOT = 'player1';

/** A guest of the former host who is expected here. */
interface ExpectedGuest extends RosterEntry {
  timer: ReturnType<typeof setTimeout>;
}

/** The host does not want this guest, so there is no point in asking again. */
class Rejection extends Error {}

/** Nobody has this code, or they have not heard of it. */
class Unanswered extends Error {}

class LobbySession {
  private signaling: NostrSignaling | null = null;
  private iceServers: RTCIceServer[] = [];
  private callbacks: LobbyCallbacks | null = null;
  private matchHandler: MatchHandler | null = null;
  /** Gameplay messages that arrived while the match was still loading. */
  private undelivered: MatchMessage[] = [];
  private goneWhileLoading: string[] = [];
  private isMatchRunning = false;
  /** Bumped whenever the session changes, so slow async work can notice. */
  private generation = 0;

  // Host
  private code: string | null = null;
  private readonly guests = new Map<string, Guest>();

  // Guest
  private hostLink: PeerLink | null = null;
  private joined: { code: string; name: string } | null = null;
  private reconnectDeadline: number | null = null;
  private otherLinkRtt = 0;
  /** What this guest has asked for. */
  private race: string | null = null;
  private roster: RosterEntry[] = [];
  private hostSlotId = HOST_SLOT;

  // Taking over from a host who left
  private readonly expected = new Map<string, ExpectedGuest>();
  /** Those who have not told yet what they know, or null outside of a handover. */
  private unheard: Set<string> | null = null;
  private gone: string[] = [];

  private latencyTimer: ReturnType<typeof setInterval> | null = null;

  public setCallbacks(callbacks: LobbyCallbacks | null): void {
    this.callbacks = callbacks;
  }

  // ==================== HOSTING ====================

  /** Open a lobby others can join with a code. */
  public async host(): Promise<void> {
    this.leave();
    const generation = this.generation;
    this.update({ isHost: true, lobbyStatus: 'initializing', lobbyError: null });

    try {
      const signaling = await this.connectSignaling();
      if (generation !== this.generation) return;

      const code = generateCode();
      this.listenForGuests(signaling, code);
      this.update({ lobbyStatus: 'hosting', lobbyCode: code });
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    }
  }

  private listenForGuests(signaling: NostrSignaling, code: string): void {
    this.code = code;
    signaling.subscribe<JoinRequest>(
      { kinds: [EVENT_KINDS.join], '#t': [code] },
      ({ from, content }) => void this.handleJoinRequest(from, content)
    );
    signaling.subscribe<{ sdp: string; attempt: string }>(
      { kinds: [EVENT_KINDS.answer], '#p': [signaling.publicKey] },
      ({ from, content }) => void this.handleAnswer(from, content)
    );
  }

  /** The latest attempt of each guest. */
  private readonly attempts = new Map<string, string>();
  /** Some servers deliver a request long after the others. */
  private readonly seenAttempts = new Set<string>();

  private async handleJoinRequest(from: string, request: JoinRequest): Promise<void> {
    const { signaling, code } = this;
    if (!signaling || !code || this.seenAttempts.has(request.attempt)) return;
    this.seenAttempts.add(request.attempt);
    this.attempts.set(from, request.attempt);

    const existing = this.guests.get(from) ?? this.expected.get(from);
    const name = String(request.name || 'Guest').slice(0, 24);
    const slotId =
      existing?.slotId ??
      (this.isMatchRunning ? null : (this.callbacks?.onGuestJoin(name) ?? null));
    if (!slotId) {
      const reason = this.isMatchRunning ? 'The game has already started' : 'The lobby is full';
      await signaling
        .publish(EVENT_KINDS.reject, [['p', from]], { reason, attempt: request.attempt })
        .catch((error) => debugNetworking.warn('[Lobby] Could not send rejection:', error));
      return;
    }

    const former = this.guests.get(from);
    former?.link.close();
    const link = new PeerLink(this.iceServers, {
      onOpen: () => this.handleGuestConnected(from),
      onMessage: (message) => this.handleGuestMessage(from, message),
      onLost: () => this.handleGuestLost(from, link),
    });
    const guest: Guest = {
      pubkey: from,
      name,
      slotId,
      link,
      dropTimer: former?.dropTimer ?? null,
      sentMap: null,
    };
    this.guests.set(from, guest);
    this.publishGuests();

    try {
      const sdp = await link.createOffer();
      await signaling.publish(EVENT_KINDS.offer, [['p', from]], { sdp, attempt: request.attempt });
    } catch (error) {
      debugNetworking.error('[Lobby] Could not invite guest:', error);
      link.close();
      this.handleGuestLost(from, link);
    }
  }

  private async handleAnswer(
    from: string,
    answer: { sdp: string; attempt: string }
  ): Promise<void> {
    if (this.attempts.get(from) !== answer.attempt) return;
    await this.guests
      .get(from)
      ?.link.acceptAnswer(answer.sdp)
      .catch((error) => debugNetworking.error('[Lobby] Bad answer from guest:', error));
  }

  private handleGuestConnected(pubkey: string): void {
    const guest = this.guests.get(pubkey);
    if (!guest) return;
    debugNetworking.log(`[Lobby] ${guest.name} connected`);
    if (guest.dropTimer) clearTimeout(guest.dropTimer);
    guest.dropTimer = null;
    this.stopExpecting(pubkey);
    this.update({ isMultiplayer: true, connectionStatus: 'connected' });
    if (this.unheard?.has(pubkey)) guest.link.send({ type: 'askKnownTurns' });
    this.publishGuests();
    this.startLatencyReports();
    if (!this.isMatchRunning && this.lastLobbyState) {
      this.sendLobbyState(this.lastLobbyState, this.customMap);
    }
  }

  private handleGuestMessage(pubkey: string, message: PeerMessage): void {
    const guest = this.guests.get(pubkey);
    if (!guest) return;

    switch (message.type) {
      case 'turn':
        // Guests may only speak for themselves
        if (message.packet?.playerId !== guest.slotId) return;
        this.relay(message, pubkey);
        this.deliver(message);
        break;
      case 'requestTurns':
        this.relay(message, pubkey);
        this.deliver(message);
        break;
      case 'knownTurns':
        if (!this.unheard?.delete(pubkey)) return;
        this.deliver(message);
        this.finishHandover();
        break;
      case 'chooseRace':
        if (!this.isMatchRunning && isRace(message.race)) {
          this.callbacks?.onGuestRace(guest.slotId, message.race);
        }
        break;
      case 'leave':
        guest.link.close();
        this.removeGuest(guest);
        break;
    }
  }

  private handleGuestLost(pubkey: string, link: PeerLink): void {
    const guest = this.guests.get(pubkey);
    // An older link of a guest who has already reconnected
    if (!guest || guest.link !== link) return;
    if (!this.isMatchRunning) {
      this.removeGuest(guest);
      return;
    }
    guest.dropTimer ??= setTimeout(() => this.removeGuest(guest), RECONNECT_WINDOW_MS);
    this.publishGuests();
  }

  private removeGuest(guest: Guest): void {
    if (this.guests.get(guest.pubkey)?.slotId !== guest.slotId) return;
    if (guest.dropTimer) clearTimeout(guest.dropTimer);
    this.stopExpecting(guest.pubkey);
    this.guests.get(guest.pubkey)?.link.close();
    this.guests.delete(guest.pubkey);
    this.attempts.delete(guest.pubkey);
    if (!this.isMatchRunning) this.callbacks?.onGuestLeave(guest.slotId);
    else if (this.unheard) {
      this.gone.push(guest.slotId);
      this.unheard.delete(guest.pubkey);
      this.finishHandover();
    } else if (this.matchHandler) this.matchHandler.onPlayerGone(guest.slotId);
    else this.goneWhileLoading.push(guest.slotId);
    if (this.guests.size === 0 && !this.isMatchRunning) this.update({ isMultiplayer: false });
    this.publishGuests();
  }

  public kick(pubkey: string): void {
    const guest = this.guests.get(pubkey);
    if (!guest) return;
    guest.link.send({ type: 'leave' });
    this.removeGuest(guest);
  }

  /** Continue the match without a player who is not coming back. */
  public dropPlayer(playerId: string): void {
    for (const guest of this.guests.values()) {
      if (guest.slotId === playerId) this.kick(guest.pubkey);
    }
    for (const guest of this.expected.values()) {
      if (guest.slotId === playerId) this.giveUpOn(guest.pubkey);
    }
  }

  private lastLobbyState: LobbyState | null = null;
  private customMap: MapJson | null = null;

  public sendLobbyState(state: LobbyState, customMap: MapJson | null): void {
    this.lastLobbyState = state;
    this.customMap = customMap;
    for (const guest of this.guests.values()) {
      const { link, slotId } = guest;
      if (customMap && guest.sentMap !== customMap) {
        if (link.send({ type: 'customMap', map: customMap })) guest.sentMap = customMap;
      }
      link.send({ type: 'lobbyState', state, slotId });
    }
  }

  /** Tell every guest to load the match. Returns false if someone is not connected. */
  public startMatch(state: LobbyState): boolean {
    const guests = [...this.guests.values()];
    if (!guests.every(({ link }) => link.isOpen)) return false;
    for (const { link, slotId } of guests) link.send({ type: 'gameStart', state, slotId });
    void this.withdrawListing();
    this.isMatchRunning = guests.length > 0;
    this.sendRoster();
    return true;
  }

  public async publishListing(listing: PublicListing): Promise<void> {
    this.listing = listing;
    await this.sendListing(listing);
  }

  /** Take the lobby off the public list. */
  public async withdrawListing(): Promise<void> {
    const { listing } = this;
    this.listing = null;
    if (listing) await this.sendListing({ ...listing, isClosed: true });
  }

  private listing: PublicListing | null = null;

  private async sendListing(listing: PublicListing): Promise<void> {
    if (!this.signaling || !this.code) return;
    await this.signaling
      .publish(
        EVENT_KINDS.publicLobby,
        [
          ['t', PUBLIC_LOBBY_TAG],
          ['t', this.code],
        ],
        { ...listing, code: this.code },
        'listing'
      )
      .catch((error) => debugNetworking.warn('[Lobby] Could not list lobby:', error));
  }

  // ==================== JOINING ====================

  public async join(code: string, name: string): Promise<void> {
    this.leave();
    const generation = this.generation;
    this.joined = { code: code.toUpperCase().trim(), name };
    this.update({ isHost: false, lobbyStatus: 'joining', lobbyError: null });

    try {
      await this.connectSignaling();
      if (generation !== this.generation) return;
      await this.requestLinkPatiently(generation);
    } catch (error) {
      if (generation === this.generation) this.fail(error);
    }
  }

  private async requestLinkPatiently(generation: number): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.requestLink();
        return;
      } catch (error) {
        const most = error instanceof Unanswered ? JOIN_ATTEMPTS_UNANSWERED : JOIN_ATTEMPTS;
        if (error instanceof Rejection || attempt >= most) throw error;
        debugNetworking.warn(`[Lobby] Attempt ${attempt} failed:`, error);
      }
      if (generation !== this.generation) return;
    }
  }

  /** Ask the host for a connection and wait until it opens. */
  private requestLink(): Promise<void> {
    const signaling = this.signaling!;
    const { code, name } = this.joined!;
    const attempt = createId();

    return new Promise<void>((resolve, reject) => {
      let link: PeerLink | null = null;
      const stopListening = [
        signaling.subscribe<{ sdp: string; attempt: string }>(
          { kinds: [EVENT_KINDS.offer], '#p': [signaling.publicKey] },
          ({ from, content }) => {
            if (content.attempt !== attempt || link) return;
            link = this.createHostLink(finish);
            link
              .acceptOffer(content.sdp)
              .then((sdp) => signaling.publish(EVENT_KINDS.answer, [['p', from]], { sdp, attempt }))
              .catch(finish);
          }
        ),
        signaling.subscribe<{ reason: string; attempt: string }>(
          { kinds: [EVENT_KINDS.reject], '#p': [signaling.publicKey] },
          ({ content }) => {
            if (content.attempt === attempt) finish(new Rejection(content.reason));
          }
        ),
      ];

      const timer = setTimeout(
        () =>
          finish(link ? new Error(NO_CONNECTION) : new Unanswered('No lobby found with that code')),
        ATTEMPT_MS
      );

      let isFinished = false;
      const finish = (error?: unknown): void => {
        if (isFinished) return;
        isFinished = true;
        clearTimeout(timer);
        for (const stop of stopListening) stop();
        if (error) {
          link?.close();
          reject(error);
        } else resolve();
      };

      signaling
        .publish(EVENT_KINDS.join, [['t', code]], { name, attempt } satisfies JoinRequest)
        .catch(finish);
    });
  }

  private createHostLink(onDone: (error?: Error) => void): PeerLink {
    const link: PeerLink = new PeerLink(this.iceServers, {
      onOpen: () => {
        this.hostLink?.close();
        this.hostLink = link;
        this.reconnectDeadline = null;
        this.update({
          isMultiplayer: true,
          isHost: false,
          lobbyStatus: 'connected',
          connectionStatus: 'connected',
          disconnectedPlayers: [],
          isChangingHost: false,
        });
        this.startLatencyReports();
        onDone();
      },
      onMessage: (message) => this.handleHostMessage(message),
      onLost: () => {
        if (this.hostLink === link) this.handleHostLost();
        else onDone(new Error(NO_CONNECTION));
      },
    });
    return link;
  }

  /** Ask the host to change what this guest plays. */
  public chooseRace(race: string): void {
    this.race = race;
    this.hostLink?.send({ type: 'chooseRace', race });
  }

  private handleHostMessage(message: PeerMessage): void {
    switch (message.type) {
      case 'customMap':
        try {
          this.callbacks?.onCustomMap(message.map);
        } catch (error) {
          this.fail(error);
        }
        break;
      case 'lobbyState':
        this.callbacks?.onLobbyState(message.state, message.slotId);
        break;
      case 'roster':
        this.roster = message.players;
        break;
      case 'gameStart':
        this.isMatchRunning = true;
        this.callbacks?.onGameStart(message.state, message.slotId);
        break;
      case 'relayLatency':
        this.otherLinkRtt = message.rtt;
        break;
      case 'turn':
      case 'requestTurns':
      case 'playerLeft':
      case 'askKnownTurns':
        this.deliver(message);
        break;
      case 'leave':
        this.hostLink?.close();
        this.hostLink = null;
        this.handleHostGone();
        break;
    }
  }

  private handleHostLost(): void {
    this.hostLink = null;
    this.update({ connectionStatus: 'reconnecting' });
    if (!this.isMatchRunning) {
      void this.returnToLobby();
      return;
    }
    void this.reconnect().then((isBack) => {
      if (isBack === false) this.handleHostGone();
    });
  }

  /** Browsers put pages to sleep that nobody looks at, and that ends the connection. */
  private async returnToLobby(): Promise<void> {
    const { generation } = this;
    try {
      await this.requestLinkPatiently(generation);
      if (generation === this.generation && this.race) this.chooseRace(this.race);
    } catch (error) {
      debugNetworking.warn('[Lobby] Could not return:', error);
      if (generation !== this.generation) return;
      this.handleHostGone(error instanceof Rejection ? error.message : undefined);
    }
  }

  /** Returns nothing if the session is not the same any more. */
  private async reconnect(): Promise<boolean | undefined> {
    const generation = this.generation;
    this.reconnectDeadline = Date.now() + RECONNECT_WINDOW_MS;
    while (this.reconnectDeadline !== null && Date.now() < this.reconnectDeadline) {
      try {
        await this.requestLink();
        return true;
      } catch (error) {
        debugNetworking.warn('[Lobby] Reconnect attempt failed:', error);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      if (generation !== this.generation) return undefined;
    }
    return generation === this.generation ? !!this.hostLink : undefined;
  }

  private handleHostGone(reason = 'The host closed the lobby'): void {
    if (this.isMatchRunning) {
      void this.changeHost();
      return;
    }
    this.leave();
    this.update({ lobbyStatus: 'error', lobbyError: reason });
  }

  // ==================== CHANGING THE HOST ====================

  /** Go on with the next player on the list as the host. */
  private async changeHost(): Promise<void> {
    const { signaling, joined, roster, hostSlotId: formerHost } = this;
    const [next, ...others] = roster;
    if (!signaling || !joined || !next) {
      this.loseEverybody();
      return;
    }
    // Everybody comes to the same code by themselves
    const code = `${joined.code}-${next.slotId}`;
    this.hostSlotId = next.slotId;
    this.roster = others;
    this.update({ isChangingHost: true, connectionStatus: 'reconnecting' });

    if (next.pubkey === signaling.publicKey) {
      this.takeOver(signaling, code, formerHost, others);
      return;
    }
    this.joined = { ...joined, code };
    const hasArrived = await this.reconnect();
    if (hasArrived === false) this.loseEverybody();
  }

  private takeOver(
    signaling: NostrSignaling,
    code: string,
    formerHost: string,
    others: readonly RosterEntry[]
  ): void {
    this.joined = null;
    this.gone = [formerHost];
    this.unheard = new Set(others.map(({ pubkey }) => pubkey));
    for (const other of others) {
      const timer = setTimeout(() => this.giveUpOn(other.pubkey), RECONNECT_WINDOW_MS);
      this.expected.set(other.pubkey, { ...other, timer });
    }
    this.listenForGuests(signaling, code);
    this.update({ isHost: true, lobbyStatus: 'hosting' });
    this.publishGuests();
    this.finishHandover();
  }

  private stopExpecting(pubkey: string): void {
    clearTimeout(this.expected.get(pubkey)?.timer);
    this.expected.delete(pubkey);
  }

  private giveUpOn(pubkey: string): void {
    const guest = this.expected.get(pubkey);
    if (!guest) return;
    this.stopExpecting(pubkey);
    this.guests.get(pubkey)?.link.close();
    this.guests.delete(pubkey);
    this.gone.push(guest.slotId);
    this.unheard?.delete(pubkey);
    this.publishGuests();
    this.finishHandover();
  }

  /** As soon as everybody has said what they know, or is not coming. */
  private finishHandover(): void {
    if (!this.unheard || this.unheard.size > 0) return;
    this.unheard = null;
    const { gone } = this;
    this.gone = [];
    if (this.matchHandler) this.matchHandler.onHandover(gone);
    else this.goneWhileLoading.push(...gone);
    this.update({ isChangingHost: false, connectionStatus: 'connected' });
  }

  private loseEverybody(): void {
    this.update({ connectionStatus: 'failed', hasHostLeft: true, isChangingHost: false });
    this.matchHandler?.onHostGone();
  }

  private sendRoster(): void {
    const players = [...this.guests.values()].map(({ pubkey, slotId, name }) => ({
      pubkey,
      slotId,
      name,
    }));
    this.relay({ type: 'roster', players });
  }

  // ==================== MATCH ====================

  /** Route gameplay messages to the running match. */
  public setMatchHandler(handler: MatchHandler | null): void {
    this.matchHandler = handler;
    if (!handler) return;
    const waiting = this.undelivered;
    this.undelivered = [];
    for (const message of waiting) handler.onMessage(message);
    for (const playerId of this.goneWhileLoading.splice(0)) handler.onPlayerGone(playerId);
    this.reportLatency();
  }

  private deliver(message: MatchMessage): void {
    if (this.matchHandler) this.matchHandler.onMessage(message);
    else this.undelivered.push(message);
  }

  /** Send a gameplay message to every other player. */
  public broadcast(message: MatchMessage): void {
    if (this.hostLink) this.hostLink.send(message);
    else this.relay(message);
  }

  private relay(message: PeerMessage, exceptPubkey?: string): void {
    for (const guest of this.guests.values()) {
      if (guest.pubkey !== exceptPubkey) guest.link.send(message);
    }
  }

  // ==================== LATENCY ====================

  private startLatencyReports(): void {
    this.latencyTimer ??= setInterval(() => this.reportLatency(), LATENCY_REPORT_INTERVAL_MS);
  }

  private reportLatency(): void {
    const links = this.hostLink
      ? [this.hostLink]
      : [...this.guests.values()].map(({ link }) => link).filter(({ isOpen }) => isOpen);
    if (links.length === 0) return;

    const rtt = Math.max(...links.map(({ latency }) => latency.rtt));
    const jitter = Math.max(...links.map(({ latency }) => latency.jitter));
    this.update({ latencyMs: rtt, jitterMs: jitter });

    // A turn from one guest to another travels over two links
    for (const { pubkey, link } of this.guests.values()) {
      const others = [...this.guests.values()].filter((guest) => guest.pubkey !== pubkey);
      const worst = Math.max(0, ...others.map((guest) => guest.link.latency.rtt));
      link.send({ type: 'relayLatency', rtt: worst });
    }
    const relayed = this.hostLink ? this.otherLinkRtt : 0;
    this.matchHandler?.onInputDelay(calculateInputDelay(rtt + relayed, jitter, SIMULATION_TICK_MS));
  }

  // ==================== LIFECYCLE ====================

  /** Leave the lobby or match and close every connection. */
  public leave(): void {
    this.generation++;
    this.hostLink?.send({ type: 'leave' });
    this.hostLink?.close();
    this.hostLink = null;
    for (const guest of this.guests.values()) {
      if (guest.dropTimer) clearTimeout(guest.dropTimer);
      guest.link.send({ type: 'leave' });
      guest.link.close();
    }
    this.guests.clear();
    this.attempts.clear();
    this.seenAttempts.clear();
    if (this.latencyTimer) clearInterval(this.latencyTimer);
    this.latencyTimer = null;
    const { signaling } = this;
    void this.withdrawListing().then(() => signaling?.dispose());
    this.signaling = null;
    this.matchHandler = null;
    this.undelivered = [];
    this.goneWhileLoading = [];
    this.isMatchRunning = false;
    this.code = null;
    this.joined = null;
    this.race = null;
    this.reconnectDeadline = null;
    this.otherLinkRtt = 0;
    this.roster = [];
    this.hostSlotId = HOST_SLOT;
    for (const pubkey of [...this.expected.keys()]) this.stopExpecting(pubkey);
    this.unheard = null;
    this.gone = [];
    this.lastLobbyState = null;
    this.customMap = null;
    useMultiplayerStore.getState().reset();
  }

  private async connectSignaling(): Promise<NostrSignaling> {
    const signaling = new NostrSignaling();
    this.signaling = signaling;
    this.iceServers = await getIceServers();
    return signaling;
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : 'Could not connect';
    debugNetworking.error('[Lobby]', message);
    this.leave();
    this.update({ lobbyStatus: 'error', lobbyError: message });
  }

  private publishGuests(): void {
    const guests: GuestInfo[] = [...this.guests.values()].map(({ pubkey, name, slotId, link }) => ({
      pubkey,
      name,
      slotId,
      isConnected: link.isOpen,
    }));
    this.update({
      guests,
      disconnectedPlayers: this.isMatchRunning
        ? [...guests.filter((guest) => !guest.isConnected), ...this.expected.values()].map(
            ({ slotId }) => slotId
          )
        : [],
    });
    if (this.isMatchRunning) this.sendRoster();
  }

  private update(state: Partial<ReturnType<typeof useMultiplayerStore.getState>>): void {
    useMultiplayerStore.setState(state);
  }
}

function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LOBBY_CODE_LENGTH));
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

export const lobbySession = new LobbySession();

// Closing the tab should not leave the others waiting for a reconnect
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (useMultiplayerStore.getState().isMultiplayer) lobbySession.leave();
  });
}
