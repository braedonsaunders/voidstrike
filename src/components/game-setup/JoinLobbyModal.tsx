'use client';

import { BaseModal } from '@/components/game/BaseModal';

interface JoinLobbyModalProps {
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  joinCode: string;
  onJoinCodeChange: (code: string) => void;
  lobbyStatus: string;
  lobbyError: string | null;
  onJoin: () => void;
  onClose: () => void;
}

export function JoinLobbyModal({
  playerName,
  onPlayerNameChange,
  joinCode,
  onJoinCodeChange,
  lobbyStatus,
  lobbyError,
  onJoin,
  onClose,
}: JoinLobbyModalProps) {
  const field =
    'w-full rounded-md border border-(--console-edge) bg-black/50 px-3 py-2 text-white ' +
    'placeholder:text-white/25 focus:border-(--console-glow) focus:outline-hidden';
  return (
    <BaseModal title="Join a match" isOpen onClose={onClose} width="380px">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onJoin();
        }}
        className="space-y-4"
      >
        <label className="block text-sm text-white/70">
          Your name
          <input
            value={playerName}
            onChange={(event) => onPlayerNameChange(event.target.value)}
            placeholder="Enter your name"
            className={`${field} mt-1`}
          />
        </label>
        <label className="block text-sm text-white/70">
          Code from your friend
          <input
            value={joinCode}
            onChange={(event) => onJoinCodeChange(event.target.value.toUpperCase())}
            placeholder="XXXX"
            maxLength={4}
            className={`${field} mt-1 text-center font-mono text-3xl uppercase tracking-[0.4em]`}
          />
        </label>
        <p role="status" className="min-h-5 text-center text-sm text-white/60">
          {lobbyError ? <span className="text-red-300">{lobbyError}</span> : null}
          {!lobbyError && lobbyStatus === 'joining' && 'Looking for the match…'}
        </p>
        <button
          type="submit"
          disabled={joinCode.length !== 4 || lobbyStatus === 'joining'}
          className="menu-button menu-button-primary w-full !justify-center disabled:pointer-events-none disabled:opacity-40"
        >
          Join
        </button>
      </form>
    </BaseModal>
  );
}
