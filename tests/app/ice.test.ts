import { afterEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/ice/route';

const ask = (site = 'same-origin'): Promise<Response> =>
  GET(new Request('https://game.test/api/ice', { headers: { 'sec-fetch-site': site } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('has no relays without a key', async () => {
  vi.stubEnv('TURN_KEY_ID', '');
  expect(await (await ask()).json()).toEqual({ iceServers: [] });
});

it('hands out relays that browsers can use, but only to this game', async () => {
  vi.stubEnv('TURN_KEY_ID', 'id');
  vi.stubEnv('TURN_KEY_API_TOKEN', 'token');
  const relay = {
    urls: ['turn:relay.test:3478?transport=udp', 'turn:relay.test:53?transport=udp'],
    username: 'u',
    credential: 'c',
  };
  const fetchMock = vi.fn(async () => Response.json({ iceServers: [relay] }, { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  const response = await ask();
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    iceServers: [{ ...relay, urls: ['turn:relay.test:3478?transport=udp'] }],
  });
  expect((await ask('cross-site')).status).toBe(403);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('lets players connect directly while the relays cannot be reached', async () => {
  vi.stubEnv('TURN_KEY_ID', 'id');
  vi.stubEnv('TURN_KEY_API_TOKEN', 'token');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await (await ask()).json()).toEqual({ iceServers: [] });
});
