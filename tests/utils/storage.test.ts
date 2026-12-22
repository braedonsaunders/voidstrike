import { describe, expect, it } from 'vitest';
import { compress, decompress } from '@/utils/storage';

const TEXT = JSON.stringify({ name: 'Tëst', cells: [1, 2, 3] });

describe('storage', () => {
  it('gets back what it stored', async () => {
    expect(await decompress(await compress(TEXT))).toBe(TEXT);
  });

  it('makes repetitive data such as maps much smaller', async () => {
    const map = 'ground,'.repeat(10_000);
    expect((await compress(map)).length).toBeLessThan(map.length / 50);
  });

  it('still reads maps saved by older versions, which used the pako library', async () => {
    const saved = Uint8Array.from(
      Buffer.from('eJyrVspLzE1VslIKOby6uERJRyk5NSenWMkq2lDHSMc4thYAtJwKaA==', 'base64')
    );
    expect(await decompress(saved)).toBe(TEXT);
  });
});
