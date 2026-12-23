import { RACES } from '@/data/races';

interface RaceCardsProps {
  race: string;
  isReadOnly: boolean;
  onChange: (race: string) => void;
}

/** Whom the player leads, with a face to go with it. */
export function RaceCards({ race, isReadOnly, onChange }: RaceCardsProps) {
  return (
    <div role="group" aria-label="Your race" className="grid shrink-0 grid-cols-3 gap-3">
      {RACES.map(({ id, name, description }) => (
        <button
          key={id}
          data-race={id}
          data-sound={`race_${id}`}
          aria-label={name}
          aria-pressed={race === id}
          disabled={isReadOnly}
          onClick={() => onChange(id)}
          className="race-theme race-card"
          style={{ backgroundImage: `url(/art/race_${id}.webp)` }}
        >
          <span className="race-card-text">
            <strong>{name}</strong>
            <span>{description}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
