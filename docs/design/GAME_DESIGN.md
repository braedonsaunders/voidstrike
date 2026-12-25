# VOIDSTRIKE - Design Document

## Overview

VOIDSTRIKE is a browser-based real-time strategy game built with modern web technologies. It features 3D graphics, competitive multiplayer, and deep strategic gameplay.

## Core Vision

**"Zero-friction competitive RTS"** - Click and play from any browser, no downloads required.

## Pace

Matches are larger and start faster than in the classics of the genre:

- Up to 300 supply per player. Bases provide 16, supply buildings 12.
- Everybody starts with 12 workers and 150 minerals, enough to train and build at once.
- The Orbital Station of the Dominion drops drones that gather four times as much as a worker.
  The computer relies on them, like on the boosts of the other races.
- The first soldiers appear after about 80 seconds, and matches between hard computer
  opponents take around 12 minutes.

## Races

Three races share the same resources, workers and controls, and differ in how they
build, survive and win. Everything about them is data in `public/data/factions/`.

|                    | Dominion                         | Synthesis                                | Swarm                              |
| ------------------ | -------------------------------- | ---------------------------------------- | ---------------------------------- |
| **Theme**          | Military industry                | Machines that woke up                    | A hive that devours worlds         |
| **Army**           | Versatile, best behind its tanks | Few units, strong and expensive          | Many units, cheap and fast         |
| **Construction**   | A worker builds                  | Arrives by itself, the worker can leave  | The worker turns into the building |
| **Where to build** | Anywhere                         | In a power field                         | On growth                          |
| **Survival**       | Repair, healing, walls, bunkers  | Shields recover after 5 seconds of peace | Everything heals all the time      |
| **Its own trick**  | Siege modes, buildings can fly   | Warps infantry into any power field      | Runs 30% faster on growth          |

### The Synthesis

- **Power.** Sanctums and Conduits power the ground around them at once. A building
  without power stands still: it neither trains, researches nor shoots. Losing one
  Conduit can switch off half a base.
- **Shields.** Damage hits shields first. They start to recover 5 seconds after the last
  hit, health never does.
- **Warping in.** Units of a Gateway or Foundry appear at its rally point if that lies in
  a power field. Everywhere else they walk there.

| Unit          | Cost      | Supply | HP        | Armor | Speed | Range | Damage      | Role                                                                 |
| ------------- | --------- | ------ | --------- | ----- | ----- | ----- | ----------- | -------------------------------------------------------------------- |
| **Attendant** | 50m       | 1      | 20 + 20   | 0     | 4.8   | 1     | 5 × 0.7/s   | Gathers resources and opens the gates through which buildings arrive |
| **Acolyte**   | 100m      | 2      | 80 + 45   | 0     | 3.9   | 1     | 12 × 0.83/s | Sturdy swordsman                                                     |
| **Sentinel**  | 125m/50p  | 2      | 70 + 50   | 1     | 4.1   | 6     | 13 × 0.75/s | Hovering marksman                                                    |
| **Shade**     | 125m/125p | 2      | 40 + 80   | 1     | 4.2   | 1     | 45 × 0.6/s  | Assassin that is always cloaked                                      |
| **Arbiter**   | 50m/150p  | 2      | 40 + 60   | 0     | 3.4   | 6     | 8 × 0.6/s   | Psionic sage                                                         |
| **Aegis**     | 275m/100p | 4      | 190 + 90  | 1     | 3.6   | 6     | 20 × 1.0/s  | Towering guardian with twin cannons that shred armor                 |
| **Lancer**    | 150m/125p | 3      | 110 + 80  | 1     | 5.4   | 7     | 20 × 0.62/s | Fast hover tank with a piercing beam                                 |
| **Monolith**  | 300m/200p | 6      | 180 + 120 | 1     | 2.6   | 11    | 40 × 0.35/s | Slow siege engine that outranges every defense                       |
| **Wisp**      | 25m/75p   | 1      | 30 + 20   | 0     | 3.6   | -     | -           | Tiny cloaked observer that sees hidden enemies                       |
| **Seraph**    | 150m/100p | 2      | 85 + 70   | 0     | 5.6   | 6     | 11 × 0.9/s  | Swift fighter that hunts other aircraft                              |
| **Eclipse**   | 225m/175p | 4      | 160 + 120 | 1     | 3.7   | 6     | 26 × 0.6/s  | Heavy gunship against tanks, buildings and warships                  |
| **Empyrean**  | 500m/375p | 8      | 460 + 420 | 3     | 2.5   | 9     | 31 × 0.85/s | Flagship, restores the shields of the fleet around it                |
| **Halo**      | 375m/275p | 6      | 300 + 240 | 2     | 3.0   | 8     | 23 × 0.85/s | Majestic warship                                                     |

