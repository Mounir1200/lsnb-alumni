import type { MemberEmailJob } from "../notifications/delivery.js";

/**
 * The one e-mail reminding someone who signed up with Google that their
 * profile was never sent, queued by the database the day after they signed up
 * (supabase/migrations/20261129234509_registration_reminder.sql).
 */
export type RegistrationReminderJob = MemberEmailJob;

/** The reminder queue's two service-role RPCs, for createRpcJobStore. */
export const REGISTRATION_REMINDER_RPCS = { claim: "claim_registration_reminders", finish: "finish_registration_reminder" } as const;
