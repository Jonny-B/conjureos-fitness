/**
 * Made-up runs for track.test.ts: where the person really is, and what a GPS
 * would report. Its error wanders (a fix is off in much the same direction as
 * the one before it), which is what makes standing still look like moving.
 */
import type { LocationSample } from "../../bridge/location";

export interface Leg {
  kmh: number;
  sec: number;
}
export interface Sim {
  legs: Leg[];
  /** Seconds between fixes: 2.5 on the phone, 1 in a browser. */
  every: number;
  /** Metres, as the GPS reports it. */
  accuracy: number;
  /** How far off the fixes really are, as a share of `accuracy`. */
  noise?: number;
  /** A straight road, or laps of a block with 100 m sides. */
  route?: "road" | "block";
  /** Each fix arrives up to this many seconds after it was taken. */
  late?: number;
  seed?: number;
}

const LAT0 = 40;
const M_PER_LAT = 111_195;
const M_PER_LON = M_PER_LAT * Math.cos((LAT0 * Math.PI) / 180);

const at = (route: Sim["route"], m: number): [number, number] => {
  if (route !== "block") return [m, 0];
  const side = Math.floor((m % 400) / 100);
  const along = m % 100;
  return ([[along, 0], [100, along], [100 - along, 100], [0, 100 - along]] as [number, number][])[side]!;
};

/** A fix, and when it arrived. */
export type SimFix = LocationSample & { at: number };

export function simulate({ legs, every, accuracy, noise = 0.5, route = "road", late = 0, seed = 1 }: Sim): {
  fixes: SimFix[];
  metres: number;
} {
  let state = seed * 7919;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const bell = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  // `accuracy` is the radius 68% of fixes fall in; WANDER_S is how long an error lasts.
  const WANDER_S = 20;
  const spread = (noise * accuracy) / 1.515;
  const keep = Math.exp(-every / WANDER_S);
  let ex = bell() * spread;
  let ey = bell() * spread;
  const fixes: SimFix[] = [];
  let metres = 0;
  let t = 0;
  for (const leg of legs) {
    for (let s = 0; s < leg.sec; s += every) {
      ex = keep * ex + Math.sqrt(1 - keep * keep) * spread * bell();
      ey = keep * ey + Math.sqrt(1 - keep * keep) * spread * bell();
      const [x, y] = at(route, metres);
      fixes.push({ lat: LAT0 + (y + ey) / M_PER_LAT, lon: (x + ex) / M_PER_LON, t: t * 1000, accuracy, at: (t + (late && late * random())) * 1000 });
      metres += (leg.kmh / 3.6) * every;
      t += every;
    }
  }
  return { fixes, metres };
}
