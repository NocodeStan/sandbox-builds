// Typeform safety net (1 Dec): Typeform switched the intake webhook off after one failed delivery on 13 Nov and
// 66 sign-ups never arrived. The daily check switches it back on and re-sends only people missing from the Waitlist.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseConfig, daysAgo, hoursAgo, records, runNode } from './harness.mjs';

const cfg = () => ({ ...runNode('typeform-safety-config', {})[0].json.cfg, formId: 'FORM1', intakeUrl: 'https://n8n.test/webhook/akari-waitlist/intake', alertEmails: ['team@akari.test'], fromEmail: 'waitlist@akari.test' });

// A form shaped like Akari's: contact block, location question, one membership question per location.
const FORM = {
  id: 'FORM1', title: 'Waitlist',
  fields: [
    { id: 'contact', type: 'contact_info', title: 'Contact Info', ref: 'c', properties: { fields: [
      { id: 'first', ref: 'f1', type: 'short_text', title: 'First name' },
      { id: 'last', ref: 'f2', type: 'short_text', title: 'Last name' },
      { id: 'phone', ref: 'f3', type: 'phone_number', title: 'Phone number' },
      { id: 'email', ref: 'f4', type: 'email', title: 'Email' },
    ] } },
    { id: 'loc', type: 'multiple_choice', title: '*Which location are you interested in joining?*', ref: 'l', properties: { allow_multiple_selection: true, choices: [
      { id: 'wb', ref: 'wb', label: 'Williamsburg - Akari Sauna - (202 Grand St.)' },
      { id: 'gp', ref: 'gp', label: 'Greenpoint - Akari Sauna - (1 Main St.)' },
    ] } },
    { id: 'wbm', type: 'multiple_choice', title: '*Which Williamsburg membership(s) are you *\n*interested in?*', ref: 'wbm', properties: { allow_multiple_selection: true, choices: [
      { id: 'wbu', ref: 'wbu', label: 'Unlimited - $220/month' },
    ] } },
    { id: 'gpm', type: 'multiple_choice', title: '*Which Greenpoint membership(s) are you *\n*interested in?*', ref: 'gpm', properties: { allow_multiple_selection: true, choices: [
      { id: 'gpu', ref: 'gpu', label: 'Unlimited - $220/month' },
    ] } },
  ],
};
// A response as the Responses API returns it (the same answer shape a webhook delivers).
const response = (email, submittedAt, { first = 'Nick', last = 'Reyes', where = 'Williamsburg' } = {}) => ({
  token: `tok-${email}`, landed_at: submittedAt, submitted_at: submittedAt,
  answers: [
    { field: { id: 'first', type: 'short_text' }, type: 'text', text: first },
    { field: { id: 'last', type: 'short_text' }, type: 'text', text: last },
    { field: { id: 'email', type: 'email' }, type: 'email', email },
    { field: { id: 'loc', type: 'multiple_choice' }, type: 'choices', choices: { labels: [where === 'Williamsburg' ? 'Williamsburg - Akari Sauna - (202 Grand St.)' : 'Greenpoint - Akari Sauna - (1 Main St.)'] } },
    { field: { id: where === 'Williamsburg' ? 'wbm' : 'gpm', type: 'multiple_choice' }, type: 'choices', choices: { labels: ['Unlimited - $220/month'] } },
  ],
});
const hook = (enabled) => ({ tag: 'phoenix:1', url: 'https://n8n.test/webhook/akari-waitlist/intake', enabled });
const plan = ({ hooks = [hook(true)], responses = [], waitlist = [] } = {}) => runNode('typeform-safety-plan', {
  nodes: {
    Config: [{ json: { cfg: cfg() } }],
    'Get Webhooks': [{ json: { items: hooks } }],
    'Get Form': [{ json: FORM }],
    'Get Responses': [{ json: { items: responses } }],
    'Get Waitlist': records(waitlist),
  },
})[0].json;
const row = (email, joinedAt, f = {}) => ({ id: `rec${email.length}`, fields: { Email: email, 'Joined At': joinedAt, Status: 'Waiting', ...f } });

