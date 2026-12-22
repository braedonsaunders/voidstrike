import { useEffect } from 'react';
import { MusicPlayer } from '@/audio/MusicPlayer';

/** Plays the menu music, as soon as the browser lets it. */
export function useHomeMusic(isEnabled: boolean, volume: number): void {
  useEffect(() => {
    let hasLeft = false;
    const start = async (): Promise<void> => {
      await MusicPlayer.initialize();
      if (hasLeft) return;
      MusicPlayer.setVolume(volume);
      MusicPlayer.setMuted(!isEnabled);
      if (!isEnabled) MusicPlayer.pause();
      else if (MusicPlayer.getCurrentCategory() !== 'menu') await MusicPlayer.play('menu');
      else MusicPlayer.startOrResume();
    };
    void start();
    return () => {
      hasLeft = true;
    };
  }, [isEnabled, volume]);
}
