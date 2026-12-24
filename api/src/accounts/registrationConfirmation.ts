import type { MemberEmailJob } from "../notifications/delivery.js";

/**
 * The one e-mail confirming a Google sign-up and leading to the profile still
 * to send, queued by the database as soon as the account exists
 * (supabase/migrations/20261224172108_registration_confirmation.sql).
 */
export type RegistrationConfirmationJob = MemberEmailJob;

/** The confirmation queue's two service-role RPCs, for createRpcJobStore. */
export const REGISTRATION_CONFIRMATION_RPCS = { claim: "claim_registration_confirmations", finish: "finish_registration_confirmation" } as const;
