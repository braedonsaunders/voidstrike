# Sound

Everything that can be heard is a file in `public/audio` and an entry in one of three
lists. Adding or replacing a sound rarely needs code.

| List                 | What is in it                                                        |
| -------------------- | -------------------------------------------------------------------- |
| `sounds.config.json` | Effects, announcements, ambience: file, volume, how often, how far   |
| `voices.config.json` | What each unit says when selected, ordered, attacking, ready, fed up |
| `music.config.json`  | Which folders of music play when                                     |

`tests/data/sounds.test.ts` fails when a file is missing, or when a unit, building or
ability has no sound. Files are cached forever: raise `CACHE_VERSION` in `public/sw.js`
when one changes without a new name.

## How sounds are chosen

- A sound can list several files in `url`. One is picked at random, never the same twice
  in a row, and `pitch` lets it stray a little, so that twenty rifles do not sound like one.
- `race` marks what only one race needs. A match loads the sounds of the races in it, and
  the voices of the player's own race.
- `cooldown`, `clusterRadius` and `maxInstances` keep large battles from becoming noise.
- Nothing is heard from under the fog of war.

| What happens                  | Sound                                                       |
| ----------------------------- | ----------------------------------------------------------- |
| A unit or building shoots     | `weaponSound` in its definition                             |
| Something is hit              | Depends on what the target is made of, see `getHitSound`    |
| A unit dies                   | `deathSound` in its definition                              |
| An ability is used            | `ability_<id>`                                              |
| A building is selected        | `select_<id>`                                               |
| Placing, finishing, losing it | `place_<race>`, `done_<race>`, `building_down_<race>`       |
| Work near the screen's middle | `mine_<race>`, `work_*`, see `WorkSounds.ts`                |
| News for the player           | `announce_<race>_<line>`, one at a time, see `Announcer.ts` |
| Buttons in menus              | `ui/press_<race>`, or what `data-sound` asks for            |

## Voices

A group speaks with the voice of its most valuable unit. Whoever selects the same unit
over and over hears one of its `annoyed` lines.

- **Dominion:** people. Those on ships talk through a radio.
- **Synthesis:** machines that woke up. Each has a character of its own, from the shy
  Wisp to the ancient Monolith, and a shimmer of metal and echo in the voice.
- **Swarm:** creatures do not speak. Each has its own growls, and only the mother of the
  hive, who makes the announcements, uses words.

## Making more

Recordings come from ElevenLabs. The scripts, with every line and every description, are
in the folder `audio` of the art pipeline, which is not part of this repository:
`lines.py` and `sounds.py` hold the texts, `make_voices.py` and `make_sounds.py` record
several takes of each, and `export.py` picks the best, adds the effect of the race, evens
out the loudness and writes the files here.

- Effects and voices: MP3, mono, 44.1 kHz, about 96 kbit/s, no silence at the start.
- Ambience: MP3, stereo, a seamless loop. Music: MP3, stereo, 192 kbit/s.