| Building      | Cost      | Size | HP         | Requires | What it does                                                                   |
| ------------- | --------- | ---- | ---------- | -------- | ------------------------------------------------------------------------------ |
| **Sanctum**   | 400m      | 5×5  | 1000 + 750 | -        | Main structure. Summons Attendants and powers the ground around it.            |
| **Conduit**   | 100m      | 2×2  | 200 + 200  | -        | Provides supply and the power that other buildings need.                       |
| **Siphon**    | 75m       | 2×2  | 300 + 300  | -        | Draws plasma from a geyser.                                                    |
| **Gateway**   | 175m      | 3×3  | 500 + 500  | Conduit  | Warps in infantry. Set its rally point in a power field and they appear there. |
| **Archive**   | 150m      | 3×3  | 550 + 550  | Gateway  | Knowledge of ages. Improves weapons, armor and shields.                        |
| **Foundry**   | 150m/100p | 3×3  | 550 + 550  | Gateway  | Assembles hovering war machines.                                               |
| **Obelisk**   | 125m      | 2×2  | 150 + 150  | Archive  | Defense tower. Hits ground and air, and reveals hidden enemies.                |
| **Reliquary** | 150m/100p | 3×3  | 500 + 500  | Gateway  | Home of the sages. Unlocks psionic warriors.                                   |
| **Starforge** | 150m/150p | 3×3  | 600 + 600  | Foundry  | Shapes aircraft and warships out of light.                                     |

| Ability             | Used by | Energy | Effect                                                                                  |
| ------------------- | ------- | ------ | --------------------------------------------------------------------------------------- |
| **Phase Step**      | Acolyte | -      | Step through space to a nearby place (research first)                                   |
| **Psionic Storm**   | Arbiter | 75     | A storm that hurts everything in an area for 3 seconds, friend and foe (research first) |
| **Restore Shields** | Arbiter | 50     | Restore 60 shields to nearby units                                                      |
| **Overcharge**      | Sanctum | 50     | A production building works 60% faster for 15 seconds                                   |
| **Recall**          | Halo    | 75     | Bring your units from anywhere to this ship                                             |

### The Swarm

- **Growth.** Hives and Tendrils spread living ground, slowly, and it dies when they do.
  Creatures on it are 30% faster, no matter whose growth it is.
- **Morphing.** Workers are used up by the building they turn into, so the Swarm has to
  keep training them.
- **Broods.** Rippers hatch in pairs.
- **Regeneration.** Creatures and buildings heal slowly, buried Stalkers quickly.

| Unit            | Cost      | Supply | HP  | Armor | Speed | Range | Damage      | Role                                                          |
| --------------- | --------- | ------ | --- | ----- | ----- | ----- | ----------- | ------------------------------------------------------------- |
| **Grub**        | 50m       | 1      | 40  | 0     | 4.8   | 1     | 5 × 0.7/s   | Gathers resources and grows into buildings                    |
| **Ripper**      | 50m for 2 | 1      | 28  | 0     | 5.2   | 1     | 4 × 0.9/s   | Fast claws that hatch in pairs                                |
| **Spitter**     | 75m/25p   | 1      | 80  | 0     | 4.4   | 5     | 9 × 0.75/s  | Sprays acid at ground and air                                 |
| **Bloater**     | 25m/25p   | 0.5    | 30  | 0     | 4.9   | 1     | 30 × 1/s    | Runs at the enemy and bursts, dissolving everything around it |
| **Stalker**     | 100m/75p  | 2      | 110 | 1     | 4.3   | 6     | 18 × 0.6/s  | Ambusher that strikes from under the ground                   |
| **Ravager**     | 125m/100p | 3      | 140 | 1     | 3.4   | 8     | 20 × 0.55/s | Living artillery                                              |
| **Behemoth**    | 300m/200p | 6      | 430 | 2     | 3.7   | 1.6   | 30 × 0.8/s  | A walking mountain                                            |
| **Matriarch**   | 150m      | 2      | 175 | 1     | 2.6   | 5     | 9 × 0.9/s   | Mother of the brood                                           |
| **Drifter**     | 75m       | 1      | 150 | 0     | 2.6   | -     | -           | Slow floating watcher that senses hidden enemies              |
| **Gnat**        | 100m/75p  | 2      | 95  | 0     | 5.8   | 4     | 8 × 1.05/s  | Swarming flyer that dives on workers and stragglers           |
| **Sporecaster** | 150m/125p | 3      | 130 | 1     | 3.2   | 9     | 20 × 0.5/s  | Floating bombardier                                           |
| **Hivelord**    | 300m/250p | 6      | 450 | 2     | 2.5   | 7     | 26 × 0.75/s | Colossal beast of the sky that carries its own swarm          |

