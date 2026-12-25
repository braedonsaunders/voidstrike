/** The edges of a helmet, a shell of light, or eyelids, depending on whose eyes these are. */
export function VisorFrame({ race }: { race: string }) {
  if (race === 'swarm') {
    return (
      <svg aria-hidden className="pilot-visor" viewBox="0 0 1600 900" preserveAspectRatio="none">
        <defs>
          <radialGradient id="pilot-flesh" cx="50%" cy="46%" r="72%">
            <stop offset="70%" stopColor="#1a0408" stopOpacity="0" />
            <stop offset="88%" stopColor="#2a060c" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#120206" stopOpacity="0.96" />
          </radialGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#pilot-flesh)" />
        <g className="pilot-veins" fill="none" stroke="#a02838" strokeLinecap="round">
          <path strokeWidth="7" d="M-10 90 C 90 130 120 60 210 40 S 330 20 390 -10" />
          <path strokeWidth="4" d="M70 112 C 110 180 90 230 60 290 S 40 380 -10 420" />
          <path strokeWidth="3" d="M150 72 C 190 110 210 120 270 116" />
          <path strokeWidth="7" d="M1610 90 C 1510 130 1480 60 1390 40 S 1270 20 1210 -10" />
          <path strokeWidth="4" d="M1530 112 C 1490 180 1510 230 1540 290 S 1560 380 1610 420" />
          <path strokeWidth="3" d="M1450 72 C 1410 110 1390 120 1330 116" />
          <path strokeWidth="8" d="M-10 800 C 110 770 170 830 280 850 S 420 880 470 910" />
          <path strokeWidth="4" d="M100 790 C 110 730 70 690 40 640" />
          <path strokeWidth="8" d="M1610 800 C 1490 770 1430 830 1320 850 S 1180 880 1130 910" />
          <path strokeWidth="4" d="M1500 790 C 1490 730 1530 690 1560 640" />
        </g>
      </svg>
    );
  }
  if (race === 'synthesis') {
    return (
      <svg aria-hidden className="pilot-visor" viewBox="0 0 1600 900" preserveAspectRatio="none">
        <defs>
          <radialGradient id="pilot-shell" cx="50%" cy="48%" r="74%">
            <stop offset="74%" stopColor="#04201f" stopOpacity="0" />
            <stop offset="100%" stopColor="#031514" stopOpacity="0.8" />
          </radialGradient>
        </defs>
        <rect width="1600" height="900" fill="url(#pilot-shell)" />
        <g fill="none" stroke="#e8c37a">
          <path strokeWidth="2.5" opacity="0.75" d="M40 230 C 20 380 20 520 40 670" />
          <path strokeWidth="2.5" opacity="0.75" d="M1560 230 C 1580 380 1580 520 1560 670" />
          <path strokeWidth="1.5" opacity="0.5" d="M58 290 C 44 400 44 500 58 610" />
          <path strokeWidth="1.5" opacity="0.5" d="M1542 290 C 1556 400 1556 500 1542 610" />
          <path strokeWidth="2.5" opacity="0.6" d="M560 12 Q 800 38 1040 12" />
          <path strokeWidth="2.5" opacity="0.6" d="M480 888 Q 800 862 1120 888" />
        </g>
        <g fill="#6ff5e2" className="pilot-gems">
          <path d="M30 450 L38 432 L46 450 L38 468 Z" />
          <path d="M1570 450 L1562 432 L1554 450 L1562 468 Z" />
          <path d="M800 20 L812 27 L800 34 L788 27 Z" />
        </g>
      </svg>
    );
  }
  return (
    <svg aria-hidden className="pilot-visor" viewBox="0 0 1600 900" preserveAspectRatio="none">
      <defs>
        <linearGradient id="pilot-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0c1116" />
          <stop offset="60%" stopColor="#1b242d" />
          <stop offset="100%" stopColor="#0a0e12" />
        </linearGradient>
        <radialGradient id="pilot-glass" cx="50%" cy="46%" r="76%">
          <stop offset="74%" stopColor="#02070c" stopOpacity="0" />
          <stop offset="100%" stopColor="#02070c" stopOpacity="0.85" />
        </radialGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#pilot-glass)" />
      <g fill="url(#pilot-metal)">
        <path d="M0 0 H1600 V16 C1420 24 1330 16 1230 8 L1190 20 H410 L370 8 C270 16 180 24 0 16 Z" />
        <path d="M0 900 V700 C30 742 34 800 74 836 C150 880 330 888 520 892 L560 900 Z" />
        <path d="M1600 900 V700 C1570 742 1566 800 1526 836 C1450 880 1270 888 1080 892 L1040 900 Z" />
        <path d="M0 0 H22 C10 220 8 560 16 740 L0 760 Z" />
        <path d="M1600 0 H1578 C1590 220 1592 560 1584 740 L1600 760 Z" />
      </g>
      <g fill="none" stroke="#5b7183" strokeWidth="1.6" opacity="0.75">
        <path d="M0 700 C30 742 34 800 74 836 C150 880 330 888 520 892" />
        <path d="M1600 700 C1570 742 1566 800 1526 836 C1450 880 1270 888 1080 892" />
        <path d="M0 16 C180 24 270 16 370 8 L410 20 H1190 L1230 8 C1330 16 1420 24 1600 16" />
      </g>
    </svg>
  );
}
