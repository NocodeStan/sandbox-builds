// ─────────────────────────────────────────────────────────────
//  AKARI · TYPEFORM SAFETY NET · CONFIG
//  Once a day: make sure the waitlist form is still sending sign-ups to the intake, and bring in
//  anyone it missed. Runs as its own workflow, so the live intake is never touched or unpublished.
// ─────────────────────────────────────────────────────────────
const cfg = {
  airtableBaseId: 'appXXXXXXXXXXXXXX', // same base as the waitlist workflow
  airtableApi: 'https://api.airtable.com/v0',
  tables: { waitlist: 'Waitlist', log: 'Activity Log' },

  typeformApi: 'https://api.typeform.com',
  formId: 'XXXXXXXX', // the live waitlist form (Typeform URL: form.typeform.com/to/<formId>)
  intakeUrl: 'https://YOUR-N8N/webhook/akari-waitlist/intake', // the waitlist workflow's production intake URL
  webhookTag: 'akari-waitlist-intake', // used only if the form's webhook has to be recreated

  lookbackDays: 3, // responses checked each run; also the quiet-period alert
  sendgridApi: 'https://api.sendgrid.com/v3/mail/send',
  fromEmail: 'waitlist@YOUR-DOMAIN.com', // a verified SendGrid sender
  fromName: 'Akari Sauna',
  alertEmails: ['team@YOUR-DOMAIN.com'], // who hears when the safety net had to act
};

cfg.since = new Date(Date.now() - cfg.lookbackDays * 864e5).toISOString().replace(/\.\d+Z$/, 'Z');
const base = `${cfg.airtableApi}/${cfg.airtableBaseId}`;
cfg.urls = {
  waitlist: `${base}/${encodeURIComponent(cfg.tables.waitlist)}`,
  log: `${base}/${encodeURIComponent(cfg.tables.log)}`,
};

return [{ json: { cfg } }];