| Building          | Cost      | Size | HP   | Requires     | What it does                                                       |
| ----------------- | --------- | ---- | ---- | ------------ | ------------------------------------------------------------------ |
| **Hive**          | 350m      | 5×5  | 1500 | -            | Heart of the brood. Hatches Grubs and feeds the growth around it.  |
| **Warren**        | 75m       | 2×2  | 350  | -            | Burrows in which the brood sleeps. Provides supply.                |
| **Gullet**        | 50m       | 2×2  | 500  | -            | Swallows plasma from a geyser.                                     |
| **Spawning Pit**  | 175m      | 3×3  | 900  | Warren       | Hatches the small and the quick.                                   |
| **Evolution Den** | 75m       | 3×3  | 750  | Spawning Pit | Breeds sharper claws and thicker hides.                            |
| **Bone Forge**    | 150m/100p | 3×3  | 1100 | Spawning Pit | Raises the great beasts of the brood.                              |
| **Aerie**         | 150m/125p | 3×3  | 850  | Spawning Pit | Nest of everything that flies.                                     |
| **Thornspire**    | 100m      | 2×2  | 300  | Spawning Pit | Lashes out at anything that comes near, and senses hidden enemies. |
| **Tendril**       | Matriarch | 1×1  | 75   | -            | Root node that spreads growth. Planted by a Matriarch.             |

| Ability           | Used by   | Energy | Effect                                                                               |
| ----------------- | --------- | ------ | ------------------------------------------------------------------------------------ |
| **Burst**         | Bloater   | -      | Burst right here, dissolving everything around                                       |
| **Burrow**        | Stalker   | -      | Hide under the ground, heal quickly and strike whatever comes close (research first) |
| **Acid Barrage**  | Ravager   | -      | Lob acid that burns an area on the ground                                            |
| **Plant Tendril** | Matriarch | 25     | Grow a root node that spreads growth                                                 |
| **Mend**          | Matriarch | 50     | Heal 100 health of a creature                                                        |
| **Quicken**       | Matriarch | 25     | A building hatches 60% faster for 25 seconds                                         |
| **Release Gnats** | Hivelord  | 75     | Release three Gnats that live for 25 seconds                                         |

### Balance

`npx tsx scripts/duels.mts <race> <race>` lets equally expensive groups of units fight,
`npx tsx scripts/balance.mts` whole matches between computers, on every map and from both
sides. Neither replaces playing, but both show quickly when a number is far off.

## Resource System

### Primary Resources

1. **Minerals** - Basic resource, abundant
2. **Plasma** - Advanced resource, limited

### Economy Flow

```
Workers -> Resource Nodes -> Storage -> Production
```

### Worker Saturation

Each resource node displays worker assignment status with floating labels showing "X/Y" (current/optimal):

| Resource Type | Optimal Workers | Max Useful Workers | Label Color                             |
| ------------- | --------------- | ------------------ | --------------------------------------- |
| **Minerals**  | 2 per patch     | 3 per patch        | Green when saturated, Yellow when under |
| **Plasma**    | 3 per geyser    | 3 per geyser       | Green when saturated, Yellow when under |

- **Green (X/Y)**: Optimal saturation reached - maximum efficiency
- **Yellow (X/Y)**: Undersaturated - workers needed for optimal income
- **Gray (0/Y)**: No workers assigned

AI prioritizes filling extractors to 3 workers first, then distributes workers evenly across mineral patches (2 per patch optimal, 3 maximum).

## Combat System

### Auto-Attack Behavior

Units automatically engage enemies based on their state:

| Unit State        | Target Acquisition        | Notes                                                                          |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------ |
| **Idle**          | Within attack range + 5 m | Further when others fight close by, and everybody in sight for 3 s after a hit |
| **Hold Position** | Within attack range only  | Won't move to engage                                                           |
| **Patrolling**    | Within sight range        | Engages then resumes patrol                                                    |
| **Attack-Moving** | Within sight range        | Engages then resumes move                                                      |

**Targeting Priority** (higher = attacked first):

1. Devastators, Dreadnoughts, Colossus (90-100) - High threat units
2. Specters, Operatives, Breachers (70-85) - Tactical threats
3. Troopers, Scorchers, Valkyries (50-60) - Standard combat
4. Vanguards, Lifters (40-45) - Support units
5. Buildings (30) - Structures
6. Workers (10) - Lowest priority

Target scoring also considers:

- **Distance** - Closer enemies are prioritized
- **Health** - Damaged enemies are prioritized

### Attack Targeting Types

Units have restrictions on what they can attack based on air/ground targeting:

| Target Type      | Can Attack Ground | Can Attack Air | Example Units                                                        |
| ---------------- | ----------------- | -------------- | -------------------------------------------------------------------- |
| **Ground & Air** | ✅                | ✅             | Trooper, Breacher, Colossus, Specter, Dreadnought (continuous laser) |
| **Ground Only**  | ✅                | ❌             | Fabricator, Scorcher, Devastator, Valkyrie (Assault Mode)            |
| **Air Only**     | ❌                | ✅             | Valkyrie (Fighter Mode)                                              |
| **No Attack**    | ❌                | ❌             | Lifter, Overseer                                                     |

**Transform Mode Targeting**: Some units change targeting when transforming:

- **Valkyrie Fighter Mode** (flying): Air only - anti-air specialist
- **Valkyrie Assault Mode** (ground): Ground only - ground assault
- **Devastator/Scorcher**: Ground only in all modes (artillery/flamethrower)

**AI Transform Intelligence**: AI-controlled units intelligently transform based on nearby enemy composition:

- **Valkyrie**: Transforms to Fighter Mode when air enemies present (no ground), Assault Mode when ground enemies present (no air). Uses threat scores for mixed situations.
- **Scorcher**: Transforms to Inferno mode (area-of-effect) when 2+ enemies are nearby, reverts to Scorcher mode (mobile) when no enemies in range.

**AI Counter-Building**: When AI units are attacked by enemies they cannot hit (e.g., air units attacking ground-only troops), the AI urgently prioritizes building anti-air capable units.

### AI Air Unit Control

The AI manages air units as an independent tactical arm:

**Air Combat Units** (Valkyrie, Specter, Dreadnought):

- Separated from ground army during attacks
- Execute flanking maneuvers perpendicular to the main ground attack
- Perform hit-and-run micro (reposition after attacking)
- Disengage automatically when health drops below 30%
- Used for worker harassment between major attacks

**Air Support Units** (Lifter, Overseer):

- Follow the main army at a safe distance behind the centroid
- Provide healing (Lifter) and detection (Overseer) support
- Not included in combat formations

**Valkyrie Transform Intelligence**:

- Switches to Fighter mode when air threats dominate (1.5x threshold)
- Switches to Assault mode when ground threats dominate (1.5x threshold)
- More aggressive mode-switching than previous 2x threshold

### AI Personality System

Each AI player is assigned a personality that determines its strategic behavior, army composition, and build order selection. In multi-AI games, personalities are varied so no two AIs play identically.

| Personality    | Style            | Army                                    |
| -------------- | ---------------- | --------------------------------------- |
| **Balanced**   | Well-rounded     | A bit of everything                     |
| **Economic**   | Greedy expansion | The same, but later and from more bases |
| **Aggressive** | Fast pressure    | Fast and cheap units, raids on workers  |
| **Cheese**     | All-in rush      | The same, but at once                   |
| **Defensive**  | Fortify and tech | Long range and heavy units              |
| **Turtle**     | Slow and steady  | The same, behind towers                 |

What each race wants is described in `src/data/ai/factions/`, and `createFactionAI` turns
it into rules.

Personality affects:

- **Build order selection**: Each personality prefers matching build order styles (e.g., aggressive AI picks aggressive openers)
- **Composition goals**: Per-phase army composition targets that drive production scoring
- **Expansion**: Economic AIs take their second base earlier
- **Attack timing**: More aggressive personalities attack earlier and with smaller armies

### Damage Types

- **Normal** - Standard damage
- **Explosive** - Bonus vs large, reduced vs small
- **Concussive** - Bonus vs small, reduced vs large
- **Psionic** - Ignores armor

### Armor Types

- **Light** - Infantry, workers
- **Armored** - Vehicles, heavy units
- **Massive** - Capital ships, structures
- **Naval** - Ships and submarines

## Naval Combat

### Movement Domains

Units have a movement domain that determines where they can move:

| Domain         | Land | Shallow Water   | Deep Water | Air |
| -------------- | ---- | --------------- | ---------- | --- |
| **Ground**     | ✅   | ✅ (0.6x speed) | ❌         | ❌  |
| **Water**      | ❌   | ❌              | ✅         | ❌  |
| **Amphibious** | ✅   | ✅              | ✅         | ❌  |
| **Air**        | ✅   | ✅              | ✅         | ✅  |

### Docks and ships

- Docks stand in the water with their back to the beach and turn their front to the open sea
  (`getDock`). Placing one near the shore moves it to the closest place where it fits.
  Ships are built inside and sail out of the front. Docks and platforms block ships.
  Platforms stand in open water, and only Mariners get there to build them.
- Waters of less than 600 square meters are ponds and do not count (`src/data/maps/coast.ts`).
- Rocks in the water are obstacles.
- Islands cannot be reached on foot. Buildings that fly and transports get there.
- The computer builds docks on maps with a sea. Its fleet does not march with the army:
  it gathers off the dock, raids whatever stands closest to the water, and turns back
  when most of it is lost (`AIFleetManager.ts`).

