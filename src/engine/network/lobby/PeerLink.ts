/**
 * PeerLink - One WebRTC data channel to another player.
 *
 * Offers and answers carry their ICE candidates in the SDP, so connecting takes
 * exactly one message in each direction over the signaling channel.
 */

import { debugNetworking } from '@/utils/debugLogger';
import type { PeerMessage } from './messages';

const ICE_GATHER_TIMEOUT_MS = 3000;
const PING_INTERVAL_MS = 1000;
/** Pings arrive every second, so this much silence means the link is dead. */
const SILENCE_TIMEOUT_MS = 12000;
/** Longer than a guest waits before asking again, so that nobody holds a place in vain. */
const OPEN_TIMEOUT_MS = 25_000;
/** Larger messages, such as maps, are sent in parts that every browser accepts. */
const MAX_PART_LENGTH = 48_000;
const PART_PREFIX = '+';
const MAX_MESSAGE_LENGTH = 16_000_000;
const RTT_SMOOTHING = 0.2;
const JITTER_SMOOTHING = 0.1;

export interface PeerLinkHandlers {
  onOpen: () => void;
  onMessage: (message: PeerMessage) => void;
  /** Called once, when the link can no longer be used. */
  onLost: () => void;
}

export interface LinkLatency {
  rtt: number;
  jitter: number;
}

export class PeerLink {
  public readonly latency: LinkLatency = { rtt: 0, jitter: 0 };

  private readonly connection: RTCPeerConnection;
  private readonly openTimer: ReturnType<typeof setTimeout>;
  private channel: RTCDataChannel | null = null;
  private handlers: PeerLinkHandlers;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly pingsInFlight = new Map<number, number>();
  private nextPingId = 1;
  private lastHeardAt = 0;
  private isFinished = false;
  /** Parts of a large message received so far. */
  private incomplete = '';

  constructor(iceServers: RTCIceServer[], handlers: PeerLinkHandlers) {
    this.handlers = handlers;
    this.connection = new RTCPeerConnection({ iceServers });
    this.openTimer = setTimeout(() => this.finish(), OPEN_TIMEOUT_MS);
    this.connection.onconnectionstatechange = () => {
      const state = this.connection.connectionState;
      debugNetworking.log(`[PeerLink] Connection ${state}`);
      if (state === 'failed' || state === 'closed') this.finish();
    };
  }

  public get isOpen(): boolean {
    return !this.isFinished && this.channel?.readyState === 'open';
  }

  // ==================== SIGNALING ====================

  public async createOffer(): Promise<string> {
    this.attachChannel(this.connection.createDataChannel('game', { ordered: true }));
    await this.connection.setLocalDescription(await this.connection.createOffer());
    return this.getCompleteDescription();
  }

  public async acceptOffer(sdp: string): Promise<string> {
    this.connection.ondatachannel = (event) => this.attachChannel(event.channel);
    await this.connection.setRemoteDescription({ type: 'offer', sdp });
    await this.connection.setLocalDescription(await this.connection.createAnswer());
    return this.getCompleteDescription();
  }

  public async acceptAnswer(sdp: string): Promise<void> {
    if (this.connection.signalingState !== 'have-local-offer') return;
    await this.connection.setRemoteDescription({ type: 'answer', sdp });
  }

  private async getCompleteDescription(): Promise<string> {
    if (this.connection.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ICE_GATHER_TIMEOUT_MS);
        this.connection.addEventListener('icegatheringstatechange', () => {
          if (this.connection.iceGatheringState !== 'complete') return;
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return this.connection.localDescription!.sdp;
  }

  // ==================== MESSAGES ====================

  /** Listening starts before the channel opens, so the first message is never missed. */
  private attachChannel(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.onmessage = (event) => this.receive(event.data);
    channel.onclose = () => this.finish();
    const handleOpen = (): void => {
      if (this.isFinished) return;
      clearTimeout(this.openTimer);
      this.lastHeardAt = performance.now();
      this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
      this.ping();
      this.handlers.onOpen();
    };
    if (channel.readyState === 'open') handleOpen();
    else channel.onopen = handleOpen;
  }

  public send(message: PeerMessage): boolean {
    if (!this.isOpen) return false;
    try {
      let data = JSON.stringify(message);
      // Parts arrive in order and nothing gets in between, since the channel is ordered
      while (data.length > MAX_PART_LENGTH) {
        this.channel!.send(PART_PREFIX + data.slice(0, MAX_PART_LENGTH));
        data = data.slice(MAX_PART_LENGTH);
      }
      this.channel!.send(data);
      return true;
    } catch (error) {
      debugNetworking.warn('[PeerLink] Send failed:', error);
      return false;
    }
  }

  private receive(data: string): void {
    this.lastHeardAt = performance.now();
    if (data.startsWith(PART_PREFIX)) {
      this.incomplete += data.slice(PART_PREFIX.length);
      if (this.incomplete.length > MAX_MESSAGE_LENGTH) this.finish();
      return;
    }
    const complete = this.incomplete + data;
    this.incomplete = '';

    let message: PeerMessage;
    try {
      message = JSON.parse(complete);
    } catch {
      debugNetworking.warn('[PeerLink] Ignoring malformed message');
      return;
    }

    if (message.type === 'ping') this.send({ type: 'pong', id: message.id });
    else if (message.type === 'pong') this.recordPong(message.id);
    this.handlers.onMessage(message);
  }

  // ==================== LATENCY ====================

  private ping(): void {
    const now = performance.now();
    if (now - this.lastHeardAt > SILENCE_TIMEOUT_MS) {
      debugNetworking.warn('[PeerLink] Peer went silent');
      this.finish();
      return;
    }
    const id = this.nextPingId++;
    this.pingsInFlight.set(id, now);
    this.pingsInFlight.delete(id - 30);
    this.send({ type: 'ping', id });
  }

  private recordPong(id: number): void {
    const sentAt = this.pingsInFlight.get(id);
    if (sentAt === undefined) return;
    this.pingsInFlight.delete(id);

    const rtt = performance.now() - sentAt;
    const { latency } = this;
    if (latency.rtt === 0) {
      latency.rtt = rtt;
      return;
    }
    latency.jitter += (Math.abs(rtt - latency.rtt) - latency.jitter) * JITTER_SMOOTHING;
    latency.rtt += (rtt - latency.rtt) * RTT_SMOOTHING;
  }

  // ==================== SHUTDOWN ====================

  /** Close without reporting the link as lost. */
  public close(): void {
    this.handlers = { onOpen: () => {}, onMessage: () => {}, onLost: () => {} };
    this.finish();
  }

  private finish(): void {
    if (this.isFinished) return;
    this.isFinished = true;
    clearTimeout(this.openTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.connection.onconnectionstatechange = null;
    // Messages already sent, such as a goodbye, still go out before the channel closes
    this.channel?.close();
    setTimeout(() => this.connection.close(), 500);
    this.handlers.onLost();
  }
}
