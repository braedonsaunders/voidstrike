# First person

A player can jump into any of their units and steer it: soldiers and creatures with their own
eyes or from behind (V), vehicles, ships and aircraft from behind only. The unit stays
a unit of the match: the same health, damage and speed, and the opponent notices nothing
but that it is steered well.

## Who does what

| File                               | Does                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------- |
| `src/pilot/PilotController`        | Getting in and out, every frame, shooting, abilities, telling the store |
| `src/pilot/PilotDevice`            | Keyboard and mouse. Comes before all other listeners                    |
| `src/pilot/PilotCamera`            | Swoops, steps, recoil, shaking, the view from behind                    |
| `src/pilot/ViewModel`              | The weapon and the hands in view, cut out of the unit's own model       |
| `src/pilot/seat`                   | Where the eyes of creatures are: above their own back                   |
| `src/pilot/VehicleBody`            | How a hull rolls, slides, leaves the ground and comes down              |
| `src/pilot/Obstacles`              | Rocks and shores, for the prediction and for the camera                 |
| `src/pilot/Squad`                  | "Follow me" and "attack there"                                          |
| `src/engine/pilot/skill`           | Weak spots, focus, dodges, blocks and what kills are worth              |
| `src/engine/pilot/steering`        | How a unit moves by hand. Used by the simulation and by the prediction  |
| `src/engine/pilot/PilotPrediction` | Where the unit is right now, before the simulation has said so          |
| `src/engine/pilot/aim`             | What is in the crosshairs                                               |
| `src/data/pilotViews`, `piloting`  | Eyes, hands and handling of each unit, and how far shots reach          |
| `src/store/pilotStore`             | What React shows, and what renderers read every frame                   |
| `src/components/game/pilot`        | The display: one frame for each race                                    |

## Steering through the simulation

The simulation decides everything, as always. The screen sends a `PILOT` command whenever
something has changed, 20 times a second at most: which way to go, where to look, whether
the trigger is pulled and who is in the crosshairs. It travels like any other command, so
matches between players stay in step.

- `MovementOrchestrator` moves the unit, along the same ground as everybody else.
- `CombatSystem` fires while the trigger is pulled, at the usual rate. Nobody can hit what
  is out of reach, whatever a client claims.
- Any order lets go of the unit again.

An answer takes a tenth of a second, and longer against others. Nobody can aim like that,
so the screen moves the unit at once by the same rules (`steer`), and compares when the
answer arrives. Small differences are put right within a blink. Shots are shown and heard
at once too, as `pilot:shot`. What the simulation reports later about the same shot is
left out (`isSteered`), but for the damage it did.

## Driving

Hulls turn below whoever sits on them. With their own eyes, nobody could tell where they are
going, and the view slid along the hull with every move of the mouse. So vehicles are driven
like in a racing game, from behind:

- W and S are pedals, A and D the wheel (`throttle` and `rudder` of a `PilotInput`). The mouse
  only aims. Once it rests, the view swings back behind the hull.
- `drive` in `steering` knows weight, grip and rudders. The numbers in `piloting` make tracks
  turn on the spot, wheels drift with the handbrake and keels swing out wide. It always adds up
  the same small steps, so that screens and the simulation agree whatever their pace.
- Turrets take their time (`getTurretSpeed`). Shots go where the gun points, which a ring next
  to the crosshairs shows until it has come around.
- By hand, everything is faster than from above (`haste`), Shift gives a boost that can be
  steered, and heavy hulls run over whoever is lighter (`ram`).
- What is in the way costs speed, but a hull glances off (`driveOn`). Nothing is less fun than
  to be stuck on a small rock. The screen knows the same obstacles, or it would drive into them
  and be dragged back.
- The camera follows a moment late, backs off for nothing but walls, rocks and slopes, and
  trees turn see-through (`TreeCover`).

## From one to the next

T goes on as whoever is in the crosshairs, Tab as the next one close by, and a click after a
death as whoever is left. Every hop glides, so that nobody loses track of where they are.

## Seeing past oneself

Creatures sit on their own back, which must never hide what they aim at.

- Aircraft point up and down with the line of sight (`pilotBody.isTilting`), so the nose
  stays at the lower edge of the view. It turns around the eyes: if they
  swung along, the crosshairs would leave the target with every move. The seat moves back until
  the nose can be seen.
- Everybody else bends forward the further down they look (`getLean`), just as far as the
  outline of their model asks for. It starts gently: a jump at the horizon is worse than a
  bit of hull in view.
- Eyes and model use the same height (`pilotBody.height`), or one would sink into it on slopes.
- Glowing parts and white paint get darker close to the eyes (`setModelGroundView`), and
  muzzle flashes light up what is ahead instead of one's own hull.

## Skill has to pay

A unit that somebody only looks through does what it would do by itself. Whoever plays well
gets several times as much out of it (`src/engine/pilot/skill`), and nothing of it is free:

| What         | How                                                                             |
| ------------ | ------------------------------------------------------------------------------- |
| Weak spots   | Heads (aim) and the rear of machines, ships and aircraft (position)             |
| Focus        | Grows with hits in a row up to 60% more damage. Misses take twice as much away  |
| Dodge        | Shift. Nothing hits for a third of a second, then it has to cool down           |
| Block, parry | Right button with blades and claws. At the last moment nothing gets through     |
| Kills        | Give back some health and the dodge, so that whoever is good stays in the fight |

Kills also charge help from above (`src/engine/pilot/support`), by what those who fell could
take, and whichever unit they were made with. A full charge is a call with X: artillery for the
Dominion, lances of light for the Synthesis, and acid with a brood for the Swarm
(`AbilitySystem.bringSupport`). It hits the battle that everybody else fights, so whoever
shoots well for a minute can turn it. Everybody sees a ring where it is going to land.

All of it happens in the simulation. The screen says whether the crosshairs are on a head
(`isPrecise`) and counts dodges, and shows a dodge at once by the same rules (`dash`).
`tests/simulation/pilot.test.ts` lets a good, a careless and no pilot at all fight the same
battles: good has to win by far, careless must not gain anything.

Weapons fire at the pace of a shooter in somebody's hands, with as much less damage each time
(`getPilotFire`). One shot a second looks right from above, but is no fun behind a rifle.

## What moves in front of the eyes

`ViewModel` hangs weapons on springs (`Spring`): recoil, turning, landing, dodging and raising
them all push against the same few of them, so nothing jumps from one state to another. Blades
leave a `BladeTrail`. Rifles point ahead because the clips of the soldiers do: `rifle.mjs` in the
art pipeline puts the stock to the shoulder and both hands on the weapon.

Input lag counts more here than anywhere else. The display is drawn by the same graphics card:
`shadowBlur` on one small canvas once made the whole picture come up to a second late in a fight,
while the frame rate still looked fine. Measure `queue.onSubmittedWorkDone()`, not only frames.

## Fair, but fun

Units open fire from up close. A person can aim further, so shots by hand reach
`getPilotReach`, with less force the further they fly (`getShotStrength`). Jumping and
flying higher are for the eyes only.

## The world from below

`EnvironmentManager.setGroundView` goes from 0 to 1 on the way down: the air clears, the
dark around the map makes room for a sky, and `FogOfWarPass` turns what nobody has seen into
mist. Skies (`rendering/sky`) are painted once by a shader into a texture, one look per
kind of world.
