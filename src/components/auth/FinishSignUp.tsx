import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import "./FinishSignUp.css";

/** The sign-up's steps once Google linked the account: what is done, what to do now, and the team's part. */
export function SignUpSteps() {
  return (
    <ol className="signup-steps" aria-label="Étapes de l’inscription">
      <li className="is-done"><Check aria-hidden="true" /> Compte Google relié</li>
      <li aria-current="step"><span aria-hidden="true">2</span> Votre profil</li>
      <li><span aria-hidden="true">3</span> Validation par l’équipe</li>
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
