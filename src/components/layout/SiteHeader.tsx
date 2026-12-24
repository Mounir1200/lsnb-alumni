import { DoorOpen, Handshake, LogOut, Menu, MessageCircle, Newspaper, Orbit, Users, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, type Location } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";
import { useSignOut } from "../../auth/useSignOut";
import { getProfileCompletionPath } from "../../lib/auth";
import { cn } from "../../lib/cn";
import { accountMenuOf, accountNoticeOf, type AccountMenu } from "../../lib/memberStatus";
import { SignOutFailure } from "../auth/SignOutFailure";
import { usePendingRequests } from "../mentoring/PendingRequestsProvider";
import { UnreadMessagesBadge, useMessaging } from "../messaging/MessagingProvider";
import { BrandMark } from "../ui/BrandMark";
import { ButtonLink } from "../ui/Button";
import "./SiteHeader.css";

const MAX_DISPLAYED_PENDING_COUNT = 9;

type NavigationItem = {
  label: string;
  to: string;
  isCurrent: (location: Location) => boolean;
  /** Shown on the phone menu's tiles only. */
  icon: LucideIcon;
  hint: string;
};

const isMentorDirectory = ({ pathname, search }: Location) =>
  pathname === "/annuaire" && new URLSearchParams(search).get("mentor") === "true";

const navigation: NavigationItem[] = [
  {
    label: "Annuaire",
    to: "/annuaire",
    // Member profiles belong to the directory; its mentor filter has its own entry.
    isCurrent: (location) =>
      (location.pathname === "/annuaire" && !isMentorDirectory(location))
      || location.pathname.startsWith("/alumni/"),
    icon: Users,
    hint: "Tous les parcours",
  },
  { label: "Mentorat", to: "/annuaire?mentor=true", isCurrent: isMentorDirectory, icon: Orbit, hint: "Trouver un mentor" },
  {
    label: "Offres",
    to: "/offres",
    isCurrent: ({ pathname }) => pathname === "/offres" || pathname.startsWith("/offres/"),
    icon: DoorOpen,
    hint: "Stages, bourses, admissions",
  },
  { label: "Highlights", to: "/highlights", isCurrent: ({ pathname }) => pathname === "/highlights", icon: Newspaper, hint: "Les portraits de la semaine" },
];

const relationsItem: NavigationItem = {
  label: "Mes relations",
  to: "/espace/relations",
  isCurrent: ({ pathname }) => pathname === "/espace/relations",
  icon: Handshake,
  hint: "Demandes et contacts",
};

const messagesItem: NavigationItem = {
  label: "Messages",
  to: "/espace/messages",
  isCurrent: ({ pathname }) => pathname === "/espace/messages" || pathname.startsWith("/espace/messages/"),
  icon: MessageCircle,
  hint: "Vos conversations",
};

const useIsCurrent = (item: NavigationItem) => item.isCurrent(useLocation());

function HeaderLink({ item, badge }: { item: NavigationItem; badge?: ReactNode }) {
  const isCurrent = useIsCurrent(item);
  return (
    <Link
      to={item.to}
      className={cn("site-header__link", isCurrent && "is-active")}
      aria-current={isCurrent ? "page" : undefined}
    >
      {item.label}
      {badge}
    </Link>
  );
}

/** A page on the phone menu: a tile with its icon, its name and a short hint. */
function MenuTile({ item, badge }: { item: NavigationItem; badge?: ReactNode }) {
  const isCurrent = useIsCurrent(item);
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      className={cn("site-header__tile", isCurrent && "is-active")}
      aria-current={isCurrent ? "page" : undefined}
    >
      <Icon size={22} aria-hidden="true" />
      <span className="site-header__tile-text">
        <b>{item.label}</b>
        <small aria-hidden="true">{item.hint}</small>
      </span>
      {badge}
    </Link>
  );
}

type SignOutControls = ReturnType<typeof useSignOut>;

function SignOutButton({ className, controls }: { className: string; controls: SignOutControls }) {
  const { signOut, isSigningOut } = controls;
  return (
    <button type="button" className={className} title="Se déconnecter" onClick={() => void signOut()} disabled={isSigningOut}>
      <LogOut size={16} aria-hidden="true" />
      <span className="site-header__signout-label">{isSigningOut ? "Déconnexion…" : "Se déconnecter"}</span>
    </button>
  );
}

function describePendingRequests(count: number) {
  return count > 1 ? `${count} demandes reçues en attente` : "1 demande reçue en attente";
}

function PendingCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="site-header__count">
      <span aria-hidden="true">
        {count > MAX_DISPLAYED_PENDING_COUNT ? `${MAX_DISPLAYED_PENDING_COUNT}+` : count}
      </span>
      <span className="sr-only">, {describePendingRequests(count)}</span>
    </span>
  );
}

