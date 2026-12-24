import { Camera, Check, LoaderCircle, LockKeyhole, Orbit, UserRound } from "lucide-react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { GoogleAuthButton } from "../components/auth/GoogleAuthButton";
import { TurnstileField, useTurnstile } from "../components/auth/TurnstileField";
import { CareerStepsEditor } from "../components/profile/CareerStepsEditor";
import { PublicListingField } from "../components/profile/ProfileDraft";
import { CharterConsent } from "../components/safety/CharterConsent";
import { Button } from "../components/ui/Button";
import { RouteStop } from "../components/visual/RouteStop";
import { getAuthCallbackUrl, getPostAuthPath } from "../lib/auth";
import { getAvatarValidationError, uploadAvatar } from "../lib/avatarRepository";
import { normalizeCareerSteps, toCareerStepRows, type CareerStepDraft } from "../lib/careerSteps";
import { savePendingAvatar } from "../lib/pendingAvatarStore";
import { PROFILE_LIMITS } from "../lib/profileLimits";
import { normalizeProfileLink } from "../lib/profileLinks";
import { SITE_NAME } from "../lib/site";
import { registerEmailAccount } from "../lib/emailConfirmation";
import { createEmailLinkAuth, isSupabaseConfigured, supabase } from "../lib/supabase";
import { captchaMessage } from "../lib/turnstile";

type SubmissionStatus = {
  kind: "idle" | "loading" | "success" | "error";
  message?: string;
};

