import type { Vector2 } from "@owlbear-rodeo/sdk";
import { slabsAt, terrainAt, type TerrainZone } from "./terrain";
import { getPluginId } from "../util/getPluginId";

// Where a moved token ends up, up and down: its height marker is kept above
// the terrain (slabs aren't ground: see relief/measure.ts), so a token moved
// onto a slab (a bridge, a balcony, a platform) would go under it. One that
// stood (on the terrain or on a slab's top) stands where it's moved: on a
// slab there (the one nearest where it stood), else on the terrain. One in
// the air, or put under a slab, keeps its height over the terrain, unless
// that's inside a slab: then it's on it. Worked out by whoever moves it (see
// background/falls.ts, the Medición and the Vistazo's drags), the same way.

/**
 * A landing worked out by the Vistazo's drag (another page), told to the background's falls.ts by a
 * local broadcast so it isn't landed again there: the token, its height after, and when it began.
 */
export const TOLD_LANDING_CHANNEL = getPluginId("told-landing");
export type ToldLandingMessage = { tokenId: string; own: number; from: number };

/** What's under a point: the terrain's height and the slabs over it (grid units). */
export type Floors = { ground: number; slabs: { top: number; bottom: number }[] };

/** How near (grid units) a height counts as on a floor: what writing it as a marker may leave. */
const ON = 1e-3;

/** Rid of what subtracting heights leaves (4.25 − 1.65 = 2.5999…), for a marker. */
const tidy = (height: number) => Math.round(height * 1e4) / 1e4;

/** The floors at a point of the 2D terrain. */
export function floorsAt(zones: TerrainZone[], point: Vector2): Floors {
  return { ground: terrainAt(zones, point), slabs: slabsAt(zones, point) };
}

/** The slabs a token could be on or under: not those sunk in the terrain. */
const above = (floors: Floors) => floors.slabs.filter((slab) => slab.top > floors.ground + ON);

/**
 * A token's height over the terrain (`own`, its marker's) once moved from
 * where `from` is to where `to` is: see above.
 */
export function landedOwn(own: number, from: Floors, to: Floors): number {
  const total = from.ground + own;
  const fromSlabs = above(from);
  const toSlabs = above(to);
  const onSlab = fromSlabs.some((slab) => Math.abs(slab.top - total) < ON);
  const under = !onSlab && fromSlabs.some((slab) => total < slab.bottom + ON);
  if (onSlab || (!under && Math.abs(own) < ON)) {
    if (toSlabs.length === 0) {
      return 0;
    }
    // Along a bridge, from one platform to the next: the one nearest where it stood.
    const slab = toSlabs.reduce((best, next) => (Math.abs(next.top - total) < Math.abs(best.top - total) ? next : best));
    return tidy(slab.top - to.ground);
  }
  const at = to.ground + own;
  const inside = toSlabs.find((slab) => at > slab.bottom + ON && at < slab.top - ON);
  return inside ? tidy(inside.top - to.ground) : own;
}
