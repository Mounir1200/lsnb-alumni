import type { Role } from "./roles";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { memberErrorMessage } from "./memberErrors";
import { reportErrorMessage } from "./reportErrors";

export type { Role };
export type Context = {
  user_id: string;
  role: Role;
  graduation_year: number | null;
  display_name: string;
  /** What waits within this team member's scope: the badges of the menu. */
  pending_approvals: number;
  open_reports: number;
};
export type Member = {
  id: string;
  first_name: string;
  last_name: string;
  graduation_year: number | null;
  member_role: string;
  is_active: boolean;
  is_suspended: boolean;
  profile_completed: boolean;
  approval_pending: boolean;
  /** Waiting for approval with a confirmed address: only then does the team see it in "À valider". */
  awaits_approval?: boolean;
  created_at: string;
  city: string | null;
  country: string | null;
  specialty?: string | null;
  staff_role: Role | null;
};
export type PageData<T> = {
  items: T[];
  total: number;
  page: number;
  page_size: number;
};
export type Dashboard = {
  members: number;
  active_members: number;
  pending_members: number;
  suspended_members: number;
  mentors: number;
  offers: number;
  requests: number;
  active_30d: number;
  promotions: { year: number; members: number; active: number }[];
  activity: {
    day: string;
    active_members: number;
    views: number;
    registrations: number;
  }[];
};
export type Audit = {
  id: string;
  created_at: string;
  actor_name: string;
  action: string;
  target_name: string | null;
  graduation_year: number | null;
  reason: string | null;
};
export type Staff = {
  user_id: string;
  role: Role;
  graduation_year: number | null;
  display_name: string;
};
export type SiteStatus = {
  enabled: boolean;
  active: boolean;
  message: string;
  ends_at: string | null;
  started_at: string | null;
  server_time: string;
};
export type Log = {
  id: string;
  time: string;
  level: string;
  event: string;
  method?: string;
  path?: string;
  status?: number;
  duration_ms?: number;
  request_id?: string;
};
export type LogData = {
  entries: Log[];
  started_at: string;
  retention: string;
  service: string;
};
export type ReportMessage = {
  from: "reporter" | "reported";
  sent_at: string;
  text: string;
};
export type HubReport = {
  id: string;
  reason: string;
  /** Whoever cannot act on a report gets an alert: no details, author, messages or note. */
  can_act: boolean;
  details: string | null;
  status: "open" | "resolved" | "dismissed";
  created_at: string;
  handled_at: string | null;
  resolution: string | null;
  handled_by_name: string | null;
  reported: { id: string; name: string; graduation_year: number | null; is_suspended: boolean } | null;
  reporter: { id: string; name: string; graduation_year: number | null } | null;
  messages: ReportMessage[] | null;
};

const preview = new URLSearchParams(window.location.search).get("demo");
export const demoRole: Role | null =
  import.meta.env.DEV && (preview === "super_admin" || preview === "admin" || preview === "moderator")
    ? preview
    : null;
const now = new Date();
const sampleMembers: Member[] = import.meta.env.DEV ? [
  ["Aminata", "Ouédraogo", 2018, "Ouagadougou", "Burkina Faso"],
  ["Idrissa", "Koné", 2019, "Lyon", "France"],
  ["Fatoumata", "Traoré", 2020, "Abidjan", "Côte d’Ivoire"],
  ["Moussa", "Sanou", 2018, "Bobo-Dioulasso", "Burkina Faso"],
  ["Aïcha", "Diallo", 2021, "Dakar", "Sénégal"],
  ["Oumar", "Zongo", 2019, "Paris", "France"],
  ["Mariam", "Coulibaly", 2020, "Montréal", "Canada"],
  ["Adama", "Sow", 2018, "Bamako", "Mali"],
  ["Salif", "Ouattara", 2018, "Bobo-Dioulasso", "Burkina Faso"],
  ["Awa", "Kaboré", 2021, "Ouagadougou", "Burkina Faso"],
].map(([first, last, year, city, country], index) => ({
  id: `sample-${index}`,
  first_name: String(first),
  last_name: String(last),
  graduation_year: Number(year),
  member_role: index >= 8 ? "student" : index % 3 === 0 ? "mentor" : "alumni",
  is_active: index !== 5 && index < 8,
  is_suspended: index === 5,
  profile_completed: true,
  approval_pending: index >= 8,
  awaits_approval: index >= 8,
  specialty: index >= 8 ? "Terminale D" : "Génie civil",
  created_at: new Date(now.getTime() - index * 86400000).toISOString(),
  city: String(city),
  country: String(country),
  staff_role: index === 3 ? "moderator" : null,
} as Member)).concat({
  // Signed up with Google an hour ago and never sent the profile.
  id: "sample-unfinished", first_name: "Rasmané", last_name: "Compaoré", graduation_year: null, member_role: "student",
  is_active: false, is_suspended: false, profile_completed: false, approval_pending: false, awaits_approval: false,
  specialty: "", created_at: new Date(now.getTime() - 3600000).toISOString(), city: null, country: null, staff_role: null,
}) : [];
const sampleActivity = import.meta.env.DEV ? Array.from({ length: 30 }, (_, i) => ({
  day: new Date(now.getTime() - (29 - i) * 86400000).toISOString().slice(0, 10),
  active_members: 1 + ((i * 3) % 7),
  views: 36 + ((i * 23) % 76),
  registrations: i % 4 === 0 ? 1 : 0,
})) : [];

