import { renderFixedEmail, type FixedEmail } from "../messaging/emailTemplate.js";
import { createMemberEmailSender, type NotificationConfig } from "./delivery.js";

/** Where someone who signed up with Google sends the profile they still owe. */
const PROFILE_COMPLETION_PAGE = "/completer-profil";

/** The page of the site each fixed e-mail leads to. */
const FIXED_EMAIL_PAGES: Record<FixedEmail, string> = {
  accountApproved: "/connexion",
  registrationConfirmation: PROFILE_COMPLETION_PAGE,
  registrationReminder: PROFILE_COMPLETION_PAGE,
};

/** Sends one fixed e-mail, the same for every member, leading to its page of the site. */
export function createFixedEmailSender(email: FixedEmail, config: Pick<NotificationConfig, "apiKey" | "fromEmail" | "siteUrl">,
  fetchImpl: typeof fetch = fetch) {
  return createMemberEmailSender(config, renderFixedEmail(email, `${config.siteUrl}${FIXED_EMAIL_PAGES[email]}`), fetchImpl);
}