### Naval Targeting

| Unit Type          | Can Attack Ground | Can Attack Air | Can Attack Naval |
| ------------------ | ----------------- | -------------- | ---------------- |
| **Ground, melee**  | ✅                | ❌             | ❌               |
| **Ground, ranged** | ✅                | ✅ (varies)    | ✅ (from shore)  |
| **Naval Units**    | ✅ (varies)       | ✅ (varies)    | ✅               |
| **Air Units**      | ✅ (varies)       | ✅ (varies)    | ✅ (if ground)   |

- Whoever shoots at things on the ground also hits ships (`canAttackNaval` in `CombatMixin.ts`;
  a definition can say otherwise).
- Nobody goes after a target on the other side of the shore unless there is a place from which
  it is in range (`src/engine/combat/reach.ts`).
- Amphibious units take the shorter way, through the water or around it, and change between
  the two along beaches (`src/engine/pathfinding/shoreCrossings.ts`).
- Units sent to a place they cannot get to go to the closest one they can.
- A transport with nothing else to do fetches passengers that cannot get to it.

### Torpedo Damage Type

New damage type for anti-ship weapons:

| Torpedo vs | Multiplier |
| ---------- | ---------- |
| Light      | 0.5x       |
| Armored    | 0.75x      |
| Massive    | 1.0x       |
| Naval      | 1.5x       |
| Structure  | 1.25x      |

### Submarine Mechanics

Submarines (Hunter) have special submerge mechanics:

- **Surfaced**: Normal speed, can use deck gun, visible
- **Submerged**: Reduced speed (67%), cloaked, torpedo attacks only
- Detected by: Radar Array, Overseer, other submarines (sonar)

### Shore Bombardment

Naval capital ships (Leviathan) can attack land targets:

- Normal attack range applies to coastal targets
- Shore Bombardment ability: Long-range artillery strike (75 energy)
- Yamato Cannon: 150 damage single target (100 energy)

### Ships of the other races

Docks of the Synthesis bring their own power, and those of the Swarm need no growth.

| Unit         | Race      | From      | Cost      | Supply | HP        | Speed | Range | Role                                 |
| ------------ | --------- | --------- | --------- | ------ | --------- | ----- | ----- | ------------------------------------ |
| **Skimmer**  | Synthesis | Tidegate  | 125m      | 2      | 70 + 60   | 7.6   | 6     | Fast raider that hits everything     |
| **Prism**    | Synthesis | Tidegate  | 200m/125p | 4      | 150 + 120 | 4.3   | 8     | Against ships and aircraft           |
| **Citadel**  | Synthesis | Tidegate  | 375m/275p | 7      | 320 + 260 | 2.6   | 11    | Shells the coast from far away       |
| **Snapper**  | Swarm     | Spawnreef | 75m       | 1      | 70        | 7.4   | 3     | Hatches in pairs, hunts in schools   |
| **Razorfin** | Swarm     | Spawnreef | 150m/75p  | 3      | 210       | 4.8   | 7     | Acid against ships, coasts and wings |
| **Maw**      | Swarm     | Spawnreef | 325m/225p | 6      | 620       | 2.8   | 10    | Lobs acid far onto the land          |

### Dominion Naval Units

| Unit          | Cost      | Supply | HP  | Armor       | Speed | Range | DPS  | Role                 |
| ------------- | --------- | ------ | --- | ----------- | ----- | ----- | ---- | -------------------- |
| **Mariner**   | 75m       | 1      | 60  | 0 (Light)   | 4.5   | 1     | 3.5  | Naval worker         |
| **Stingray**  | 100m      | 2      | 120 | 0 (Light)   | 6.5   | 6     | 7.2  | Fast patrol          |
| **Corsair**   | 150m/75v  | 3      | 200 | 1 (Armored) | 3.5   | 8     | 16.8 | Anti-air frigate     |
| **Leviathan** | 350m/250v | 6      | 500 | 3 (Massive) | 2.25  | 10    | 12.5 | Battlecruiser        |
| **Hunter**    | 200m/150v | 4      | 175 | 1 (Armored) | 3.0   | 7     | 14   | Submarine            |
| **Kraken**    | 200m/100v | 3      | 250 | 2 (Armored) | 3.5   | 6     | 24   | Amphibious transport |

### Dominion Naval Buildings

| Building              | Cost      | Size | HP   | Requirements      | Description                     |
| --------------------- | --------- | ---- | ---- | ----------------- | ------------------------------- |
| **Drydock**           | 200m/100v | 6×6  | 1500 | Forge             | Naval production (at the shore) |
| **Offshore Platform** | 150m      | 3×3  | 800  | Drydock           | Naval supply point (deep water) |
| **Armed Platform**    | +100m/50v | 3×3  | 1000 | Offshore Platform | Defensive upgrade               |

