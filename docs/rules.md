# Rules

Dominion of the Edge is a simplified version of the board game Diplomacy, set on a star map. Two to four commanders give secret orders at the same time, and everything resolves at once. The rules live in [`engine/adjudicate.ts`](../engine/adjudicate.ts) and are covered by the tests in [`engine/test/adjudicate.test.ts`](../engine/test/adjudicate.test.ts).

## The map

The default map, The Rim, has 33 systems joined by 66 hyperlanes. 21 of them are supply worlds and the other 12 are waypoints. Each faction starts in a corner with three home worlds and one fleet on each. The map is mirrored left to right and top to bottom, so every seat is equal. In a game with fewer than four factions, the empty corners start neutral.

There is one fleet per system at most, before and after every round.

## A round

1. Every commander gives one order to each of their fleets. A fleet without an order holds.
2. When every commander has locked in, all the orders are revealed and resolved together.
3. Fleets that end the round on a supply world claim it.
4. Each faction gains or loses fleets to match the number of supply worlds it holds.

### Orders

| Order | What it does |
|---|---|
| Hold | Stay put and defend. |
| Move | Jump along one hyperlane to a neighbouring system. |
| Support hold | Add 1 to the defence of a fleet in a neighbouring system that isn't moving. |
| Support move | Add 1 to the attack of a fleet moving into a system next to the supporter. |

You can support any faction's fleet, not only your own. An illegal order (moving to a system with no lane, supporting from out of range) is treated as a hold and shows up as "invalid" in the report.

### Strength and combat

Every fleet has strength 1, plus 1 for each support it receives.

A move into a system succeeds when both of these are true:

- it is stronger than every other fleet trying to enter the same system, and
- it is stronger than the fleet defending that system, if there is one.

Equal strength means nobody gets in. That's a standoff, and every fleet involved stays where it was.

The defender's strength depends on what it was doing:

- holding or supporting: 1 plus any hold supports it received
- moving away successfully: no defence, the system is empty
- trying to move away but failing: 1, with no hold supports
- moving straight at the attacker (a head-on clash): its own attack strength

A fleet that loses its system is destroyed. There are no retreats.

### Support rules

A support only counts if the supported fleet actually does what the support says. Supporting a move from Kestrel to Zenith does nothing if the Kestrel fleet holds instead. The report calls this "unmatched".

A support is cut when an enemy fleet orders a move into the supporting fleet's system, whether or not that move succeeds. The exception: an attack from the system the support is aimed at doesn't cut it. Without this rule, a defender could always cancel the support being used against it by attacking the supporter.

### Friendly fire

- A fleet can't attack a system held by its own faction.
- Two fleets of the same faction can't swap places.
- Supports from your faction don't count towards an attack on one of your own fleets. You can't help an enemy destroy your fleet.

### Supply and reinforcements

After movement, each supply world with a fleet on it belongs to that fleet's faction. Worlds stay owned when you leave them, until someone else's fleet ends a round there.

Then each faction compares the worlds it holds with the fleets it has:

- More worlds than fleets: build new fleets on home worlds that you own and that are empty, capital first.
- More fleets than worlds: disband the difference. Fleets that aren't on one of your own supply worlds go first, then the ones furthest from your capital.

A faction with no fleets and no worlds is eliminated.

### Winning

The game ends at the end of a round when one of these happens:

1. A faction holds 11 of the 21 supply worlds. That faction wins.
2. Only one faction is left. It wins.
3. The round limit is reached. The faction with the most supply worlds wins, and a tie is a draw.

## Differences from Diplomacy

These simplifications keep the engine short enough to read in one sitting:

- There is one kind of unit, the fleet. Diplomacy has armies and fleets.
- There are no convoys.
- There are no retreats. A fleet that is forced out is destroyed.
- Supply worlds are claimed at the end of every round, and fleets are built or disbanded every round. Diplomacy does this once a year, after the autumn turn.
- Builds and disbands happen automatically.
- A fleet that loses a head-on clash can't block a third fleet from entering the system it was aiming for. This matches Diplomacy in the common cases but isn't a full implementation of its rules.
