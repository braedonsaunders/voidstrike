import { afterEach, describe, expect, it } from 'vitest';
import { isAnyMenuOpen, useUIStore } from '@/store/uiStore';

afterEach(() => {
  useUIStore.setState({ showPlayerStatus: false, showOptionsMenu: false });
});

describe('isAnyMenuOpen', () => {
  it('lets the view scroll at the edges while the list of players is on the screen', () => {
    useUIStore.setState({ showPlayerStatus: true });
    expect(isAnyMenuOpen(useUIStore.getState())).toBe(false);
  });

  it('holds the view while a menu is open', () => {
    useUIStore.setState({ showOptionsMenu: true });
    expect(isAnyMenuOpen(useUIStore.getState())).toBe(true);
  });
});
