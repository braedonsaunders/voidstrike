# VOIDSTRIKE - Design Document

## Overview

VOIDSTRIKE is a browser-based real-time strategy game built with modern web technologies. It features 3D graphics, competitive multiplayer, and deep strategic gameplay.

## Core Vision

**"Zero-friction competitive RTS"** - Click and play from any browser, no downloads required.

## Faction Design

### The Dominion (Humans)

- **Theme**: Military industrial complex
- **Playstyle**: Versatile, defensive, siege warfare
- **Unique Mechanics**:
  - Siege modes (units transform)
  - Bunkers and fortifications
  - Healing/repair units

### The Synthesis (Machine Consciousness)

- **Theme**: Transcendent AI collective
- **Playstyle**: Powerful but expensive, shield-based
- **Unique Mechanics**:
  - Warp-in (instant unit deployment)
  - Shield regeneration
  - Psionic abilities

### The Swarm (Organic Hive)

- **Theme**: Adaptive biological horror
- **Playstyle**: Cheap, fast, overwhelming
- **Unique Mechanics**:
  - Creep spread (terrain control)
  - Unit morphing/evolution
  - Passive regeneration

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

| Unit State        | Target Acquisition            | Notes                               |
| ----------------- | ----------------------------- | ----------------------------------- |
| **Idle**          | Immediate within attack range | Instant response, no throttle delay |
| **Hold Position** | Within attack range only      | Won't move to engage                |
| **Patrolling**    | Within sight range            | Engages then resumes patrol         |
| **Attack-Moving** | Within sight range            | Engages then resumes move           |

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

**Air Production Priority**:

- Valkyrie: priority 54 (primary air unit)
- Specter: priority 52 (cloaked strike)
- Dreadnought: priority 58 (capital ship)
- Air Superiority response: priority 75 when enemy has air
- Emergency anti-air: priority 95 on all difficulties

### AI Personality System

Each AI player is assigned a personality that determines its strategic behavior, army composition, and build order selection. In multi-AI games, personalities are varied so no two AIs play identically.

| Personality    | Style            | Early Game                             | Late Game                             |
| -------------- | ---------------- | -------------------------------------- | ------------------------------------- |
| **Balanced**   | Well-rounded     | Trooper/Breacher/Vanguard mix          | Diverse army with all unit types      |
| **Aggressive** | Fast pressure    | Scorcher/Vanguard heavy, early attacks | Valkyrie/Specter focused              |
| **Defensive**  | Fortify & tech   | Trooper/Breacher/Devastator            | Colossus/Dreadnought deathball        |
| **Economic**   | Greedy expansion | Light defense, fast expand             | Colossus/Dreadnought/Operative heavy  |
| **Cheese**     | All-in rush      | Scorcher/Vanguard rush                 | Pivots to Valkyrie/Devastator if held |
| **Turtle**     | Slow & steady    | Trooper/Devastator behind defenses     | Colossus/Dreadnought siege force      |

Personality affects:

- **Build order selection**: Each personality prefers matching build order styles (e.g., aggressive AI picks aggressive openers)
- **Composition goals**: Per-phase army composition targets that drive production scoring
- **Macro rules**: Personality-filtered rules for extra production buildings, earlier expansions, etc.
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
- **Shields** - Synthesis units (regenerates)

## Naval Combat

### Movement Domains

Units have a movement domain that determines where they can move:

| Domain         | Land | Shallow Water   | Deep Water | Air |
| -------------- | ---- | --------------- | ---------- | --- |
| **Ground**     | ✅   | ✅ (0.6x speed) | ❌         | ❌  |
| **Water**      | ❌   | ✅              | ✅         | ❌  |
| **Amphibious** | ✅   | ✅              | ✅         | ❌  |
| **Air**        | ✅   | ✅              | ✅         | ✅  |

### Naval Targeting

| Unit Type        | Can Attack Ground | Can Attack Air | Can Attack Naval |
| ---------------- | ----------------- | -------------- | ---------------- |
| **Ground Units** | ✅ (varies)       | ✅ (varies)    | ❌ (most)        |
| **Naval Units**  | ✅ (varies)       | ✅ (varies)    | ✅               |
| **Air Units**    | ✅ (varies)       | ✅ (varies)    | ✅ (most)        |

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
| **Drydock**           | 200m/100v | 4×4  | 1500 | Forge             | Naval production (coastline)    |
| **Offshore Platform** | 150m      | 3×3  | 800  | Drydock           | Naval supply point (deep water) |
| **Armed Platform**    | +100m/50v | 3×3  | 1000 | Offshore Platform | Defensive upgrade               |

### Naval Tech Tree

**Drydock produces:**

- Basic: Mariner, Stingray
- With Research Module: Corsair, Leviathan, Hunter, Kraken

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

### Dominion Construction Mechanics

The Dominion faction uses worker-based construction where Fabricators physically construct buildings:

**Construction Flow:**

1. Player selects a worker and places a building blueprint
2. Worker is assigned and moves to the construction site
3. Worker is "locked" to construction - they stay there building unless explicitly commanded to move
4. Construction progresses only while a worker is actively present at the site
5. When complete, the worker is released and returns to idle state

**Paused Construction:**

- If a worker is moved away from a construction site (via move command, gather, attack, repair), construction pauses
- The building remains at its current progress and health, waiting for a worker
- Any worker can resume construction by right-clicking on the paused building
- Paused buildings are NOT cancelled automatically - they persist indefinitely

**Worker Assignment:**

- Workers are automatically released when construction completes
- If the building is destroyed, assigned workers are released

**Building States:**
| State | Description |
|-------|-------------|
| `waiting_for_worker` | Blueprint placed, worker assigned but not arrived |
| `constructing` | Worker actively building, health increasing |
| `paused` | Construction started but no worker present |
| `complete` | Building finished, fully operational |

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
