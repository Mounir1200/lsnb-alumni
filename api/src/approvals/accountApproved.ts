import type { MemberEmailJob } from "../notifications/delivery.js";

/**
 * The one e-mail telling a member the team approved their account, queued by
 * the database (supabase/migrations/20261123121117_account_approved_email.sql).
 */
export type AccountApprovedJob = MemberEmailJob;

/** The account-approved queue's two service-role RPCs, for createRpcJobStore. */
export const ACCOUNT_APPROVED_RPCS = { claim: "claim_account_approved_emails", finish: "finish_account_approved_email" } as const;
