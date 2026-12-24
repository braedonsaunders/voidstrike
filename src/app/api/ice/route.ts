/**
 * Relays for players whose networks do not let them connect directly.
 *
 * Cloudflare hands out a name and a password that only work for a while. The key they are
 * made with stays on the server. Without a key there are no relays, and players connect
 * directly or not at all.
 */

export const dynamic = 'force-dynamic';

/** Longer than any match, since a relay ends with the password. */
const LIFETIME_SECONDS = 12 * 60 * 60;
const TIMEOUT_MS = 4000;

interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const answer = (iceServers: IceServer[], status = 200): Response =>
  Response.json({ iceServers }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: Request): Promise<Response> {
  const keyId = process.env.TURN_KEY_ID;
  const token = process.env.TURN_KEY_API_TOKEN;
  if (!keyId || !token) return answer([]);
  // The traffic is for this game, not for other sites
  const origin = request.headers.get('sec-fetch-site');
  if (origin && origin !== 'same-origin') return answer([], 403);

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: LIFETIME_SECONDS }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }
    );
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const { iceServers } = (await response.json()) as { iceServers: IceServer | IceServer[] };
    // Browsers refuse port 53, and wait for it in vain
    return answer(
      [iceServers].flat().flatMap((server) => {
        const urls = [server.urls].flat().filter((url) => !/:53(\?|$)/.test(url));
        return urls.length > 0 ? [{ ...server, urls }] : [];
      })
    );
  } catch (error) {
    console.error('No relays:', error instanceof Error ? error.message : error);
    return answer([]);
  }
}