const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60000).toISOString();
const sampleReports: Omit<HubReport, "can_act">[] = import.meta.env.DEV ? [
  {
    id: "sample-report-1", reason: "scam", status: "open", created_at: minutesAgo(40),
    details: "Il demande 50 000 FCFA pour « réserver » une place de stage.",
    handled_at: null, resolution: null, handled_by_name: null,
    reported: { id: "sample-5", name: "Oumar Zongo · exemple", graduation_year: 2019, is_suspended: false },
    reporter: { id: "sample-2", name: "Fatoumata Traoré · exemple", graduation_year: 2020 },
    messages: null,
  },
  {
    id: "sample-report-2", reason: "minor_safety", status: "open", created_at: minutesAgo(180),
    details: "Il insiste pour me voir seul et me demande mon numéro.",
    handled_at: null, resolution: null, handled_by_name: null,
    reported: { id: "sample-7", name: "Adama Sow · exemple", graduation_year: 2018, is_suspended: false },
    reporter: { id: "sample-0", name: "Aminata Ouédraogo · exemple", graduation_year: 2018 },
    messages: [
      { from: "reported", sent_at: minutesAgo(400), text: "Bonjour, je peux t’aider pour ton dossier de bourse." },
      { from: "reporter", sent_at: minutesAgo(390), text: "Merci beaucoup ! Quels documents faut-il ?" },
      { from: "reported", sent_at: minutesAgo(380), text: "On en parle plutôt en vrai. Tu es libre samedi ? Donne-moi ton numéro." },
      { from: "reporter", sent_at: minutesAgo(370), text: "Je préfère qu’on reste ici, s’il vous plaît." },
    ],
  },
  {
    id: "sample-report-3", reason: "fake_profile", status: "resolved", created_at: minutesAgo(4000),
    details: "", handled_at: minutesAgo(3000), resolution: "Profil corrigé par son auteur après échange avec l’équipe.",
    handled_by_name: "Camille · aperçu",
    reported: { id: "sample-1", name: "Idrissa Koné · exemple", graduation_year: 2019, is_suspended: false },
    reporter: null, messages: null,
  },
] : [];

