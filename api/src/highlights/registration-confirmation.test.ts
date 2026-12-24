import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { REGISTRATION_CONFIRMATION_RPCS, type RegistrationConfirmationJob } from "../accounts/registrationConfirmation.js";
import { renderFixedEmail } from "../messaging/emailTemplate.js";
import { notificationChannels } from "../messaging/scheduler.js";
import { createRpcJobStore, NotificationError, runNotificationRound } from "../notifications/delivery.js";
import { createFixedEmailSender } from "../notifications/fixedEmails.js";

const job: RegistrationConfirmationJob = {
  job_id: "00000000-0000-4000-8000-000000000001", lease_token: "00000000-0000-4000-8000-000000000002", email: "newcomer@example.test",
};
const config = { apiKey: "provider-secret", fromEmail: "network@example.test", siteUrl: "https://network.example.test" };
const PROFILE_PAGE = "https://network.example.test/completer-profil";

function capture() {
  const calls: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify({ messageId: "ok" }), { status: 201 });
  };
  return { calls, fetcher };
}

describe("The e-mail confirming a Google sign-up", () => {
  it("leads to the profile page, through Brevo, under the job's idempotency key", async () => {
    const { calls, fetcher } = capture();
    await createFixedEmailSender("registrationConfirmation", config, fetcher)(job);
    const [call, ...others] = calls;
    assert.deepEqual(others, []);
    assert.equal(call?.url, "https://api.brevo.com/v3/smtp/email");
    assert.deepEqual(call?.body.to, [{ email: job.email }]);
    assert.equal(call?.headers.get("idempotencyKey"), job.job_id);
    assert.equal(call?.body.subject, "Terminez votre inscription à LSNB Alumni");
    assert.equal(call?.body.textContent, renderFixedEmail("registrationConfirmation", PROFILE_PAGE).text);
    assert.match(String(call?.body.htmlContent), /href="https:\/\/network\.example\.test\/completer-profil"/);
  });

  it("confirms the account, says it is not a member yet, what is left and how long it takes, and names nobody", () => {
    assert.equal(renderFixedEmail("registrationConfirmation", PROFILE_PAGE).text, [
      "LSNB ALUMNI",
      "Il reste à envoyer votre profil.",
      "Votre compte LSNB Alumni a bien été créé avec Google, mais vous n’êtes pas encore membre du réseau. "
        + "Envoyez votre profil : l’équipe du réseau validera ensuite votre compte et vous préviendra par e-mail.",
      `Terminer mon inscription :\n${PROFILE_PAGE}`,
      "Comptez environ trois minutes : votre statut d’élève ou d’alumni, votre promotion, votre ville et quelques mots sur votre parcours. "
        + "Si le site vous le demande, connectez-vous avec le même compte Google.",
      "Vous recevez cet e-mail une seule fois, juste après la création de votre compte.",
      "LSNB Alumni\nLycée Scientifique National de Bobo-Dioulasso",
    ].join("\n\n"));
  });

  it("wears the site's colours, loads nothing remote and escapes its link", () => {
    const email = renderFixedEmail("registrationConfirmation", 'https://network.example.test/completer-profil?a="<unsafe>');
    assert.match(email.html, /<title>Terminez votre inscription à LSNB Alumni<\/title>/);
    assert.match(email.html, />Compte créé</);
    assert.match(email.html, />Terminer mon inscription</);
    assert.match(email.html, /#0c2948/);
    assert.match(email.html, /href="https:\/\/network\.example\.test\/completer-profil\?a=&quot;&lt;unsafe&gt;"/);
    assert.doesNotMatch(email.html, /<unsafe>|<script|<img|<link|<iframe|@import|url\(/i);
  });

  it("never reaches Brevo with an unsafe address", async () => {
    const { calls, fetcher } = capture();
    await assert.rejects(createFixedEmailSender("registrationConfirmation", config, fetcher)({ ...job, email: "victim@example.test\r\nBcc:other@example.test" }),
      NotificationError);
    assert.equal(calls.length, 0);
  });

  it("reaches its queue only through its two RPCs, with the server key", async () => {
    const urls: string[] = [];
    const store = createRpcJobStore<RegistrationConfirmationJob>({ supabaseUrl: "https://project.supabase.co", secretKey: "sb_secret_server" },
      REGISTRATION_CONFIRMATION_RPCS, async (input, init) => {
        urls.push(String(input));
        assert.equal(new Headers(init?.headers).get("apikey"), "sb_secret_server");
        return new Response(urls.length === 1 ? JSON.stringify([job]) : "", { status: 200 });
      });
    assert.deepEqual(await store.claim(2), [job]);
    await store.finish(job, true);
    assert.deepEqual(urls, [
      "https://project.supabase.co/rest/v1/rpc/claim_registration_confirmations",
      "https://project.supabase.co/rest/v1/rpc/finish_registration_confirmation",
    ]);
  });
});

describe("A notification round with a confirmation due", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("sends it right after the account-approved e-mails, before every other e-mail: the person has just signed up", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url.replace("https://project.supabase.co/rest/v1/rpc/", "").replace("https://api.brevo.com/v3/smtp/email", "brevo"));
      if (url.endsWith("/claim_registration_confirmations")) return new Response(JSON.stringify([job]));
      if (url.startsWith("https://api.brevo.com/")) return new Response(JSON.stringify({ messageId: "ok" }), { status: 201 });
      return new Response(url.includes("/finish_") ? "" : "[]");
    }) as typeof fetch;
    const counts = await runNotificationRound(notificationChannels({ supabaseUrl: "https://project.supabase.co", secretKey: "k",
      apiKey: "brevo", fromEmail: "contact@example.test", siteUrl: "https://site.example", hubUrl: "https://hub.example" }));
    const confirmation = calls.indexOf("claim_registration_confirmations");
    assert.equal(calls[confirmation - 1], "claim_account_approved_emails");
    assert.deepEqual(calls.slice(confirmation, confirmation + 4),
      ["claim_registration_confirmations", "brevo", "finish_registration_confirmation", "messaging_claim_notifications"]);
    assert.deepEqual(counts, { claimed: 1, delivered: 1, failed: 0 });
  });
});