test('a switched-off webhook is switched back on, and the team is told', () => {
  const p = plan({ hooks: [hook(false)], responses: [response('a@x.com', hoursAgo(5))], waitlist: [row('a@x.com', hoursAgo(5))] });
  assert.equal(p.hookState, 'off');
  assert.equal(p.enable.tag, 'phoenix%3A1');
  assert.deepEqual(p.enable.body, { url: 'https://n8n.test/webhook/akari-waitlist/intake', enabled: true, verify_ssl: true, event_types: { form_response: true } });
  assert.match(p.alert.content[0].value, /switched back on/);
  assert.equal(p.log.records[0].fields.Event, 'Typeform Check');
});

test('a missing webhook is recreated under the configured tag', () => {
  const p = plan({ hooks: [], responses: [response('a@x.com', hoursAgo(5))], waitlist: [row('a@x.com', hoursAgo(5))] });
  assert.equal(p.hookState, 'missing');
  assert.equal(p.enable.tag, 'akari-waitlist-intake');
  assert.match(p.alert.content[0].value, /reconnected/);
});

test('someone with no Waitlist row is re-sent, and the intake reads the payload like a real delivery', () => {
  const at = '2026-11-25T02:42:38Z';
  const p = plan({ hooks: [hook(false)], responses: [response('nick@x.com', at)] });
  assert.equal(p.payloads.length, 1);
  const body = p.payloads[0];
  assert.equal(body.event_type, 'form_response');
  assert.equal(body.form_response.submitted_at, at);
  assert.ok(body.form_response.definition.fields.some((f) => f.id === 'wbm'), 'full definition, including questions this person never saw');
  const parsed = runNode('parse-typeform', { nodes: { Config: [{ json: { cfg: baseConfig(), body } }] } })[0].json;
  assert.equal(parsed.email, 'nick@x.com');
  assert.equal(parsed.name, 'Nick Reyes');
  assert.equal(parsed.joinedAt, at, 'keeps the original sign-up date, so the place in line is kept');
  assert.deepEqual(parsed.queues.map((q) => `${q.location}|${q.membership}`), ['Williamsburg|Unlimited']);
  assert.match(p.alert.content[0].value, /1 sign-up had not reached the waitlist and has been added with the original sign-up date: Nick Reyes \(signed up Nov 24\)/);
});

test('a sign-up already on the Waitlist with that sign-up time is left alone; nothing to report', () => {
  const at = hoursAgo(20);
  const p = plan({ responses: [response('a@x.com', at)], waitlist: [row('a@x.com', at.replace('Z', '.000Z'))] });
  assert.equal(p.payloads.length, 0);
  assert.equal(p.alert, null);
  assert.equal(p.log, null);
});

test('someone already on the Waitlist is never re-sent, even if they have left it since (no re-adding people who asked to go)', () => {
  const p = plan({ responses: [response('gone@x.com', hoursAgo(10))], waitlist: [row('gone@x.com', daysAgo(30), { Status: 'No Longer Interested' })] });
  assert.equal(p.payloads.length, 0);
  assert.equal(p.alert, null, 'with the webhook on, the live delivery already went through the intake');
});

test('while the webhook was off, a repeat sign-up from someone already listed is flagged for a person to check', () => {
  const p = plan({ hooks: [hook(false)], responses: [response('a@x.com', hoursAgo(10), { where: 'Greenpoint' })], waitlist: [row('a@x.com', daysAgo(30))] });
  assert.equal(p.payloads.length, 0);
  assert.equal(p.review, 1);
  assert.match(p.alert.content[0].value, /signed up again while the form was disconnected.*a@x\.com/s);
});

test('no responses at all in the lookback window raises the quiet-form alert', () => {
  const p = plan({ responses: [] });
  assert.equal(p.quiet, true);
  assert.equal(p.alert.subject, 'Waitlist form: no sign-ups in the last few days');
  assert.match(p.alert.content[0].value, /No one has signed up through the waitlist form in the last 3 days/);
});

test('an unreadable form stops the run instead of re-sending broken payloads', () => {
  assert.throws(() => runNode('typeform-safety-plan', {
    nodes: { Config: [{ json: { cfg: cfg() } }], 'Get Webhooks': [{ json: { items: [] } }], 'Get Form': [{ json: { code: 'FORM_NOT_FOUND' } }], 'Get Responses': [{ json: { items: [] } }], 'Get Waitlist': records([]) },
  }), /could not read form/);
});
