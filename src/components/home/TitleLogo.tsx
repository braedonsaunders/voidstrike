const TITLE = 'VOIDSTRIKE';
const LETTER_DELAY_MS = 60;

interface TitleLogoProps {
  /** In the middle of the screen and larger, before it makes room for the menu. */
  isCentered: boolean;
}

/** The name of the game: it strikes into view letter by letter, and light runs over it. */
export function TitleLogo({ isCentered }: TitleLogoProps) {
  return (
    <header className="title-logo" data-centered={isCentered}>
      <h1 aria-label="Voidstrike" className="title-name font-display">
        <span aria-hidden>
          {[...TITLE].map((letter, i) => (
            <span
              key={i}
              className="title-letter"
              style={{ animationDelay: `${i * LETTER_DELAY_MS}ms` }}
            >
              {letter}
            </span>
          ))}
        </span>
        <span aria-hidden className="title-glow">
          {TITLE}
        </span>
        <span aria-hidden className="title-sheen">
          {TITLE}
        </span>
        <span aria-hidden className="title-strike" />
      </h1>
      <div className="title-line" />
      <p className="title-genre font-display">Real-time strategy</p>
    </header>
  );
}