### Naval Tech Tree

**Drydock produces:**

- Mariner, Stingray, Corsair, Kraken
- With an Arsenal: Hunter, Leviathan

**Drydock researches:**

- Naval Weapons 1/2/3
- Naval Armor 1/2/3
- Advanced Sonar (submarines detected at closer range)
- Reinforced Hull (+25 HP to all naval units)

## UI/UX Design

### HUD Layout

```
┌─────────────────────────────────────────┐
│ Resources    │    Game Timer   │ Menu   │
├─────────────────────────────────────────┤
│                                         │
│                                         │
│              GAME VIEWPORT              │
│                                         │
│                                         │
├──────────┬─────────────────┬────────────┤
│ Minimap  │ Selection Panel │ Command    │
│          │                 │ Card       │
└──────────┴─────────────────┴────────────┘
```

### Controls

The game lists every key under Options → Keyboard Shortcuts.

- **Left click** - select. **Drag** - select several. **Double click** - all of that type
- **Right click** - move, attack, mine, repair, board: whatever fits the target
- **Shift** - add to the selection, or queue the order
- **Ctrl+1-9** / **1-9** - set and recall a control group
- **A**, **M**, **P**, **S**, **H** - attack, move, patrol, stop, hold
- **Space** - go to the last alert. **F1** - next idle worker

### Taking Control

Enter, or the button at the portrait, swoops down into the selected unit. It works with all
50 of them:

- Soldiers walk and strafe and hold their own weapon. Vehicles and ships have to turn their
  hull while the turret follows the eyes. Aircraft fly, and can climb.
- Normal strength: the same health, damage, fire rate and speed. Only shots reach further
  than units shoot by themselves, and lose force on the way (40% at the very end).
- With the Heroes rule, off unless the host turns it on, such a unit does twice the damage and
  takes half.
- Number keys use abilities at whatever is in the crosshairs. E gathers, repairs, builds and
  gets in.
- F sends everybody nearby to attack that place, G lets them follow.
- A unit that is busy goes on until somebody takes over with W A S D or the trigger, so one
  can also just look.
- Whoever dies goes on with the next unit after a click.

The base does not wait. Taking control is worth it at the front, and costs attention
everywhere else.

### Command Queuing (Shift-Click)

Hold **Shift** while issuing commands to queue them in sequence:

- Units execute commands in order, proceeding to next when current completes
- Works with: Move, Attack, Attack-Move, Patrol, Gather
- Green waypoint indicators show queued destinations for selected units
- Press **S** (Stop) to clear all queued commands

### Building Placement Queuing (Shift-Click)

Hold **Shift** while placing buildings to queue multiple placements:

- Each shift-click places a building and stays in placement mode
- Green dashed path lines connect queued building positions (rally point style)
- Workers are assigned to each building as they become available
- Release shift and click to place final building and exit placement mode

### Unit Movement Behavior

Units use **magic box detection** for natural movement behavior:

| Command Location          | Behavior         | Description                                             |
| ------------------------- | ---------------- | ------------------------------------------------------- |
| **Inside Selection Box**  | Clump            | All units move to the same point, then spread naturally |
| **Outside Selection Box** | Preserve Spacing | Units maintain their relative positions                 |

**Arrival Spreading:**

- Units clump while moving (weak separation) for faster group movement
- On arrival, strong separation kicks in causing natural spreading
- Prevents splash damage from grouped units

### Movement Speeds & Acceleration

Units have differentiated movement speeds and acceleration rates:

**Unit Speed Reference (Dominion Faction):**

| Unit            | Role           | Speed     | Acceleration | Feel               |
| --------------- | -------------- | --------- | ------------ | ------------------ |
| **Fabricator**  | Worker         | 4.0       | 50           | Quick worker       |
| **Trooper**     | Infantry       | 3.15      | 1000         | Instant/snappy     |
| **Breacher**    | Heavy Infantry | 3.15      | 1000         | Instant/snappy     |
| **Vanguard**    | Recon          | 5.25      | 1000         | Fast & snappy      |
| **Operative**   | Stealth        | 3.94      | 1000         | Instant/snappy     |
| **Scorcher**    | Light Vehicle  | 5.95      | 800          | Fast vehicle       |
| **Devastator**  | Siege          | 3.15      | 800          | Heavy vehicle      |
| **Colossus**    | Heavy Mech     | 2.62      | 600          | Slow heavy mech    |
| **Lifter**      | Transport      | 3.5       | 3.15         | Floaty transport   |
| **Valkyrie**    | Transform      | 3.85/3.15 | 4.55         | Responsive fighter |
| **Specter**     | Strike Craft   | 3.85      | 4.55         | Strike craft       |
| **Dreadnought** | Capital Ship   | 2.62      | 1.4          | Sluggish capital   |
| **Overseer**    | Support        | 4.13      | 2.975        | Support craft      |

