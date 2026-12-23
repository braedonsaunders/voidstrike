'use client';

import { Maximize, Minimize, Volume2, VolumeX } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MUSIC_BUTTON_ATTRIBUTE, MusicPlayer } from '@/audio/MusicPlayer';
import { TitleLogo } from '@/components/home/TitleLogo';
import { InstallAppButton } from '@/components/pwa/InstallPrompt';
import { KeyArt } from '@/components/ui/KeyArt';
import { useHomeMusic } from '@/hooks/useHomeMusic';
import { useGameSetupStore } from '@/store/gameSetupStore';
import { useUIStore } from '@/store/uiStore';

const HomeStage = dynamic(
  () => import('@/components/home/HomeStage').then((module) => module.HomeStage),
  { ssr: false }
);

const ICON_BUTTON =
  'flex h-10 w-10 items-center justify-center rounded-md bg-black/30 text-white/80 ' +
  'backdrop-blur-xs transition-colors hover:bg-black/60 hover:text-white';

/** The logo has the screen to itself until the battle is ready, but not for longer than this. */
const LONGEST_INTRO_MS = 4500;
/** How long it takes to appear. */
const SHORTEST_INTRO_MS = 1900;

export default function Home() {
  // The server does not know the player's settings, so they apply once the page has loaded
  const [hasMounted, setHasMounted] = useState(false);
  const [isIntro, setIsIntro] = useState(true);
  const [hasBattle, setHasBattle] = useState<boolean | null>(null);
  const openedAt = useRef(0);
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

  // Anyone who has seen it before can go straight to the menu
  useEffect(() => {
    const end = (): void => setIsIntro(false);
    openedAt.current ||= performance.now();
    const length = hasBattle === null ? LONGEST_INTRO_MS : SHORTEST_INTRO_MS;
    const timer = window.setTimeout(end, openedAt.current + length - performance.now());
    window.addEventListener('pointerdown', end);
    window.addEventListener('keydown', end);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', end);
      window.removeEventListener('keydown', end);
    };
  }, [hasBattle]);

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
    <main
      data-race="dominion"
      data-intro={isIntro}
      className="race-theme home-page relative h-screen overflow-hidden bg-black"
    >
      {(isIntro || !hasBattle) && <div className="home-void" />}
      {/* Only for those who cannot see the battle, or asked for less movement */}
      {hasBattle === false && <KeyArt name="home" focus="70% 50%" />}
      <HomeStage isShown={!isIntro} onSettled={setHasBattle} />
      <div className="home-shade" />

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

      <div className="absolute inset-y-0 left-0 flex w-full max-w-xl max-sm:pt-20! flex-col justify-between p-[clamp(32px,3.6vw,56px)]">
        <TitleLogo isCentered={isIntro} />

        <nav
          aria-label="Main menu"
          inert={isIntro}
          className="home-menu flex w-full max-w-sm flex-col gap-3"
        >
          <Link href="/game/setup" className="home-button home-button-primary">
            <span>Play</span>
            <small>Against the computer or friends</small>
          </Link>
          <button
            onClick={() => {
              startBattleSimulator();
              router.push('/game');
            }}
            className="home-button"
          >
            <span>Battle Simulator</span>
            <small>Pit any armies against each other</small>
          </button>
          <button
            onClick={() => router.push('/game/setup/editor?new=true')}
            className="home-button"
          >
            <span>Map Editor</span>
            <small>Build your own battlefield</small>
          </button>
          <p className="hidden text-sm text-amber-200/90 pointer-coarse:block">
            Made for a mouse and a keyboard, so best played on a computer.
          </p>
        </nav>
      </div>
    </main>
  );
}
