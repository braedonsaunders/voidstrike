import { debugNetworking } from '@/utils/debugLogger';

const FALLBACK: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
/** Nobody waits longer than this for relays, most players do not need them. */
const TIMEOUT_MS = 5000;
/** Passwords for relays only work for some hours. */
const MAX_AGE_MS = 4 * 60 * 60 * 1000;

let known: { servers: RTCIceServer[]; at: number } | null = null;

async function load(url: string): Promise<RTCIceServer[]> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const { iceServers } = await response.json();
    return Array.isArray(iceServers) ? iceServers : [];
  } catch (error) {
    debugNetworking.warn(`[Lobby] No connection servers from ${url}:`, error);
    return [];
  }
}

/** Servers that tell players their address, and relays for when that is not enough. */
export async function getIceServers(): Promise<RTCIceServer[]> {
  if (known && Date.now() - known.at < MAX_AGE_MS) return known.servers;
  const [direct, relays] = await Promise.all([load('/data/networking.json'), load('/api/ice')]);
  const servers = [...(direct.length > 0 ? direct : FALLBACK), ...relays];
  if (direct.length > 0) known = { servers, at: Date.now() };
  return servers;
}