**Acceleration System:**

Acceleration creates distinct unit "feels":

| Unit Type           | Acceleration | Deceleration | Behavior                 |
| ------------------- | ------------ | ------------ | ------------------------ |
| **Ground Combat**   | 800-1000     | 2x accel     | Near-instant response    |
| **Ground Vehicles** | 600-800      | 2x accel     | Slightly visible ramp-up |
| **Workers**         | 50           | 100          | Visible but quick        |
| **Light Air**       | 4-5          | 2x accel     | Responsive but floaty    |
| **Medium Air**      | 2.5-3.5      | 2x accel     | Standard air unit        |
| **Heavy Air**       | 1.4-1.5      | 2x accel     | Sluggish capital ship    |

**Key Mechanics:**

- Ground combat units have effectively instant acceleration (1000) for responsive micro
- Air units have gradual acceleration (1-5) creating a "floaty" feel
- Deceleration is typically 2x acceleration for snappy stops
- Workers have visible acceleration for better game feel
- Heavy units (Colossus, Dreadnought) feel appropriately weighty

## Map Design

### Map Design Principles

All maps follow classic RTS design principles:

1. **Protected Main Bases** - Each main base is ~90% enclosed by cliffs with a single narrow ramp exit
2. **Defensive Natural Expansions** - Natural expansions have chokepoints for defensive play
3. **Contested Center** - Central area with watch towers for map control
4. **Multiple Expansion Tiers** - Main → Natural → Third → Fourth → Gold bases
5. **Narrow Ramps** - 6-10 tile wide ramps for wall-offs and defense
6. **256-Level Elevation System** - 0-255 height levels for smooth terrain (gameplay zones: low 0-85, mid 86-170, high 171-255)

### Terrain Feature System

Maps now include diverse terrain features that affect gameplay:

| Feature             | Walkable | Buildable | Speed | Vision  | Notes                         |
| ------------------- | -------- | --------- | ----- | ------- | ----------------------------- |
| **Water (shallow)** | Yes      | No        | 0.6x  | Clear   | Rivers, ponds                 |
| **Water (deep)**    | No       | No        | -     | Clear   | Lakes, impassable             |
| **Forest (light)**  | Yes      | No        | 0.85x | Partial | Small trees, slight cover     |
| **Forest (dense)**  | Yes      | No        | 0.5x  | Blocked | Hides units, ambush positions |
| **Mud/Swamp**       | Yes      | No        | 0.4x  | Clear   | Significant slow zone         |
| **Road**            | Yes      | No        | 1.25x | Clear   | Fast movement corridors       |
| **Void**            | No       | No        | -     | Clear   | Map edges, chasms             |
| **Cliff**           | No       | No        | -     | Blocked | Sheer drops                   |

### Strategic Terrain Elements

Each map now includes:

- **Forest Corridors** - Paths with dense trees on sides, clear roads in center
- **River Crossings** - Water barriers with bridge chokepoints
- **Void Chasms** - Impassable areas at map edges/corners
- **Road Networks** - Fast movement highways connecting key areas
- **Ambush Forests** - Dense forest patches for hiding armies
- **Mud Zones** - Contested areas with movement penalties

### Available Maps

| Map                | Players | Size    | Biome    | Terrain Features                              |
| ------------------ | ------- | ------- | -------- | --------------------------------------------- |
| Tidefall           | 4       | 280×280 | Ocean    | One sea with islands between four coasts      |
| Crystal Caverns    | 2       | 200×180 | Frozen   | Frozen lakes, ice corridors, icy slow zones   |
| Void Assault       | 2       | 220×220 | Void     | Void chasms, alien forests, energy pools      |
| Scorched Basin     | 4       | 280×280 | Desert   | Lava lakes, scorched forests, sand slow zones |
| Contested Frontier | 6       | 360×320 | Jungle   | Rivers with bridges, dense jungle, mud pits   |
| Titan's Colosseum  | 8       | 400×400 | Volcanic | Lava moats, volcanic pits, highway system     |

### Expansion Types (Standard Resource Amounts)

- **Standard Bases** (Main/Natural/Third) - 8 mineral patches: 6× 1500 + 2× 900 (close patches) = 10,800 total minerals
- **Gold Bases** - 8 mineral patches: 8× 900 = 7,200 total minerals (higher mining rate per patch)
- **Gas Geysers** - All geysers contain 2,250 plasma gas

