'use client';

import { Maximize, Minimize, Volume2, VolumeX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { MUSIC_BUTTON_ATTRIBUTE, MusicPlayer } from '@/audio/MusicPlayer';
import { InstallAppButton } from '@/components/pwa/InstallPrompt';
import { KeyArt } from '@/components/ui/KeyArt';
import { useHomeMusic } from '@/hooks/useHomeMusic';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useUIStore } from '@/store/uiStore';

const ICON_BUTTON =
  'flex h-10 w-10 items-center justify-center rounded-md bg-black/30 text-white/80 ' +
  'backdrop-blur-xs transition-colors hover:bg-black/60 hover:text-white';
const SECONDARY_BUTTON =
  'rounded-md bg-black/35 px-6 py-3.5 text-sm font-medium text-white/90 backdrop-blur-xs ' +
  'transition-colors hover:bg-black/60 hover:text-white';

const FACTS = [
  '3 races',
  '42 units',
  '40 buildings',
  '6 maps and an editor',
  'Computer and online opponents',
];

export default function Home() {
  // The server does not know the player's settings, so they apply once the page has loaded
  const [hasMounted, setHasMounted] = useState(false);
  const router = useRouter();
  const startBattleSimulator = useGameSetupStore((state) => state.startBattleSimulator);
  const isMusicWanted = useUIStore((state) => state.musicEnabled);
  const musicVolume = useUIStore((state) => state.musicVolume);
  const toggleMusic = useUIStore((state) => state.toggleMusic);
  const isFullscreen = useUIStore((state) => state.isFullscreen);
  const toggleFullscreen = useUIStore((state) => state.toggleFullscreen);
  const setFullscreen = useUIStore((state) => state.setFullscreen);
  const isMusicBlocked = useSyncExternalStore(
    MusicPlayer.subscribe,
    MusicPlayer.isBlocked,
    () => false
  );
  // Shows what can be heard: until the first click, browsers keep pages silent
  const isMusicOn = !hasMounted || (isMusicWanted && !isMusicBlocked);

  useHomeMusic(isMusicWanted, musicVolume);

  useEffect(() => {
    setHasMounted(true); // eslint-disable-line react-hooks/set-state-in-effect -- see above
    const update = () => setFullscreen(!!document.fullscreenElement);
    update();
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, [setFullscreen]);

  const handleMusicToggle = () => {
    if (isMusicBlocked) {
      MusicPlayer.unblock();
      return;
    }
    toggleMusic();
    MusicPlayer.setMuted(isMusicWanted);
    if (isMusicWanted) MusicPlayer.pause();
    else MusicPlayer.startOrResume();
  };

  return (
    <main className="relative h-screen">
      <KeyArt name="home" focus="70% 50%">
        <div className="absolute inset-0 bg-linear-to-r from-black/75 via-black/20 to-transparent" />

        <nav className="absolute right-6 top-6 flex gap-2">
          <button
            onClick={handleMusicToggle}
            {...{ [MUSIC_BUTTON_ATTRIBUTE]: true }}
            className={ICON_BUTTON}
            aria-label={isMusicOn ? 'Mute music' : 'Play music'}
            title={isMusicOn ? 'Mute music' : 'Play music'}
          >
            {isMusicOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
          </button>
          <button
            onClick={toggleFullscreen}
            className={ICON_BUTTON}
            aria-label={isFullscreen ? 'Leave full screen' : 'Full screen'}
            title={isFullscreen ? 'Leave full screen' : 'Full screen'}
          >
            {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
          </button>
          <InstallAppButton className={ICON_BUTTON} iconClassName="h-4 w-4" />
        </nav>

        <div className="absolute inset-y-0 left-0 flex w-full max-w-3xl flex-col justify-end p-8 pb-12 md:p-16">
          <h1 className="font-display text-5xl font-bold tracking-tight text-white sm:text-7xl lg:text-8xl">
            VOIDSTRIKE
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-white/80">
            Build a base, raise an army and break your opponent. Real-time strategy that runs right
            here in your browser.
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              href="/game/setup"
              className="rounded-md bg-accent px-10 py-3.5 font-display text-base font-semibold tracking-wide text-white transition-colors hover:bg-accent-bright"
            >
              Play
            </Link>
            <button
              onClick={() => {
                startBattleSimulator();
                router.push('/game');
              }}
              className={SECONDARY_BUTTON}
            >
              Battle Simulator
            </button>
            <button
              onClick={() => router.push('/game/setup/editor?new=true')}
              className={SECONDARY_BUTTON}
            >
              Map Editor
            </button>
          </div>

          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-1 text-sm text-white/50">
            {FACTS.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
        </div>
      </KeyArt>
    </main>
  );
}
