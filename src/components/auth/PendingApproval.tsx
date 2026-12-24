import { Hourglass, PencilLine } from "lucide-react";
import { EDIT_PROFILE_PATH } from "../../lib/invitations";
import { ButtonLink } from "../ui/Button";
import "./PendingApproval.css";

export const APPROVAL_EXPLANATION =
  "Le modérateur de votre promotion, ou un administrateur, vérifie que vous faites bien partie du lycée.";

/** Takes the place of a members-only page while the account waits for approval; the notice above every page says so too. */
export function PendingApproval() {
  return (
    <section className="auth-state-page">
      <Hourglass aria-hidden="true" />
      <h1>Cette page s’ouvrira dès que votre compte sera validé.</h1>
      <p>
        {APPROVAL_EXPLANATION} En attendant, une photo et un parcours renseigné l’aident à vous
        reconnaître.
      </p>
      <ButtonLink to={EDIT_PROFILE_PATH}>
        <PencilLine size={18} aria-hidden="true" /> Modifier mon profil
      </ButtonLink>
    </section>
  );
}

/** On a waiting member's own profile, what helps the approval; the notice above every page says they wait. */
export function PendingApprovalTip() {
  return (
    <div className="pending-approval-tip">
      <PencilLine size={20} aria-hidden="true" />
      <p>
        <b>Aidez l’équipe à vous reconnaître.</b> Une photo et un parcours renseigné facilitent la
        validation de votre compte.
      </p>
    </div>
  );
}