Base Protection Levels:

- **Main Base** - Starting location, protected by cliffs with single ramp
- **Natural** - Close to main, semi-protected chokepoint
- **Third** - Contested, requires army presence
- **Gold** - High-risk high-reward, exposed position
- **Center** - Highly contested map control position

### High Ground Advantage

The combat system uses the elevation system:

- Attacking from low → high ground: 30% miss chance
- Attacking from low → mid ground: 15% miss chance
- Attacking from mid → high ground: 15% miss chance
- Same or higher elevation: No penalty

### Spawn Point Rules

- Only main base locations are valid spawn points
- Each player slot (1-8) maps to a specific main base
- AI and human players are assigned to main bases only
- Expansion locations are never spawn points

## Building Construction System

### Dominion Construction

Fabricators have to stay until a building is finished:

**Construction Flow:**

1. Player selects a worker and places a building blueprint
2. Worker is assigned and moves to the construction site
3. Worker is "locked" to construction - they stay there building unless explicitly commanded to move
4. Construction progresses only while a worker is actively present at the site
5. When complete, the worker goes on with its next order, or back to what it was mining

**Paused Construction:**

- If a worker is moved away from a construction site (via move command, gather, attack, repair), construction pauses
- The building remains at its current progress and health, waiting for a worker
- Any worker can resume construction by right-clicking on the paused building
- Paused buildings are NOT cancelled automatically - they persist indefinitely

**Plans that nobody builds:**

- If the worker is sent elsewhere before it arrives, another one within 15 meters takes over
- Without one, or if the site cannot be reached, the plan disappears and is refunded in full

**Worker Assignment:**

- Workers are automatically released when construction completes
- If the building is destroyed, assigned workers are released

**Building States:**

| State                | Description                                       |
| -------------------- | ------------------------------------------------- |
| `waiting_for_worker` | Blueprint placed, worker assigned but not arrived |
| `constructing`       | Worker actively building, health increasing       |
| `paused`             | Construction started but no worker present        |
| `complete`           | Building finished, fully operational              |

**Right-Click on Buildings:**

- Right-clicking a friendly under-construction building with workers selected assigns them to resume construction
- This works for `waiting_for_worker`, `constructing`, and `paused` buildings
- Visual feedback: yellow flash on building when construction is resumed

**Blueprint Cancellation:**

- Only blueprints in `waiting_for_worker` state (never started) are cancelled if no worker is assigned
- Resources are fully refunded for cancelled blueprints
- Once construction starts (`constructing` or `paused`), the building persists

## Fortification System

### Wall Buildings

| Building         | Size | Cost        | HP  | Armor | Description                                        |
| ---------------- | ---- | ----------- | --- | ----- | -------------------------------------------------- |
| **Wall Segment** | 1×1  | 25 minerals | 400 | 1     | Basic wall that can be upgraded                    |
| **Wall Gate**    | 1×1  | 75 minerals | 500 | 2     | Fits into a line of walls and lets friends through |

### Wall Line Placement

Walls use a special **click+drag placement mode**:

1. Select a worker and choose "Build Walls" (W)
2. Select wall type (Wall Segment or Gate)
3. **Click** to start wall line
4. **Drag** to preview wall path (snaps to straight lines)
5. **Release** to place all wall segments
6. The selected workers spread along the line and finish it together

**Path Snapping:**

- Walls draw in straight lines only (horizontal, vertical, or 45° diagonal)
- Real-time cost display during drag
- Invalid positions shown in red

### Gate Mechanics

| State              | Behavior                                                     |
| ------------------ | ------------------------------------------------------------ |
| **Open**           | Allows all units to pass                                     |
| **Closed**         | Blocks all units                                             |
| **Auto** (default) | Opens for your units and your allies, closes after 2 seconds |
| **Locked**         | Permanently closed until unlocked                            |

**Gate Commands:**

- `G` - Open/Close
- `L` - Lock/Unlock
- `A` - Set to Auto mode

### Wall Upgrades

Researched at the Tech Center, then bought for each segment:

| Upgrade                | Research | Per segment | Effect                              |
| ---------------------- | -------- | ----------- | ----------------------------------- |
| **Reinforced Plating** | 100/50   | 25/0        | +400 HP, 3 armor                    |
| **Shield Generator**   | 150/100  | 50/25       | 200 shield that recovers, 2 armor   |
| **Mounted Turret**     | 100/75   | 75/25       | Shoots (5 damage, range 6), 2 armor |
| **Repair Drone**       | 150/75   | 50/50       | Repairs walls nearby                |

## Performance Targets

- 60 FPS with 200 units on screen
- < 100ms input latency (multiplayer)
- < 5 second initial load
- Support for 1v1, 2v2, 3v3, 4v4 game modes
