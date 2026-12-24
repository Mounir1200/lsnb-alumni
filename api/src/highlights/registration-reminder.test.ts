import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { REGISTRATION_REMINDER_RPCS, type RegistrationReminderJob } from "../accounts/registrationReminder.js";
import { renderFixedEmail } from "../messaging/emailTemplate.js";
import { notificationChannels } from "../messaging/scheduler.js";
import { createRpcJobStore, NotificationError, runNotificationRound } from "../notifications/delivery.js";
import { createFixedEmailSender } from "../notifications/fixedEmails.js";

const job: RegistrationReminderJob = {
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

describe("The reminder to finish a Google sign-up", () => {
  it("leads back to the profile page, through Brevo, under the job's idempotency key", async () => {
    const { calls, fetcher } = capture();
    await createFixedEmailSender("registrationReminder", config, fetcher)(job);
    const [call, ...others] = calls;
    assert.deepEqual(others, []);
    assert.equal(call?.url, "https://api.brevo.com/v3/smtp/email");
    assert.deepEqual(call?.body.to, [{ email: job.email }]);
    assert.equal(call?.headers.get("idempotencyKey"), job.job_id);
    assert.equal(call?.body.subject, "Votre inscription à LSNB Alumni n’est pas terminée");
    assert.equal(call?.body.textContent, renderFixedEmail("registrationReminder", PROFILE_PAGE).text);
    assert.match(String(call?.body.htmlContent), /href="https:\/\/network\.example\.test\/completer-profil"/);
  });

  it("says what is left to do and why, and names nobody", () => {
    assert.equal(renderFixedEmail("registrationReminder", PROFILE_PAGE).text, [
      "LSNB ALUMNI",
      "Votre profil reste à envoyer.",
      "Vous avez créé votre compte avec Google, mais votre profil n’a pas encore été envoyé. "
        + "Tant qu’il ne l’est pas, vous n’êtes pas membre du réseau et personne ne peut vous y trouver. "
        + "Une fois votre profil envoyé, l’équipe du réseau validera votre compte et vous préviendra par e-mail.",
      `Terminer mon inscription :\n${PROFILE_PAGE}`,
      "Il vous faut quelques minutes : votre statut d’élève ou d’alumni, votre promotion, votre ville et quelques mots sur votre parcours. "
        + "Si le site vous le demande, connectez-vous avec le même compte Google.",
      "Vous recevez cet e-mail une seule fois, le lendemain de votre inscription.",
      "LSNB Alumni\nLycée Scientifique National de Bobo-Dioulasso",
    ].join("\n\n"));
  });

  it("wears the site's colours, loads nothing remote and escapes its link", () => {
    const email = renderFixedEmail("registrationReminder", 'https://network.example.test/completer-profil?a="<unsafe>');
    assert.match(email.html, /<title>Votre inscription à LSNB Alumni n’est pas terminée<\/title>/);
    assert.match(email.html, />Étape 2 sur 3</);
    assert.match(email.html, />Terminer mon inscription</);
    assert.match(email.html, /#0c2948/);
    assert.match(email.html, /href="https:\/\/network\.example\.test\/completer-profil\?a=&quot;&lt;unsafe&gt;"/);
    assert.doesNotMatch(email.html, /<unsafe>|<script|<img|<link|<iframe|@import|url\(/i);
  });

  it("never reaches Brevo with an unsafe address", async () => {
    const { calls, fetcher } = capture();
    await assert.rejects(createFixedEmailSender("registrationReminder", config, fetcher)({ ...job, email: "victim@example.test\r\nBcc:other@example.test" }),
      NotificationError);
    assert.equal(calls.length, 0);
  });

  it("reaches its queue only through its two RPCs, with the server key", async () => {
    const urls: string[] = [];
    const store = createRpcJobStore<RegistrationReminderJob>({ supabaseUrl: "https://project.supabase.co", secretKey: "sb_secret_server" },
      REGISTRATION_REMINDER_RPCS, async (input, init) => {
        urls.push(String(input));
        assert.equal(new Headers(init?.headers).get("apikey"), "sb_secret_server");
        return new Response(urls.length === 1 ? JSON.stringify([job]) : "", { status: 200 });
      });
    assert.deepEqual(await store.claim(2), [job]);
    await store.finish(job, true);
    assert.deepEqual(urls, [
      "https://project.supabase.co/rest/v1/rpc/claim_registration_reminders",
      "https://project.supabase.co/rest/v1/rpc/finish_registration_reminder",
    ]);
  });
});

describe("A notification round with a reminder due", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("sends it last: the reminder is a day late already, every other e-mail goes first", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url.replace("https://project.supabase.co/rest/v1/rpc/", "").replace("https://api.brevo.com/v3/smtp/email", "brevo"));
      if (url.endsWith("/claim_registration_reminders")) return new Response(JSON.stringify([job]));
      if (url.startsWith("https://api.brevo.com/")) return new Response(JSON.stringify({ messageId: "ok" }), { status: 201 });
      return new Response(url.includes("/finish_") ? "" : "[]");
    }) as typeof fetch;
    const counts = await runNotificationRound(notificationChannels({ supabaseUrl: "https://project.supabase.co", secretKey: "k",
      apiKey: "brevo", fromEmail: "contact@example.test", siteUrl: "https://site.example", hubUrl: "https://hub.example" }));
    assert.deepEqual(calls.slice(-3), ["claim_registration_reminders", "brevo", "finish_registration_reminder"]);
    assert.equal(calls.indexOf("claim_registration_reminders"), calls.length - 3);
    assert.deepEqual(counts, { claimed: 1, delivered: 1, failed: 0 });
  });
});