function demoData(name: string, args: Record<string, unknown>): unknown {
  const members =
    demoRole === "moderator"
      ? sampleMembers.filter((m) => m.graduation_year === 2018)
      : sampleMembers;
  switch (name) {
    case "hub_context":
      return {
        user_id: "preview",
        role: demoRole,
        graduation_year: demoRole === "moderator" ? 2018 : null,
        display_name: "Camille · aperçu",
        pending_approvals: members.filter((m) => m.approval_pending && !m.is_suspended).length,
        open_reports: sampleReports.filter((report) => report.status === "open").length,
      };
    case "hub_dashboard":
      return {
        members: sampleMembers.length,
        active_members: sampleMembers.filter((m) => m.is_active).length,
        pending_members: members.filter((m) => m.approval_pending && !m.is_suspended).length,
        suspended_members: sampleMembers.filter((m) => m.is_suspended).length,
        mentors: 3,
        offers: 12,
        requests: 18,
        active_30d: members.length,
        promotions: [...new Set(sampleMembers.flatMap((m) => m.graduation_year ?? []))].map(
          (year) => ({
            year,
            members: sampleMembers.filter((m) => m.graduation_year === year).length,
            active: sampleMembers.filter(
              (m) => m.graduation_year === year && m.is_active,
            ).length,
          }),
        ),
        activity: sampleActivity,
      };
    case "hub_members": {
      const filtered = members.filter(
        (m) =>
          (!args.p_promotion ||
            m.graduation_year === Number(args.p_promotion)) &&
          (!args.p_search ||
            fullName(m)
              .toLowerCase()
              .includes(String(args.p_search).toLowerCase())) &&
          (args.p_status === "all" ||
            (args.p_status === "active" && m.is_active) ||
            (args.p_status === "pending" && m.approval_pending && !m.is_suspended) ||
            (args.p_status === "suspended" && m.is_suspended)),
      );
      return {
        items: filtered,
        total: filtered.length,
        page: 1,
        page_size: 25,
      };
    }
    case "hub_staff":
      return [
        {
          user_id: "preview",
          role: demoRole ?? "admin",
          graduation_year: null,
          display_name: "Camille · aperçu",
        },
        {
          user_id: "sample-admin",
          role: "admin",
          graduation_year: null,
          display_name: "Aïcha Traoré · exemple",
        },
        {
          user_id: "sample-3",
          role: "moderator",
          graduation_year: 2018,
          display_name: "Moussa Sanou · exemple",
        },
      ];
    case "hub_audit":
      return {
        items: [
          {
            id: "sample-audit",
            created_at: now.toISOString(),
            actor_name: "Camille · aperçu",
            action: "member_suspended",
            target_name:
              demoRole === "moderator"
                ? "Adama Sow · exemple"
                : "Oumar Zongo · exemple",
            graduation_year: demoRole === "moderator" ? 2018 : 2019,
            reason: "Exemple de décision de modération, sans effet réel.",
          },
        ],
        total: 1,
        page: 1,
        page_size: 25,
      };
    case "hub_reports": {
      const reports = sampleReports
        .filter((report) => (report.status === "open") === (args.p_status !== "handled"))
        .map((report) => demoRole !== "moderator" || report.reported?.graduation_year === 2018
          ? { ...report, can_act: true }
          : { ...report, can_act: false, details: null, resolution: null, handled_by_name: null, reporter: null, messages: null });
      return { items: reports, total: reports.length, page: 1, page_size: 25 };
    }
    case "public_site_status":
      return {
        enabled: false,
        active: false,
        message: "Nous améliorons votre réseau. Merci de votre patience.",
        ends_at: null,
        started_at: null,
        server_time: new Date().toISOString(),
      };
    default:
      throw new Error(
        "Aperçu uniquement : aucune modification réelle n’a été effectuée.",
      );
  }
}

export async function rpc<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (demoRole) return demoData(name, args) as T;
  if (!supabase)
    throw new Error("La connexion au service n’est pas configurée.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const { data, error } = await supabase
      .rpc(name, args)
      .abortSignal(controller.signal);
    if (error) {
      if (controller.signal.aborted)
        throw new Error("Le service met trop de temps à répondre. Réessayez.");
      // Report errors first: the member rules would read "filed yourself" as a self-moderation.
      const known = reportErrorMessage(error.message) ?? memberErrorMessage(error.message);
      if (known) throw new Error(known);
      if (
        error.code === "42501" ||
        /forbidden|unauthorized|not authorized|staff_required/i.test(
          error.message,
        )
      )
        throw new Error(
          "Accès refusé. Vos droits ont peut-être changé : reconnectez-vous.",
        );
      throw new Error(error.message || "Le service ne répond pas. Réessayez.");
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

export function useResource<T>(loader: () => Promise<T>, key: string) {
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const [state, setState] = useState<{
    data: T | null;
    loading: boolean;
    error: string;
    at: Date | null;
  }>({ data: null, loading: true, error: "", at: null });
  const [version, setVersion] = useState(0);
  const lastKey = useRef(key);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let alive = true;
    const sameQuery = lastKey.current === key;
    lastKey.current = key;
    setState((old) => ({
      ...old,
      data: sameQuery ? old.data : null,
      loading: true,
      error: "",
    }));
    loaderRef
      .current()
      .then((data) => {
        if (alive)
          setState({ data, loading: false, error: "", at: new Date() });
      })
      .catch((error) => {
        if (alive)
          setState({
            data: null,
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Une erreur est survenue.",
            at: null,
          });
      });
    return () => {
      alive = false;
    };
  }, [key, version]);
  return { ...state, refresh };
}

export const fullName = (m: Member) =>
  `${m.first_name} ${m.last_name}`.trim() || "Membre sans nom";
export const number = (n: number) => new Intl.NumberFormat("fr-FR").format(n);
export const date = (s: string | Date, time = false) =>
  new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? ({ hour: "2-digit", minute: "2-digit" } as const) : {}),
  }).format(new Date(s));
export const roleName = (role: string | null) =>
  role === "admin"
    ? "Administrateur"
    : role === "moderator"
      ? "Modérateur"
      : role === "super_admin"
        ? "Super administrateur"
        : role === "mentor"
        ? "Mentor"
        : role === "student"
          ? "Élève"
          : "Alumni";
