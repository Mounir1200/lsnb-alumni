import assert from "node:assert/strict";
import test from "node:test";
import { accountState, canCorrectPromotion, isUnfinishedSignUp } from "../../../src/hub/memberState.ts";

const active = { is_suspended: false, awaits_approval: false, approval_pending: false, profile_completed: true, staff_role: null };

test("the members table calls only a usable account active, and tells an unfinished sign-up apart", () => {
  assert.deepEqual(accountState(active), { label: "Actif", usable: true });
  assert.deepEqual(accountState({ ...active, profile_completed: false }), { label: "Inscription inachevée", usable: false });
  assert.deepEqual(accountState({ ...active, approval_pending: true }), { label: "E-mail à confirmer", usable: false });
  assert.deepEqual(accountState({ ...active, approval_pending: true, awaits_approval: true }), { label: "À valider", usable: false });
  assert.deepEqual(accountState({ ...active, is_suspended: true, awaits_approval: true, profile_completed: false }),
    { label: "Suspendu", usable: false });
});

test("an unfinished sign-up is an account that never sent its profile and that the team did not remove", () => {
  assert.equal(isUnfinishedSignUp({ ...active, profile_completed: false }), true);
  assert.equal(isUnfinishedSignUp(active), false);
  assert.equal(isUnfinishedSignUp({ ...active, profile_completed: false, is_suspended: true }), false, "a removed account says so instead");
});

test("an administrator corrects the promotion of a sent profile, never of a moderator or of an unfinished sign-up", () => {
  assert.equal(canCorrectPromotion("admin", active), true);
  assert.equal(canCorrectPromotion("super_admin", active), true);
  assert.equal(canCorrectPromotion("moderator", active), false, "a moderator covers one promotion only");
  assert.equal(canCorrectPromotion("admin", { ...active, staff_role: "moderator" }), false, "a moderator's promotion is their scope");
  assert.equal(canCorrectPromotion("admin", { ...active, profile_completed: false }), false, "the member chooses it when sending their profile");
});
