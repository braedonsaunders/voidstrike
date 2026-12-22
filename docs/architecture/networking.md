# Multiplayer

Players connect directly to each other with WebRTC. There is no game server.

## Finding each other

`NostrSignaling` uses public Nostr relays as a notice board. A host publishes the
lobby under its four-letter code, and under a public list if the lobby is public. A
guest answers with a WebRTC offer, the host replies, and from then on the relays are
no longer needed. Every browser makes a new key pair per session, and messages for
one player are signed and addressed to that key.

The relays are a fixed list in `NostrSignaling.ts`. All are used at once, so some may
be down.

`PeerLink` is one data channel. Offers contain their ICE candidates, so connecting
takes one message each way. Large messages, such as custom maps, are split.

Only STUN servers are configured. Two players who are both behind strict networks
cannot connect; that would take a TURN server.

## The lobby

`LobbySession` holds the connections outside React, so they survive the move from the
lobby to the match. Guests connect to the host, who passes messages on (a star). The
host decides the settings and sends the whole lobby state after every change.

## The match: lockstep

Only commands travel, never positions. Every client runs the whole simulation.

- For every tick each player publishes one turn with their commands, usually none.
- A tick runs once the turns of all players are there.
- Turns are sent `inputDelay` ticks ahead, so that they normally arrive in time. The
  delay follows the measured latency.

`LockstepSession` implements this without timers or network, which makes it testable.

| Trouble                | What happens                                                                |
| ---------------------- | --------------------------------------------------------------------------- |
| A turn is late         | The match waits. After a moment the players are told for whom               |
| The connection drops   | The guest connects again with the same key and asks for the turns it missed |
| A player leaves        | The host names the tick from which that player is gone, for everybody       |
| The simulations differ | Checksums are compared every 20 ticks, and players are told                 |

`stateChecksum.ts` hashes units, buildings and resources. If a desync is reported,
look for whatever in the simulation depends on the machine: see "deterministic" in
`.claude/CLAUDE.md`.

## Testing

`tests/simulation/match.test.ts` plays two linked games. For the whole way, open two
browsers and join with the code. Network problems can be tried with the developer
tools of the browser.
