import type { Member } from "./api";
import { coversNetwork, type Role } from "./roles";

type AccountFlags = Pick<Member, "is_suspended" | "awaits_approval" | "approval_pending" | "profile_completed">;

/**
 * Signed up with Google and never sent the profile, and not removed by the
 * team: only the member can finish it.
 */
export function isUnfinishedSignUp(member: Pick<Member, "is_suspended" | "profile_completed">): boolean {
  return !member.is_suspended && !member.profile_completed;
}

/**
 * What the members table says about an account, and whether it can use the
 * network now: only then does it show as active.
 */
export function accountState(member: AccountFlags): { label: string; usable: boolean } {
  if (member.is_suspended) return { label: "Suspendu", usable: false };
  if (member.awaits_approval) return { label: "À valider", usable: false };
  if (member.approval_pending) return { label: "E-mail à confirmer", usable: false };
  if (isUnfinishedSignUp(member)) return { label: "Inscription inachevée", usable: false };
  return { label: "Actif", usable: true };
}

/**
 * The network's administrators correct a member's promotion. A moderator's
 * promotion is their scope, and an unfinished sign-up has none yet: the
 * member chooses it when sending their profile.
 */
export function canCorrectPromotion(role: Role, member: Pick<Member, "staff_role" | "profile_completed">): boolean {
  return coversNetwork(role) && member.staff_role !== "moderator" && member.profile_completed;
}
