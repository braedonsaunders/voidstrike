'use client';

import type { ValidationResult } from '../../config/EditorConfig';
import type { Point } from '../../tools/terrain';
import { ActionButton } from './shared';

export interface CheckState {
  isChecking: boolean;
  result: ValidationResult | null;
  /** The map changed after it was checked. */
  isOutdated: boolean;
  /** What the last automatic fix did. */
  changes: string[] | null;
}

export interface ValidatePanelProps {
  check: CheckState;
  onCheck: () => void;
  onFix: () => void;
  onFocus: (point: Point) => void;
}

export function ValidatePanel({ check, onCheck, onFix, onFocus }: ValidatePanelProps) {
  const { isChecking, result, isOutdated, changes } = check;
  const errors = result?.issues.filter(({ type }) => type === 'error').length ?? 0;
  const warnings = (result?.issues.length ?? 0) - errors;

  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-void-300">
        Checks that every player can reach, build on and mine every base, using the same navigation
        as the game.
      </p>
      <ActionButton isPrimary isDisabled={isChecking} onClick={onCheck}>
        {isChecking ? 'Checking…' : 'Check map'}
      </ActionButton>

      {result && !isChecking && (
        <>
          <p
            role="status"
            className={`rounded-md bg-black px-3 py-2 text-sm font-medium ${
              errors ? 'text-red-400' : warnings ? 'text-orange-400' : 'text-green-400'
            }`}
          >
            {errors > 0
              ? `Not playable yet: ${errors} ${errors === 1 ? 'problem' : 'problems'}`
              : warnings > 0
                ? `Playable, with ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`
                : 'Ready to play'}
          </p>
          {isOutdated && (
            <p className="text-[11px] text-orange-400">
              The map has changed since this check.
            </p>
          )}
          <ul className="space-y-1">
            {result.issues.map(({ type, message, location }, index) => (
              <li key={index}>
                <button
                  disabled={!location}
                  onClick={() => location && onFocus(location)}
                  title={location && 'Show on the map'}
                  className={`w-full rounded-md border-l-2 bg-black px-2 py-1.5 text-left text-xs enabled:hover:bg-white/10 ${
                    type === 'error' ? 'border-red-400' : 'border-orange-400'
                  }`}
                >
                  {message}
                </button>
              </li>
            ))}
          </ul>
          {result.issues.length > 0 && (
            <ActionButton onClick={onFix}>Fix automatically</ActionButton>
          )}
        </>
      )}

      {changes && (
        <div className="text-[11px] text-void-300">
          {changes.length === 0
            ? 'Nothing could be fixed automatically.'
            : changes.map((change) => <p key={change}>{change}</p>)}
        </div>
      )}
    </div>
  );
}