type AccountLink = { label: string; to: string };

/** The account's own button: the profile still to send (not offered on the form itself), or the profile once sent. */
function accountLinkOf({ menu, userId, location }: { menu: AccountMenu; userId: string | undefined; location: Location }): AccountLink | null {
  if (menu === "unfinished") {
    const { pathname, search, hash } = location;
    const isOffered = accountNoticeOf({ status: "incomplete", pathname }) !== null;
    return isOffered ? { label: "Terminer mon inscription", to: getProfileCompletionPath(`${pathname}${search}${hash}`) } : null;
  }
  if (menu === "limited") return { label: "Mon profil", to: `/alumni/${userId}` };
  return menu === "member" ? { label: "Mon espace", to: `/alumni/${userId}` } : null;
}

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const { user, isLoading, memberStatus, profileError } = useAuth();
  const menu = accountMenuOf({ isLoading, isSignedIn: Boolean(user), profileError: Boolean(profileError), status: memberStatus });
  const isMember = menu === "member";
  const canSignOut = isMember || menu === "limited" || menu === "unfinished";
  const accountLink = accountLinkOf({ menu, userId: user?.id, location });
  // Most signed-in readers are members: while the profile loads, the header keeps their layout rather than jump to it.
  const hasMemberLayout = isMember || (menu === "loading" && Boolean(user));
  const { count: pendingRequests } = usePendingRequests();
  const { unread } = useMessaging();
  // One sign-out for both buttons, so its failure is said wherever the member asked,
  // and only while this browser still holds the session.
  const signOutControls = useSignOut();
  const isSignOutFailureShown = signOutControls.hasFailed && Boolean(user);
  const relationsBadge = <PendingCount count={pendingRequests} />;

  // The key changes on every navigation, including a tap on the current page.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.key]);

  // The header stays on screen; once the reader leaves the top it compacts.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 12);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);

  return (
    <header className={cn("site-header", hasMemberLayout && "site-header--member")} data-scrolled={scrolled ? "true" : undefined}>
      <div className="site-header__inner page-shell">
        <BrandMark />

        <nav className="site-header__desktop-nav" aria-label="Navigation principale">
          {navigation.map((item) => <HeaderLink key={item.to} item={item} />)}
        </nav>

        <div className="site-header__actions">
          {isMember && (
            <>
              <HeaderLink item={relationsItem} badge={relationsBadge} />
              <HeaderLink item={messagesItem} badge={<UnreadMessagesBadge />} />
            </>
          )}
          {accountLink && <ButtonLink to={accountLink.to} size="sm" variant="light">{accountLink.label}</ButtonLink>}
          {canSignOut && <SignOutButton className="site-header__signout" controls={signOutControls} />}
          {menu === "visitor" && (
            <>
              <NavLink to="/connexion" className="site-header__login">
                Se connecter
              </NavLink>
              <ButtonLink to="/rejoindre" size="sm" variant="light">
                Rejoindre le réseau
              </ButtonLink>
            </>
          )}
        </div>

        <button
          type="button"
          className="site-header__menu-button"
          aria-label={menuOpen
            ? "Fermer le menu"
            : `Ouvrir le menu${pendingRequests > 0 ? `, ${describePendingRequests(pendingRequests)}` : ""}${unread > 0 ? `, ${unread} messages non lus` : ""}`}
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          {!menuOpen && (pendingRequests > 0 || unread > 0) && <span className="site-header__menu-dot" aria-hidden="true" />}
        </button>
      </div>

      {isSignOutFailureShown && !menuOpen && <div className="page-shell"><SignOutFailure /></div>}

      {menuOpen && (
        <div id="mobile-navigation" className="site-header__mobile-panel is-open">
          <nav aria-label="Navigation mobile" className="page-shell">
            <div className="site-header__mobile-tiles">
              {navigation.map((item) => <MenuTile key={item.to} item={item} />)}
              {isMember && (
                <>
                  <MenuTile item={relationsItem} badge={relationsBadge} />
                  <MenuTile item={messagesItem} badge={<UnreadMessagesBadge />} />
                </>
              )}
            </div>
            <div className={cn("site-header__mobile-account", menu === "unfinished" && "site-header__mobile-account--stacked")}>
              {canSignOut && <SignOutButton className="site-header__mobile-signout" controls={signOutControls} />}
              {accountLink && <ButtonLink to={accountLink.to} variant="light">{accountLink.label}</ButtonLink>}
              {menu === "visitor" && (
                <>
                  <NavLink to="/connexion" className="site-header__mobile-login">Se connecter</NavLink>
                  <ButtonLink to="/rejoindre" variant="light">Rejoindre le réseau</ButtonLink>
                </>
              )}
            </div>
            {isSignOutFailureShown && <SignOutFailure />}
          </nav>
        </div>
      )}
    </header>
  );
}
