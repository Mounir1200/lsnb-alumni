import { ArrowRight, Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";
import { getProfileCompletionPath } from "../../lib/auth";
import { showsFinishSignUp } from "../../lib/memberStatus";
import "./FinishSignUp.css";

/** On every page, tells an account created with Google that its profile was never sent, and leads to the form. */
export function FinishSignUpBanner() {
  const { memberStatus } = useAuth();
  const { pathname, search, hash } = useLocation();
  if (!showsFinishSignUp({ status: memberStatus, pathname })) return null;
  return (
    <section className="finish-signup" aria-label="Inscription inachevée">
      <div className="page-shell finish-signup__inner">
        <p><b>Votre inscription n’est pas terminée.</b> Vous n’apparaissez pas encore dans l’annuaire : il reste à envoyer votre profil.</p>
        <Link className="button button--primary button--md" to={getProfileCompletionPath(`${pathname}${search}${hash}`)}>
          Terminer mon inscription <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

/** The sign-up's two steps once Google linked the account: what is done, and the one step left. */
export function SignUpSteps() {
  return (
    <ol className="signup-steps" aria-label="Étapes de l’inscription">
      <li className="is-done"><Check aria-hidden="true" /> Compte Google relié</li>
      <li aria-current="step"><span aria-hidden="true">2</span> Votre profil</li>
    </ol>
  );
}

/**
 * What a profile may hold beyond what the network needs to show it, folded
 * away so the form stays short. The member can add it later from their space.
 * A field the browser finds invalid opens it: folded, the browser could not
 * show its message and the form would not send.
 */
export function LaterProfileDetails({ children }: { children: ReactNode }) {
  return (
    <details className="later-details" onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
      <summary>
        <span><b>Ajouter des étapes de parcours et des liens</b>Facultatif : vous pourrez aussi le faire plus tard depuis votre espace.</span>
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="later-details__content">{children}</div>
    </details>
  );
}
