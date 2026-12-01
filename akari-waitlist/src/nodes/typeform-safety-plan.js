// Decides what the safety net does today, from four reads: the form's webhooks, the form itself,
// the last few days of responses, and the Waitlist.
//
//  · Webhook off or missing → switch it on (or recreate it) so sign-ups flow again.
//  · A response from someone with no Waitlist row at all → re-send it to the intake, exactly as Typeform
//    would have, with the full form definition (a real delivery only describes the questions that person saw).
//    The intake gives them their original sign-up date, so they keep their place in line.
//  · A response from someone already on the Waitlist whose row doesn't carry that sign-up time is NOT
//    re-sent: they may have left the list since, and re-sending would put them back. While the webhook was
//    off they are listed for a person to check (they may have picked a new location); otherwise the live
//    webhook already delivered it and the intake handled it.
//  · No responses at all in the lookback window → a "quiet form" alert.
const { cfg } = $('Config').first().json;
const body = (name) => { const j = $(name).first().json; return j && j.body !== undefined ? j.body : j; };
const hooks = (body('Get Webhooks') || {}).items || [];
const form = body('Get Form') || {};
const responses = ((body('Get Responses') || {}).items || []).filter((r) => r.submitted_at);
const rows = $('Get Waitlist').all().flatMap((i) => i.json.records || []);
if (!Array.isArray(form.fields)) throw new Error(`Typeform safety net: could not read form ${cfg.formId}`);

// 1 · The webhook
const hook = hooks.find((h) => h.url === cfg.intakeUrl);
const hookState = !hook ? 'missing' : hook.enabled ? 'on' : 'off';
const enable = hookState === 'on' ? null : {
  tag: encodeURIComponent(hook ? hook.tag : cfg.webhookTag),
  body: { url: cfg.intakeUrl, enabled: true, verify_ssl: true, event_types: { form_response: true } },
};

// 2 · The definition a webhook delivery carries, rebuilt for every question on the form
const fields = [];
for (const f of form.fields) {
  if (f.type === 'contact_info') {
    for (const s of (f.properties || {}).fields || []) fields.push({ id: s.id, ref: s.ref, type: s.type, title: s.title, properties: {} });
  } else if (Array.isArray((f.properties || {}).choices)) {
    fields.push({
      id: f.id, ref: f.ref, type: f.type, title: f.title, properties: {},
      allow_multiple_selections: !!f.properties.allow_multiple_selection,
      choices: f.properties.choices.map((c) => ({ id: c.id, ref: c.ref, label: c.label })),
    });
  } else fields.push({ id: f.id, ref: f.ref, type: f.type, title: f.title, properties: {} });
}
const definition = { id: form.id || cfg.formId, title: form.title || '', fields };

// 3 · Who is missing
const lc = (s) => String(s || '').trim().toLowerCase();
const joined = new Map(); // email → sign-up times on the Waitlist
for (const r of rows) {
  const e = lc(r.fields.Email);
  if (!e) continue;
  if (!joined.has(e)) joined.set(e, new Set());
  if (r.fields['Joined At']) joined.get(e).add(Date.parse(r.fields['Joined At']));
}
const emailOf = (r) => lc(((r.answers || []).find((a) => a.type === 'email') || {}).email);
const nameOf = (r) => (r.answers || []).filter((a) => a.type === 'text' && /name/i.test(((fields.find((f) => f.id === (a.field || {}).id) || {}).title) || '')).map((a) => a.text).join(' ').trim();
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });

const payloads = [];
const missed = [];
const review = [];
for (const r of responses.slice().sort((a, b) => a.submitted_at.localeCompare(b.submitted_at))) {
  const email = emailOf(r);
  if (!email) continue;
  const times = joined.get(email);
  const who = `${nameOf(r) || email} (signed up ${day(r.submitted_at)})`;
  if (!times) {
    missed.push(who);
    payloads.push({
      event_id: `safety-net-${r.token}`,
      event_type: 'form_response',
      form_response: { form_id: cfg.formId, token: r.token, landed_at: r.landed_at, submitted_at: r.submitted_at, definition, answers: r.answers || [], hidden: r.hidden || {} },
    });
  } else if (!times.has(Date.parse(r.submitted_at)) && hookState !== 'on') {
    review.push(`${who}, ${email}`);
  }
}
const quiet = responses.length === 0;

// 4 · What to tell the team
const lines = [];
if (hookState === 'off') lines.push('The waitlist form had stopped sending sign-ups to the waitlist. It has been switched back on.');
if (hookState === 'missing') lines.push('The waitlist form had no connection to the waitlist. It has been reconnected.');
if (missed.length) lines.push(`${missed.length} sign-up${missed.length === 1 ? '' : 's'} had not reached the waitlist and ${missed.length === 1 ? 'has' : 'have'} been added with the original sign-up date: ${missed.join('; ')}.`);
if (review.length) lines.push(`Already on the waitlist, but signed up again while the form was disconnected. Check in Typeform whether they chose a new location, and add it by hand if so: ${review.join('; ')}.`);
if (quiet) lines.push(`No one has signed up through the waitlist form in the last ${cfg.lookbackDays} days. Check the form is still live and linked from the website.`);

let alert = null;
let log = null;
if (lines.length) {
  const subject = quiet && lines.length === 1 ? 'Waitlist form: no sign-ups in the last few days' : 'Waitlist form: sign-ups restored';
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = `${lines.join('\n\n')}\n\nThis check runs every morning. Nothing needs doing unless a step above asks for it.`;
  const html = `${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<p style="color:#666">This check runs every morning. Nothing needs doing unless a step above asks for it.</p>`;
  alert = {
    personalizations: [{ to: cfg.alertEmails.map((email) => ({ email })) }],
    from: { email: cfg.fromEmail, name: cfg.fromName },
    subject,
    content: [{ type: 'text/plain', value: text }, { type: 'text/html', value: html }],
  };
  log = { records: [{ fields: { Summary: `Typeform check · ${subject}`, Timestamp: new Date().toISOString(), Event: 'Typeform Check', Source: 'Typeform', Detail: lines.join('\n') } }], typecast: true };
}

return [{ json: { hookState, enable, payloads, missed: missed.length, review: review.length, quiet, alert, log } }];
