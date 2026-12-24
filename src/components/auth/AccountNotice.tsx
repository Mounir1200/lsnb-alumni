import { ArrowRight, Hourglass } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";
import { getProfileCompletionPath } from "../../lib/auth";
import { accountNoticeOf } from "../../lib/memberStatus";
import "./AccountNotice.css";

/** On every page, tells a signed-in account that is not a member yet what is missing: its profile, or the team's approval. */
export function AccountNoticeBanner() {
  const { memberStatus } = useAuth();
  const { pathname, search, hash } = useLocation();
  const notice = accountNoticeOf({ status: memberStatus, pathname });
  if (!notice) return null;
  return (
    <section className="account-notice" aria-label="État de votre inscription">
      {notice === "unfinished" ? (
        <div className="page-shell account-notice__inner">
          <p><b>Vous n’êtes pas encore membre du réseau.</b> Il reste à envoyer votre profil, puis l’équipe validera votre compte.</p>
          <Link className="button button--primary button--md" to={getProfileCompletionPath(`${pathname}${search}${hash}`)}>
            Terminer mon inscription <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <div className="page-shell account-notice__inner account-notice__inner--waiting">
          <Hourglass size={20} aria-hidden="true" />
          <p><b>Votre compte attend sa validation.</b> L’équipe vérifie que vous faites bien partie du lycée et vous préviendra par e-mail. D’ici là, personne d’autre ne voit votre profil.</p>
        </div>
      )}
    </section>
  );
}
