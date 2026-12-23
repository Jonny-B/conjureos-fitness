import { DEFAULT_PROFILE, type BodyStat, type Profile } from "../types";

/** Whether the person gave this number, or it is only what a profile starts
 *  from. Profiles saved before `given` existed are told by the number alone. */
export function isGiven(profile: Profile | null | undefined, stat: BodyStat): boolean {
  if (!profile) return false;
  return !!profile.given?.includes(stat) || profile[stat] !== DEFAULT_PROFILE[stat];
}