export function JoinPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [role, setRole] = useState<"alumni" | "student">("alumni");
  const [offersMentoring, setOffersMentoring] = useState(searchParams.get("mentorat") === "true");
  const [listedPublicly, setListedPublicly] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string>();
  const [status, setStatus] = useState<SubmissionStatus>({ kind: "idle" });
  const [googleBusy, setGoogleBusy] = useState(false);
  const [careerSteps, setCareerSteps] = useState<CareerStepDraft[]>([]);
  const captcha = useTurnstile();
  const nextPath = getPostAuthPath(searchParams.get("next"));
  const loginPath = searchParams.has("next") ? `/connexion?next=${encodeURIComponent(nextPath)}` : "/connexion";

  useEffect(() => {
    if (!photo) {
      setPhotoPreview(undefined);
      return;
    }
    const preview = URL.createObjectURL(photo);
    setPhotoPreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [photo]);

  const handlePhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const validationError = file ? getAvatarValidationError(file) : null;
    if (validationError) {
      setStatus({ kind: "error", message: validationError });
      event.target.value = "";
      return;
    }
    setPhoto(file ?? null);
    setStatus({ kind: "idle" });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (googleBusy || status.kind === "loading") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setStatus({ kind: "loading" });

    try {
      const profile = {
        first_name: String(data.get("firstName") ?? "").trim(),
        last_name: String(data.get("lastName") ?? "").trim(),
        member_role: role,
        gender: String(data.get("gender") ?? "unspecified"),
        graduation_year: Number(data.get("graduationYear")),
        specialty: String(data.get("specialty") ?? "").trim(),
        country: String(data.get("country") ?? "").trim(),
        city: String(data.get("city") ?? "").trim(),
        experience: String(data.get("experience") ?? "").trim(),
        offers_mentoring: role === "alumni" && offersMentoring,
        contact_visible: data.get("contactVisible") === "on",
        // Applied by the database once the account exists; only an alumnus can be listed.
        listed_publicly: role === "alumni" && listedPublicly,
        linkedin_url: normalizeProfileLink(String(data.get("linkedinUrl") ?? ""), "linkedin"),
        portfolio_url: normalizeProfileLink(String(data.get("portfolioUrl") ?? ""), "portfolio"),
        // Copied to the profile by the database once the account exists.
        career_steps: toCareerStepRows(normalizeCareerSteps(careerSteps)),
      };

      if (!supabase || !isSupabaseConfigured) {
        localStorage.setItem("lsnb-demo-profile", JSON.stringify(profile));
        setStatus({
          kind: "success",
          message: "Profil de démonstration enregistré dans ce navigateur. Connectez Supabase pour créer un vrai compte.",
        });
        form.reset();
        setPhoto(null);
        setCareerSteps([]);
        setListedPublicly(false);
        return;
      }

      const email = String(data.get("email") ?? "").trim();
      const password = String(data.get("password") ?? "");
      const emailRedirectTo = getAuthCallbackUrl(searchParams.has("next") ? nextPath : null);
      const sessionAuth = supabase.auth;
      const { data: authData, error: authError, signInRequired } = await captcha.send((captchaOptions) => registerEmailAccount(sessionAuth, createEmailLinkAuth(), {
        email,
        password,
        options: { data: profile, emailRedirectTo, ...captchaOptions },
      }));
      if (authError) throw new Error(captchaMessage(authError) || authError.message);

      let photoQueued = false;
      if (photo && authData.user) {
        if (authData.session) {
          await uploadAvatar(authData.user.id, photo);
        } else {
          photoQueued = await savePendingAvatar(email, photo);
        }
      }

      let photoMessage = "";
      if (photo && photoQueued) {
        photoMessage = signInRequired
          ? " La photo sera ajoutée quand vous ouvrirez votre espace membre dans ce navigateur."
          : " La photo sera ajoutée automatiquement si vous ouvrez le lien dans ce navigateur.";
      } else if (photo) {
        photoMessage = " Vous pourrez ajouter votre photo depuis votre espace membre après confirmation.";
      }
      const nextStep = signInRequired
        ? "Votre compte est créé, mais la connexion automatique n’a pas abouti. Connectez-vous avec votre adresse e-mail et votre mot de passe."
        : "Consultez votre boîte mail pour confirmer votre adresse, en vérifiant aussi les courriers indésirables. Le modérateur de votre promotion validera ensuite votre compte.";

      setStatus({
        kind: "success",
        message: authData.session ? "Votre compte est créé. Le modérateur de votre promotion va maintenant le valider." : `${nextStep}${photoMessage}`,
      });
      form.reset();
      setPhoto(null);
      setCareerSteps([]);
      if (authData.session) navigate(searchParams.has("next") ? nextPath : "/espace?created=true", { replace: true });
    } catch (error) {
      setStatus({
        kind: "error",
        message: error instanceof Error ? error.message : "Une erreur est survenue. Réessayez.",
      });
    }
  };

  // A member who already has an account goes to their space. While this page
  // signs someone up, it leads the way itself.
  if (user && status.kind === "idle" && !googleBusy) return <Navigate to="/espace" replace />;

  return (
    <div className="account-page">
      <div className="page-shell account-page__grid">
        <aside className="account-story">
          <RouteStop>Rejoindre le réseau</RouteStop>
          <h1>Votre parcours peut devenir le repère de quelqu’un.</h1>
          <p>
            Créez un profil utile et précis. Vous décidez quelles coordonnées sont visibles et
            si vous souhaitez recevoir des demandes de mentorat.
          </p>
          <div className="account-story__principles">
            <span><UserRound aria-hidden="true" /><b>Profils vérifiables</b>Nom, promotion et parcours.</span>
            <span><LockKeyhole aria-hidden="true" /><b>Contact maîtrisé</b>Visibilité choisie par le membre.</span>
            <span><Orbit aria-hidden="true" /><b>Mentorat volontaire</b>Jamais activé par défaut.</span>
          </div>
        </aside>

        <section className="account-form-wrap" aria-labelledby="join-title">
          <div className="account-form-wrap__header">
            <p id="join-title">Créer un compte</p>
            <span>{isSupabaseConfigured ? "Supabase connecté" : "Mode démonstration local"}</span>
          </div>

          <div className="account-google">
            <GoogleAuthButton next={nextPath} disabled={status.kind === "loading"} onBusyChange={setGoogleBusy} />
            <p>Avec Google, vous remplirez votre profil à l’étape suivante, puis l’équipe validera votre compte.</p>
            <div className="auth-divider"><span>ou inscrivez-vous avec votre e-mail</span></div>
          </div>

          <form className="account-form" onSubmit={handleSubmit}>
            <fieldset className="role-picker">
              <legend>Je suis</legend>
              <label className={role === "alumni" ? "is-selected" : ""}>
                <input
                  type="radio"
                  name="role"
                  value="alumni"
                  checked={role === "alumni"}
                  onChange={() => setRole("alumni")}
                />
                <b>Alumni</b>
                <span>Ancien·ne élève du LSNB</span>
              </label>
              <label className={role === "student" ? "is-selected" : ""}>
                <input
                  type="radio"
                  name="role"
                  value="student"
                  checked={role === "student"}
                  onChange={() => {
                    setRole("student");
                    setOffersMentoring(false);
                  }}
                />
                <b>Élève</b>
                <span>Actuellement au LSNB</span>
              </label>
            </fieldset>

            <div className="form-row">
              <label className="field-group"><span>Prénom</span><input name="firstName" autoComplete="given-name" maxLength={PROFILE_LIMITS.name} required /></label>
              <label className="field-group"><span>Nom</span><input name="lastName" autoComplete="family-name" maxLength={PROFILE_LIMITS.name} required /></label>
            </div>

            <label className="field-group">
              <span>Genre (facultatif)</span>
              <select name="gender" defaultValue="unspecified" aria-describedby="join-gender-help">
                <option value="unspecified">Je préfère ne pas préciser</option>
                <option value="female">Femme</option>
                <option value="male">Homme</option>
              </select>
              <small id="join-gender-help">Ce choix sert à équilibrer les duos Highlight et à adapter les pronoms et les accords de votre portrait. Sans précision, le texte utilise votre prénom et des formulations neutres.</small>
            </label>

            <div className="form-row">
              <label className="field-group">
                <span>{role === "alumni" ? "Année du bac" : "Année prévue du bac"}</span>
                <input name="graduationYear" type="number" min="2017" max="2040" required />
              </label>
              <label className="field-group"><span>Spécialité ou domaine</span><input name="specialty" placeholder="Ex. génie civil" maxLength={PROFILE_LIMITS.specialty} required /></label>
            </div>

            <div className="form-row">
              <label className="field-group"><span>Ville</span><input name="city" autoComplete="address-level2" maxLength={PROFILE_LIMITS.place} required /></label>
              <label className="field-group"><span>Pays</span><input name="country" autoComplete="country-name" maxLength={PROFILE_LIMITS.place} required /></label>
            </div>

            <label className="field-group">
              <span>Votre parcours en quelques phrases</span>
              <textarea
                name="experience"
                rows={5}
                maxLength={PROFILE_LIMITS.experience}
                placeholder="Études, transitions, activité actuelle et ce que vous aimeriez partager."
                aria-describedby="join-story-help"
                required
              />
              <small id="join-story-help">Racontez votre trajectoire avec vos mots. Les dates et les établissements vont dans les étapes clés ci-dessous.</small>
            </label>

            <CareerStepsEditor steps={careerSteps} onChange={setCareerSteps} disabled={status.kind === "loading"} />

            <div className="form-row">
              <label className="field-group">
                <span>Profil LinkedIn (facultatif)</span>
                <input name="linkedinUrl" type="url" maxLength={2048} placeholder="https://www.linkedin.com/in/votre-profil" aria-describedby="join-links-help" />
              </label>
              <label className="field-group">
                <span>Portfolio (facultatif)</span>
                <input name="portfolioUrl" type="url" maxLength={2048} placeholder="https://votre-site.fr" aria-describedby="join-links-help" />
              </label>
            </div>
            <p id="join-links-help" className="account-form__login">Ces liens facultatifs seront visibles par les membres du réseau sur votre profil. Utilisez HTTPS ; les adresses locales ou privées sont refusées. Vous pouvez laisser les deux champs vides et les ajouter plus tard.</p>

            <label className="photo-upload">
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhoto} />
              <span className="photo-upload__preview">
                {photoPreview ? <img src={photoPreview} alt="Aperçu de votre photo" /> : <Camera aria-hidden="true" />}
              </span>
              <span><b>{photo ? photo.name : "Ajouter une photo"}</b>PNG, JPG ou WebP · 4 Mo max.</span>
            </label>

            {role === "alumni" && (
              <label className="form-check form-check--mentor">
                <input
                  type="checkbox"
                  checked={offersMentoring}
                  onChange={(event) => setOffersMentoring(event.target.checked)}
                />
                <span><b>Je souhaite proposer du mentorat</b>Je pourrai accepter ou refuser chaque demande selon ma disponibilité.</span>
              </label>
            )}
            {role === "alumni" && <PublicListingField checked={listedPublicly} onChange={setListedPublicly} />}

            <label className="form-check">
              <input type="checkbox" name="contactVisible" />
              <span><b>Rendre mon contact visible aux membres</b>Ce choix peut être modifié plus tard.</span>
            </label>

            <div className="form-divider" />

            <label className="field-group"><span>Adresse e-mail</span><input name="email" type="email" autoComplete="email" required /></label>
            <label className="field-group">
              <span>Mot de passe</span>
              <input name="password" type="password" minLength={8} autoComplete="new-password" required />
              <small>8 caractères minimum.</small>
            </label>

            <label className="form-consent">
              <input type="checkbox" required />
              <span>J’accepte que ces informations soient utilisées pour mon profil dans l’{SITE_NAME}. <Link to="/confidentialite">Voir la politique de confidentialité.</Link></span>
            </label>
            <CharterConsent />

            {role === "alumni" && (
              <p className="highlight-disclosure">
                Si vous apparaissez dans l’annuaire public, votre parcours peut être mis à l’honneur dans un Highlight visible par tous,
                sans connexion. Les informations de votre parcours sont alors transmises à
                OpenAI pour rédiger le portrait. Les champs de contact ne sont pas transmis ;
                évitez d’ajouter des coordonnées privées dans le texte de votre parcours.
                {" "}<Link to="/confidentialite#highlights">En savoir plus</Link>
              </p>
            )}

            <TurnstileField captcha={captcha} />
            {status.kind !== "idle" && status.message && (
              <div className={`form-status form-status--${status.kind}`} role="status">
                {status.kind === "success" && <Check aria-hidden="true" />}
                {status.message}
              </div>
            )}

            <Button type="submit" size="lg" disabled={status.kind === "loading" || googleBusy}>
              {status.kind === "loading" && <LoaderCircle className="spin" aria-hidden="true" />}
              Créer mon compte
            </Button>

            <p className="account-form__login">{status.kind === "success" && isSupabaseConfigured ? <>E-mail introuvable ou lien expiré&nbsp;? <Link to={loginPath}>Demander un nouveau lien depuis la connexion</Link></> : <>Déjà membre&nbsp;? <Link to={loginPath}>Se connecter</Link></>}</p>
          </form>
        </section>
      </div>
    </div>
  );
}
