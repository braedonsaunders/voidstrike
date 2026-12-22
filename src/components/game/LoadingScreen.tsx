'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { KeyArt } from '@/components/ui/KeyArt';

interface LoadingScreenProps {
  mapName: string;
  biome: string;
  progress: number;
  status: string;
  onComplete?: () => void;
}

const FADE_MS = 500;
const TIP_MS = 5000;

const TIPS = [
  'Hold Shift to give several orders in a row.',
  'Ctrl and a number remembers the selected units. Press the number to get them back.',
  'Units on high ground see farther than units below them.',
  'Two workers per mineral patch is ideal. More of them only get in each other’s way.',
  'Watch towers show the area around them to whoever stands next to them.',
  'Fabricators of the Dominion can repair buildings and vehicles.',
  'Buildings of the Synthesis stop working when the Conduits around them fall.',
  'Set the rally point of a Gateway in any power field, and its warriors appear right there.',
  'Matriarchs of the Swarm plant Tendrils, which spread the living ground creatures run faster on.',
  'Bloaters burst when they attack. Send them where enemies stand close together.',
  'Attack-move makes an army fight whatever it meets on the way.',
];

/** The same for the whole visit, because the page and the match each show this screen. */
const FIRST_TIP = Math.floor(Math.random() * TIPS.length);

/** Shown while a match is being set up. Light on purpose, so that the match gets all the power. */
export function LoadingScreen({
  mapName,
  biome,
  progress,
  status,
  onComplete,
}: LoadingScreenProps) {
  const [tip, setTip] = useState(FIRST_TIP);
  const isDone = progress >= 100;
  const hasFailed = status.startsWith('Error');

  useEffect(() => {
    const timer = setInterval(() => setTip((current) => (current + 1) % TIPS.length), TIP_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isDone) return;
    const timer = setTimeout(() => onComplete?.(), FADE_MS);
    return () => clearTimeout(timer);
  }, [isDone, onComplete]);

  return (
    <div
      className="absolute inset-0 z-50 bg-black transition-opacity ease-in"
      style={{ opacity: isDone ? 0 : 1, transitionDuration: `${FADE_MS}ms` }}
    >
      <KeyArt name={`loading_${biome}`}>
        <div className="absolute inset-x-0 bottom-0 p-8 md:p-14">
          <h1 className="font-display text-3xl font-semibold tracking-wide text-white md:text-5xl">
            {mapName}
          </h1>
          <p className="mt-3 h-6 max-w-2xl text-sm text-white/70 md:text-base">{TIPS[tip]}</p>

          <div
            role="progressbar"
            aria-label="Loading"
            aria-valuenow={Math.round(progress)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-8 h-1 w-full overflow-hidden rounded-full bg-white/15"
          >
            <div
              className="h-full rounded-full bg-accent-bright transition-[width] duration-300 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="mt-3 flex justify-between text-xs tabular-nums text-white/50">
            <span className={hasFailed ? 'text-red-400' : undefined}>{status}</span>
            <span>{Math.round(progress)}%</span>
          </div>

          {hasFailed && (
            <div className="mt-5 flex gap-3 text-sm">
              <button
                onClick={() => window.location.reload()}
                className="rounded-sm bg-void-600 px-4 py-2 hover:bg-accent"
              >
                Try again
              </button>
              <Link
                href="/game/setup"
                className="rounded-sm bg-white/10 px-4 py-2 hover:bg-white/20"
              >
                Back to setup
              </Link>
            </div>
          )}
        </div>
      </KeyArt>
    </div>
  );
}
