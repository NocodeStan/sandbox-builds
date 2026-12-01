# Akari Sauna · Waitlist Automation v1 — Build & Test Guide

Source of truth: Eraser board **Waitlist Automation_1.0** (11 Sep call notes + architecture diagram) plus the **24 Sep client clarifications** (email first, 24h hold covers tours, Send Now at any time, manual reorder permanent).

![n8n canvas after import](docs/canvas.png)

## 0. What's in the box

| File | Purpose |
|---|---|
| `n8n/akari-waitlist-automation.json` | **Import this.** The whole automation: 54 working nodes (+7 notes) in 5 lanes + a shared executor. |
| `n8n/akari-waitlist-error-alert.json` | **Import this too.** Emails you when any execution fails. |
| `airtable/setup-airtable.mjs` | Optional: creates the base (or adds to an existing one) with the three tables, correct field types and 12 seeded queues. |
| `src/` | Source for every Code node (the JSON is generated from here). |
| `build/build-workflow.mjs` | Rebuilds the JSON from `src/` (`npm run build`). |
| `test/` | 46 unit tests (`npm test`) and a 16-check end-to-end run in real n8n (`npm run e2e`). |

**What has been verified**

| Check | Result |
|---|---|
| Business rules (46 unit tests) | ✅ pass |
| Imported into **n8n 2.40.6** with the CLI and published; every lane driven through its real webhooks against strict mock Airtable/SendGrid services (auth, 10-record batches, formula filters, pagination, 5 req/s limit) | ✅ 16/16 |
| Imported through the **n8n editor UI** in Chromium; all 17 HTTP nodes stay linked to credentials; credential ID shown in the URL; error workflow publishes from the UI | ✅ |
| Error workflow fires and emails on a failed execution | ✅ |
| Live Airtable, live SendGrid, live Typeform, n8n 1.x | ❌ Not run from here. Stages 1–3 of the test plan (§6) cover these. Node versions used also exist in n8n ≥ 1.60. |

---

## 1. Scope: what v1 does, traced to the board

| Board requirement | Where it lives |
|---|---|
| **Step 1** Typeform intake: name, email, phone, multi-select memberships × locations; one queue per location + membership; a person can be on several queues | Lane 1 · Intake |
| **Step 2** Spot opens when staff enter an end date in Glofox *(webhook availability pending confirmation)* | Hourly engine re-checks every queue. A Glofox webhook trigger is already wired but **disabled** until Glofox confirms the event exists. |
| **Step 2** Recount current members | `Active Members` on the Capacity table (staff-maintained in v1). |
| **Step 3** Admin minimum per location + membership; below it → work out how many to invite | Capacity table + Plan Engine Actions (gap maths below) |
| **Step 4** Warm people first; "Prioritise new members" toggle; Send Now override | Plan Engine Actions · Lane 4 |
| **Prioritisation** 1 new signup ≈ 3 existing-member upgrades | `newMemberWeight: 3` |
| **24 Sep** Manual reorder stays available permanently | `Manual Rank` column always wins |
| **Step 5** Early heads-up to the next ~10 in each queue | Plan Engine Actions (`primeCount: 10`) |
| **Step 6** Invite by email (SendGrid) with a response window | Executor → SendGrid; `holdHours: 48` (was 24; changed at Jack's request, 27 Oct) |
| **24 Sep** The 24h window *holds the spot*; tours convert at over 90% | Hold counts against the gap. Plus a **"tour first"** response that keeps holding the spot (see A1). |
| **Step 7** Yes → signup link (Glofox handles payment) · Not now → "Not Right Now", manual follow-up · No → "No Longer Interested", reason captured · no reply → Warm, keeps priority | Lane 3 · Candidate response. No reply → No Reply since Jack's 5 Nov change (see A4) |
| **Notes** Late reply goes to Warm, no penalty | Decide Response |
| **Step 7** Unlimited → removed from other queues automatically; lower tier → asked whether to stay | Decide Response (+ one-click "remove me" link) |
| **Diagram** No-reply bucket, to be re-engaged by a campaign | First missed window → `No Reply` status (Jack, 5 Nov); staff can put them back (§9) |
| **Step 8** Daily email: invited, signed up, not now, no longer interested (with reasons), conversion by location | Lane 5 · Daily report (07:30), in Jack's template 4 layout (5 Nov) |
| **Out of scope** Keep-warm nurture sequence, SMS, live Glofox sync | Not built. SMS can be added later on the same executor. |

## 2. Decisions to confirm with the client

Each one is a single setting or a small code change if they want it different.

| # | What I built | Why | Change it via |
|---|---|---|---|
| A1 | **"I'd like a tour first"** is a 4th response. It holds the spot, alerts the team and (27 Oct) sends the candidate to their location's **Cal.com** page. The hold is released **48h after the booked tour** unless staff press **Send Sign-up Link** first; requests with no tour booked after a day are flagged in the daily report. | The 24 Sep note says tours are *the* reason for the hold. 27 Oct: Jack asked for Cal.com booking and a release rule; staff take over after the tour. | `tourBookingUrlByLocation`, `tourReleaseHours` |
| A2 | "1 new ≈ 3 upgrades" is applied as **weighted waiting time**: a new member's days waiting count 3×. | Keeps oldest-first fairness while tilting toward new members. | `newMemberWeight` (e.g. `1000` = new members always first) |
| A3 | **Manual Rank beats everything**, including Warm people. | Explicit staff intent should win. | `src/nodes/plan-engine-actions.js` sort |
| A4 | 1st missed window → **No Reply**, out of the line (Jack, 5 Nov). They come back as **Warm** (first in line) if they reply late on the old email, or if staff set Status to Warm; staff can also set Waiting to restore their original place. | Jack's test note: "remove the no reply people initially but have the option to put them back". Setting `timeoutsBeforeNoReply: 2` restores the earlier rule (1st miss → Warm after a 72h cool-off, 2nd → No Reply); the cool-off never applies to a staff put-back. | `timeoutsBeforeNoReply`, `warmCooldownHours` |
| A5 | A person holds **one live invite at a time** across all their queues. | Avoids two simultaneous offers to the same person. | Plan Engine Actions |
| A6 | **Send Now** sends the same invite email, whose "Yes" button is the tracked signup link. It also counts as a held spot for that queue. | Tracking the "Yes" is what makes the Signed Up status, the reporting and the Unlimited clean-up work. | `src/nodes/build-send-now.js` |
| A7 | **Signed Up = clicked Yes.** Payment happens in Glofox, which we don't read in v1. Signups since staff last updated `Active Members` count against the gap, so the queue isn't over-invited. | There's no Glofox sync in v1. | Keep `Active Members` current; the count resets automatically when edited. |
| A8 | Lower-tier signup: stays on other lists, and the confirmation email has a one-click "remove me from my other waitlists" link. | Board: "asked whether to stay". | — |
| A9 | Invites and heads-ups are only sent **08:00–20:00 New York time**; timeouts are processed around the clock. The engine runs **hourly**. | Nobody gets a 24h clock started at 3am. | `sendWindow`, `Every Hour` trigger |
| A10 | "Prioritise New Only" is **per queue**, a column on Capacity. | The board doesn't say whether it's global; per queue can do both. | Set every row the same for a global switch. |
| A11 | The heads-up email has two buttons: **I'm still interested** (stamps `Interest Confirmed At`, logs *Still Interested*, keeps their place) and **Remove me from the waitlist** (→ No Longer Interested with an optional reason). Both act on the lists named in that email only, and only while the row is Primed. | Jack, 5 Nov (T7): know who is actually ready. Heads-up links can't be used to claim a spot. | `src/nodes/decide-response.js` |
| A12 | A queue whose open spots (Minimum − Active − pending − holds) exceed **15** is **paused**: no invites or heads-ups, one alert email a day to `teamEmails` (*Check Minimum Members…*), logged *Queue Paused*, listed in the daily summary. | Jack, 5 Nov (decision 4): a typo like 500 for 50 would otherwise send 10 invites an hour. **Raise it before opening a new location** with a large minimum. | `pauseIfOpenSpotsOver` |
| A13 | "Not ready yet" people are listed in the daily summary once **60 days** have passed since they answered, for a manual check-in. | Jack, 5 Nov (decision 1). Nothing is sent to them automatically. | `notReadyFollowUpDays` |

---

## 3. How it fits together

```mermaid
flowchart LR
  TF[Typeform] -->|webhook| IN[1 · Intake]
  CRON[Every hour] --> EN[2 · Engine]
  EML[Candidate clicks email button] -->|GET → confirm page → POST| RS[3 · Response]
  AT[Airtable 'Send Now' button] --> SN[4 · Send Now]
  RPT[07:30 daily] --> RP[5 · Report]
  IN --> A[(Airtable)]
  EN --> X[Executor]
  RS --> X
  SN --> X
  X -->|1 update rows · 2 log · 3 email| A
  X --> SG[SendGrid]
  RP --> SG
  RS -->|Yes| GF[Glofox signup page]
```

- Every trigger is tagged with a **route**, passes through the one **Config** node, and a **Route** switch sends it to its lane.
- The lanes only **decide** what to do. They output "action" items: *update this row · maybe send this email · log this event*.
- The **Executor** carries those actions out in a safe order: tokens → Airtable rows → activity log → emails. If an Airtable write fails, no email goes out.

**Gap maths (per queue):** `open spots = Minimum Members − Active Members − signups since last recount − live holds (Invited + Tour Requested)`. The engine invites that many (max 10 per run) in priority order, then sends a heads-up to the next 10 in line who haven't had one.

**Priority order:** Manual Rank (lowest first) → Warm → weighted waiting time → joined first. Existing members are skipped entirely when "Prioritise New Only" is on.

### Status lifecycle (Waitlist › Status)

| Status | Set by | Next |
|---|---|---|
| Waiting | Intake / staff | Primed or Invited |
| Primed | Engine (heads-up sent) | Invited · No Longer Interested ("Remove me" button) |
| Invited | Engine or Send Now (48h hold) | Signed Up · Tour Requested · Not Right Now · No Longer Interested · No Reply (timeout) |
| Tour Requested | Candidate | Staff **Send Sign-up Link** → Signed Up; or released to Not Right Now 48h after the booked tour |
| Warm | Late reply, or staff put a No Reply row back | Re-invited first on the next run |
| No Reply | Missed the 48h window (1st timeout) | Late reply → Warm; staff set Warm (first in line) or Waiting (original place) |
| Not Right Now | Candidate, or a released tour hold | Staff follow-up (no auto re-invite) |
| No Longer Interested | Candidate | Closed |
| Signed Up | Candidate clicked Yes, or staff pressed Send Sign-up Link | Closed |
| Removed | Unlimited signup elsewhere, or "remove me from other lists" | Closed |

---

## 4. Setup, step by step

### 4.1 Accounts and keys
- **Airtable personal access token** with scopes `data.records:read` and `data.records:write`, plus `schema.bases:read` and `schema.bases:write` if you'll use the setup script. Give it access to the Akari base.
- **SendGrid API key** with *Mail Send* permission. **Authenticate the sending domain (SPF/DKIM) before go-live**: a 48h hold is only fair if the invite lands in the inbox.
- **Typeform** access to the waitlist form.
- **n8n**: Cloud or self-hosted. Tested on 2.40.6. The node versions used also exist in 1.60+.
- **Glofox signup URL** for each location × membership. This is the private link staff send today.

### 4.2 Airtable base
1. Create an empty base (a copy for testing first — see §6).
2. Either run the script:
   ```bash
   # creates a new base "Akari Waitlist" with all three tables (workspace ID is in the URL: airtable.com/workspaces/wsp…)
   AIRTABLE_TOKEN=pat... AIRTABLE_WORKSPACE_ID=wsp... node airtable/setup-airtable.mjs
   # or adds the tables to an existing empty base
   AIRTABLE_TOKEN=pat... AIRTABLE_BASE_ID=app... node airtable/setup-airtable.mjs
   ```
   or build the tables by hand from §8.
3. Add the field Airtable's API can't create (if you built by hand, also add **Capacity › `Active Updated At`**: *Last modified time*, watching **only** `Active Members`; the script creates it for you):
   - **Waitlist › `Send Now`**: *Button* → *Open URL*, with this formula:
     ```
     "https://YOUR-N8N-HOST/webhook/akari-waitlist/send-now?id=" & RECORD_ID() & "&k=YOUR-SEND-NOW-SECRET"
     ```
   - **Waitlist › `Send Sign-up Link`**: *Button* → *Open URL*, same secret:
     ```
     "https://YOUR-N8N-HOST/webhook/akari-waitlist/send-signup?id=" & RECORD_ID() & "&k=YOUR-SEND-NOW-SECRET"
     ```
   - **A "Line" view** on Waitlist (views can't be created through the API): filter *Status is any of Waiting, Primed, Warm*; group by *Location*, then *Membership*; sort by **Priority Score**, 9→1. That's the order the engine works through. The script creates Priority Score; if Airtable refuses, it prints the formula to paste.
4. Fill in each Capacity row you'll use: `Minimum Members` (the target), `Active Members` (current members with that membership at that location), `Signup URL`, optionally `Price` and `Tour Booking URL`, then tick **Enabled** only when you're ready. The engine's goal is to fill **Minimum − Active** spots from the waitlist (less sign-ups since the last count and open holds): Active 100, Minimum 120 → 20 invites over time, at most 10 per hourly run. Queues with no Signup URL never send invites. Rows appear by themselves as people pick each queue on the form; for the imported backing list, create a row per queue (Location and Membership spelled exactly as on the form).
5. Import the backing list: fill `airtable/waitlist-import-template.csv` (delete the two EXAMPLE rows) and CSV-import it into **Waitlist**. `Status = Waiting`, the original date in `Joined At` (so they keep their place ahead of newer sign-ups), `Entry Source = Admin`, `Member Type = Existing` for upgrades and switches. **Location and Membership must be spelled exactly as the form produces them** (e.g. `LES`, `Limited 4-Visit/Month`), or those people form a separate queue. The daily summary flags any queue with people on it but no Capacity row.

### 4.3 n8n credentials
Create two **Header Auth** credentials:

| Credential name | Header name | Header value |
|---|---|---|
| Airtable PAT (Akari) | `Authorization` | `Bearer pat…` |
| SendGrid API Key (Akari) | `Authorization` | `Bearer SG.…` |

Open each one and copy its **ID** from the browser URL (`…/home/credentials/<ID>`).

### 4.4 Prepare the JSON (1 minute)
In **both** JSON files, find and replace:
- `akariAirtablePAT` → your Airtable credential ID
- `akariSendGridKey` → your SendGrid credential ID

Why: n8n drops credential references it can't match by ID when you import, even when the names match (verified in the n8n 2.x editor). With the IDs swapped in, all 17 HTTP nodes arrive already connected. If you skip this, you'll have to pick the credential on each HTTP node by hand.

### 4.5 Import and configure
1. n8n → **Import from file** → `akari-waitlist-error-alert.json`. In **Build Alert Email**, set `fromEmail` and `adminEmails`. Then **Publish** it (2.x: *Publish* → name the version → *Publish*; 1.x: not required). n8n 2.x only runs error workflows that are published.
2. **Import from file** → `akari-waitlist-automation.json`.
3. Open **Config** and set:

| Key | Set to |
|---|---|
| `airtableBaseId` | `app…` from the base URL |
| `publicWebhookBase` | `https://<your-n8n-host>/webhook/akari-waitlist` (production URL, no trailing slash) |
| `fromEmail` / `fromName` / `replyToEmail` | SendGrid-verified sender |
| `teamEmails` | Where daily reports and tour alerts go |
| `sendNowSecret` | A long random string. Must match the Airtable button formula. Until you change it from `CHANGE-ME`, Send Now is refused. |
| `sandboxMode` | Leave `true` until Stage 2 of testing |
| `testRecipient` | Your own inbox for Stage 2, then `''` |
| `allowedRecipients` | While `testRecipient` is set, these get their email for real: `'name@x.com'` (also matches `name+2@x.com`) or `'@domain.com'` |
| `tourBookingUrlByLocation` | Fallback Cal.com page per location (keys as on the form, e.g. `LES`). The Capacity row's **Tour Booking URL** wins. Blank = the "when suits you?" box |
| `tourChoiceLocations` | Queues with no booking page of their own that offer a choice of locations to tour: `{ 'All-Access': ['Williamsburg', 'Greenpoint', 'LES'] }`. A Tour Booking URL on the Capacity row still wins |
| `upgradeTeamEmails` | Where existing members' upgrade answers go (blank = `teamEmails`) |
| `priceByTier` | Fallback price per membership name. The Capacity row's **Price** wins; neither = "pricing on the membership page" |
| `tourReleaseHours` | How long after the booked tour the hold is released (48) |
| `calWebhookSecret` | A long random string. It goes on the end of the Cal.com webhook URL (§4.7) |
| `timeoutsBeforeNoReply` | `1` = a missed invite goes straight to No Reply (Jack, 5 Nov). `2` = one more chance via Warm first |
| `pauseIfOpenSpotsOver` | `15`. A queue with more open spots than this is paused and the team is emailed. Raise it when a new location opens with a large minimum |
| `notReadyFollowUpDays` | `60`. "Not ready yet" people appear in the daily summary for a check-in after this |
| `dashboardUrl` | The "here" link at the end of the daily summary (e.g. a shared Airtable interface). Blank = the Airtable base |

4. Workflow **Settings** → *Error workflow* → **Akari Waitlist · Error Alert**. Check the timezone is America/New_York (it's already set in the JSON).
   In **Akari Waitlist · Error Alert** itself: set `fromEmail` to a verified SendGrid sender and `adminEmails` to real inboxes in its *Build Alert Email* node, and set Settings → *This workflow can be called by* → **Any workflow**. With the default (same owner only), alerts from workflows created through the API or in another project are refused silently.
5. **Publish** (2.x) / **Activate** (1.x). The email links point at production webhook URLs, so response flows only work on a published workflow.

### 4.6 Typeform (one consolidated form)
Typeform → **Connect → Webhooks** → add `https://<your-n8n-host>/webhook/akari-waitlist/intake` and switch it on. Switch the webhook **off** on any old forms.

The workflow holds **no list of locations or memberships**. It reads them from the form, so the team can add a location or a membership in Typeform without a workflow change. Three rules keep that working:

| Rule | Example on the live form |
|---|---|
| **The location question's title contains the word "location".** A choice's name is the text before ` - ` or `(`. | "Williamsburg - Akari Sauna - (202 Grand St.)" → **Williamsburg** · "All-Access (Akari Sauna locations)" → **All-Access** · "Akari Yu (888 Lorimer St) (coming soon!)" → **Akari Yu** |
| **Each membership question's title contains the word "membership" and the location's name** (as above). It belongs to that location. | "Which **Williamsburg** membership(s) are you interested in?" |
| **A membership choice's name is the text before ` - ` or `(`.** A `$` amount in it becomes the price on a new Capacity row. | "Limited 4-Visit/Month - $140/month" → **Limited 4-Visit/Month**, $140 · "$XXX" → no price |

The first time someone picks a location + membership that has no Capacity row, the workflow **creates the row, switched off**, with Minimum and Active at 0. The daily summary lists it under *Details to check* until staff set Minimum, Active and Signup URL and tick Enabled. Nothing is sent from it before then. **Renaming a choice label creates a new queue** (the name is the identity), so fix typos before people pick them, or rename the Waitlist and Capacity values in Airtable to match.

All-Access is its own queue (its own Capacity row, price and Signup URL), not a shortcut for "both locations". A form with a single membership question that names no location still works: its answers apply to every location ticked. A ticked location with no membership answer, or membership questions the parser can't place, are saved as far as possible and listed in the daily summary.

A yes/no question containing "existing … member" sets Member Type. A short-text question containing "zip"/"postal" or "how … hear … about" is captured into `Zip Code` / `Referral Source`. Free-text "Other" answers never create a location or membership.

---

### 4.7 Cal.com
1. One booking page (event type) per location. Put each link in `tourBookingUrlByLocation`.
2. Cal.com → **Settings → Developer → Webhooks → New**: Subscriber URL `https://<your-n8n-host>/webhook/akari-waitlist/tour-booking?k=<calWebhookSecret>`, events **Booking Created**, **Booking Rescheduled**, **Booking Cancelled**. Leave the payload template as default.
3. The candidate's name and email are pre-filled from the link, and the link carries their Airtable row ID, so each booking lands on the right row as **Tour At**. A booking made outside the email link is matched by email to a row that's waiting for a tour. If you arrange a tour by phone, type the time into **Tour At** yourself; the 48h release works the same way.

---

### 4.7a Tours and existing members (13 Nov, after go-live)
- **Tour first** with a booking page (the queue's Tour Booking URL, or Config's link for its location) sends the person straight to Cal.com and **does not email the team**: the Cal.com booking notifies them, and **Tour At** fills in through the webhook. All-Access shows a page with the three locations' booking links (`tourChoiceLocations`). Only queues with no booking page at all keep the "when suits you?" box and the team email. Unbooked requests still appear in the daily summary (*Tour requests not yet booked*). Turning off "Requires confirmation" on the Cal.com event types is a Cal.com setting.
- **Existing members** can't use the direct Glofox sign-up link. The daily Glofox sync writes **Glofox Membership** on each waitlist row whose email holds a membership in Glofox (same statuses as `countStatuses`). Their invite (engine or Send Now) is the upgrade version with three buttons: *Upgrade today - prorate the difference*, *Upgrade on my next billing cycle* (both → Signed Up, spot taken, Unlimited still removes them from other lists) and *Keep my current membership* (→ No Longer Interested). Each answer emails `upgradeTeamEmails` (or `teamEmails`) with what to change in Glofox. Someone who signs up between syncs gets the standard invite until the next morning's sync marks them.

### 4.8 Glofox member sync (`akari-glofox-member-sync.json`)
Keeps **Active Members** true to Glofox, once a day at 5:30am New York (before the 7:30 summary and the first 8am invites).

1. n8n → **Credentials → New → Multiple Headers Auth**, name `Glofox_headers`, with three headers: `x-api-key`, `x-glofox-api-token`, `x-proxy-key` (the same values the Glofox nodes use today). Open **Glofox Members** in the sync workflow and pick it.
2. **Config** in the sync: `airtableBaseId`, `glofoxApi` (proxy base, ending `/prod`), `branches` (Glofox branch IDs: Williamsburg `64c98…`, Greenpoint `67cf4…`, LES `6a174…`), `countStatuses` (`['ACTIVE', 'PAUSED', 'LOCKED', 'FUTURE']`: everyone holding a membership, so pauses and failed payments don't open spots; Jack, 11 Nov).
3. Capacity › **Glofox Memberships**: the Glofox membership names counted for that row, one per line, spelled as Glofox shows them (e.g. `Unlimited Membership` and `Unlimited Membership - Founding Members` both count for Williamsburg · Unlimited). Rows with this column empty are left alone.
4. Settings → Error workflow → **Akari Waitlist · Error Alert**, then **Publish**. **Run Now** runs it on demand.

What it does: pages through every member of each branch (about 45 requests, ~15 seconds), counts each person once, adds up each row's names, writes **Active Members** only where the number changed, and stamps **Active Counted At** on every mapped row (the engine treats that as a recount, so sign-ups before it stop counting as pending). Safety: an error page, a missing branch or an incomplete list stops the run with nothing changed (and the error alert fires); a count that falls by more than half (`maxDropShare`) is held back and flagged. It then marks existing members on the Waitlist (**Glofox Membership**, see 4.7a), writing only rows that change. Each run writes one **Active Synced** row to the Activity Log listing what changed, mapped names Glofox doesn't know, and Glofox memberships not counted in any queue. The daily summary flags a sync that hasn't run in a day, held-back counts and unknown names. Successful runs don't save execution data in n8n, so member details aren't kept there.

### 4.9 Revenue verification and the leadership dashboard (13 Nov)
"Signed Up" means the person pressed **Sign up** and was sent to Glofox; it doesn't prove they paid. The same daily sync closes that gap:

- **Glofox Verified At**: set once, the first morning Glofox shows an invited person (matched by **email**) holding one of their queue's memberships (the Capacity row's **Glofox Memberships**, statuses in `countStatuses`) that started no earlier than the day before their invite. People never invited, and memberships that started before the invite, are not credited. A **Purchase Verified** row goes to the Activity Log. It is never cleared.
- **Monthly Value**: what the person adds per month: the queue's Capacity **Price**, or for an existing member's upgrade the difference from the queue they already hold (All-Access Daytime $205 − Greenpoint Daytime $165 = $40). Fixed at verification (Glofox's monthly plan price when it has one).
- **Glofox Check**: for Signed Up and Tour Requested rows, what Glofox shows: *no Glofox account under this email yet*, *Glofox account, no membership yet*, or the membership they hold. These are the follow-ups: sign-ups that never completed.
- Formulas for the Interface: **Revenue Stage** (1 · Purchase verified … 9 · Waiting), **Verified MRR**, **Committed MRR** (signed up, not yet seen in Glofox), **Tour Pipeline MRR**, **Open Offer MRR**, **Verified Annual Value**, **Hours to Reply**; Capacity › **Open Spots**, **Fill Rate**, **Open Spots Value** (open spots × price, enabled queues).

Limits: email is the only match key, so someone who buys under another email shows as *no Glofox account* and isn't credited (staff can see this in Glofox Check). The figures are monthly list prices, not collected cash; discounts and failed payments aren't visible through the member list.

### 4.10 Typeform safety net (`akari-typeform-safety-net.json`, 1 Dec)
**Why:** at 03:27 UTC on 13 Nov one Typeform delivery failed while the main workflow was being redeployed, and Typeform switched the intake webhook off a second later. It never retries, so 66 sign-ups (to 1 Dec) never reached Airtable. They were backfilled on 1 Dec with their original sign-up dates.

**What it does** (daily 6:15am New York, its own workflow, so it never touches the live intake):
- Reads the form's webhooks. Off → switched back on; missing → recreated (tag `webhookTag`).
- Reads the form and the last `lookbackDays` (3) of responses, and the Waitlist.
- A response whose email has **no Waitlist row at all** is re-sent to the intake with the full form definition (a real delivery only describes the questions that person saw, so a borrowed one drops other locations). The intake adds them with `Joined At` = the Typeform submission time.
- Someone already on the Waitlist is **never** re-sent (they may have left since). While the webhook was off, a repeat sign-up from a listed person is named in the email for a person to check.
- No responses at all in the window → "no sign-ups in the last few days" email.
- Emails `alertEmails` and logs a **Typeform Check** row only when one of the above happened. Silent otherwise.

**Setup:** Typeform personal token (forms:read, responses:read, webhooks:read, webhooks:write) as a Header Auth credential (`Authorization: Bearer <token>`); Config: `airtableBaseId`, `formId`, `intakeUrl`, `fromEmail`, `alertEmails`.

**Deploying the main workflow:** updating a published workflow through the API unpublishes it for a moment, and any Typeform delivery in that window fails and switches the webhook off. Deploy outside sign-up peaks, and check the webhook is on afterwards (the safety net also repairs it next morning).

---

## 5. Node-by-node reference

### Shared entry
| Node | Type | What it does |
|---|---|---|
| Typeform: New Submission | Webhook POST `/akari-waitlist/intake` | Typeform submission in. Responds via node, only after the save. |
| Every Hour | Schedule `0 * * * *` | Runs the engine. |
| Run Engine Now (manual) | Manual trigger | Runs the engine from the editor while testing. |
| Glofox: End Date Entered (pending) + Acknowledge Glofox | Webhook POST `/glofox-end-date` + Respond | **Disabled.** Enable both if Glofox confirms the end-date webhook; it just triggers an extra engine run. |
| Candidate Opens Link | Webhook GET `/respond` | Email button clicked → confirmation page. |
| Candidate Confirms | Webhook POST `/respond-confirm` | Button on the confirmation page → the actual change. |
| Airtable: Send Now Button | Webhook GET `/send-now?id=&k=` | Staff override. |
| Daily Report 7:30am | Schedule `30 7 * * *` | Daily summary, before doors open. |
| Route: Intake / Engine / Response View / Response Commit / Send Now / Report | Set | Tags the item with its lane. |
| **Config** | Code | **The only node to edit.** All settings, URLs and business-rule numbers. |
| Route | Switch | Sends each item to its lane. |

### Lane 1 · Intake
| Node | Type | What it does |
|---|---|---|
| Parse Typeform | Code | Pulls out email (lower-cased), name, phone, member type, and each location with the memberships from the question that names it (§4.6). Names and prices come from the form's labels; no list of locations or memberships lives in the workflow. A submission with no email, location or membership **fails loudly** (error alert); partial problems are logged and listed in the daily summary. |
| Find Existing Entries | HTTP GET Airtable | This email's current rows. |
| Build New Entries | Code | Skips queues they're already active on; batches new rows 10 at a time. |
| Anything New? | IF | Duplicate submission → just acknowledge. |
| Create Waitlist Entries | HTTP POST Airtable | Creates rows: `Status = Waiting`, `Joined At` = Typeform submit time. |
| Log: Joined | HTTP POST Airtable | One Activity Log row per new entry (with any form warnings in Detail). |
| Get Capacity (intake) → Build New Queues → Any New Queues? → Create Capacity Rows | HTTP GET / Code / IF / HTTP POST | A location + membership picked for the first time gets a Capacity row, switched off, Minimum and Active 0, Price from the label. |
| Acknowledge Typeform / Acknowledge Duplicate | Respond to Webhook | 200 to Typeform, sent only after rows are saved. A failure returns an error, which is visible in Typeform's webhook delivery log, and fires the error alert. |

### Lane 2 · Engine
| Node | Type | What it does |
|---|---|---|
| Get Capacity | HTTP GET Airtable (paginated) | Enabled queues. |
| Get Active Entries | HTTP GET Airtable (paginated, 500ms between pages) | Waiting / Primed / Invited / Warm / Tour Requested, plus Signed Up in the last 60 days. |
| Get Recent Pause Alerts | HTTP GET Airtable | *Queue Paused* log rows from the last 24h, so a paused queue alerts once a day, not hourly. |
| Plan Engine Actions | Code | 1) Expires holds past 48h (→ No Reply, or Warm with the two-strike setting). 2) Inside the send window, per queue: works out the open spots; above `pauseIfOpenSpotsOver` it pauses the queue and alerts; otherwise invites in priority order, then primes the next 10. Makes no changes itself; outputs actions to the executor. |

### Lane 3 · Candidate response
| Node | Type | What it does |
|---|---|---|
| Find Entry by Token (view) | HTTP GET Airtable | Looks up the row by the link's token. The token is stripped to letters and digits, so it can't inject into the Airtable formula. |
| Render Confirm Page | Code | Confirmation page with one button (plus an optional note or preferred times). **Changes nothing**, so email link scanners can't answer on someone's behalf. |
| Find Entry by Token (commit) | HTTP GET Airtable | Same lookup, for the POST. |
| Find Entries by Email | HTTP GET Airtable | The person's other queues (for Unlimited clean-up / "stay on others"). |
| Find Queue Settings | HTTP GET Airtable | Signup URL for this queue. |
| Decide Response | Code | Yes / tour / not now / no / leave / late-reply rules (§3). Returns the page (Yes redirects to Glofox) plus the actions. |
| Respond with Page | Respond to Webhook | Sends the HTML page (shared by lanes 3 and 4). |
| Unpack Actions | Code | Turns the page's actions into executor items. |

### Lane 4 · Send Now
| Node | Type | What it does |
|---|---|---|
| Send Now Authorised? | IF | Secret matches **and** the id looks like an Airtable record id **and** the secret isn't still `CHANGE-ME`. |
| Get Entry for Send Now | HTTP GET Airtable | The row. |
| Build Send Now | Code | Fresh 48h invite whatever the status, position or queue count. Ignores a second click within 2 minutes. The page warns if test or sandbox mode is on. |
| Forbidden Page | Code | 403 page. |

### Lane 6 · Send Sign-up Link (staff)
| Node | Type | What it does |
|---|---|---|
| Send Sign-up Link Authorised? | IF | Same check as Send Now. |
| Get Entry for Send Sign-up Link · Find Entries by Email (sign-up link) · Find Queue Settings (sign-up link) | HTTP GET Airtable | The row, the person's other rows, and the queue's Signup URL. |
| Build Send Sign-up Link | Code | Sends Jack's confirmation email with the private sign-up link and marks the row Signed Up (log source: Admin). Unlimited also removes them from their other waitlists. Refuses with a clear page if the queue has no Signup URL; ignores a second click within 2 minutes; on someone already Signed Up it only re-sends the email. |

### Lane 7 · Cal.com tour bookings
| Node | Type | What it does |
|---|---|---|
| Cal.com Webhook Authorised? | IF | `?k=` matches `calWebhookSecret` (and it isn't still `CHANGE-ME`). |
| Read Cal.com Booking | Code | Pulls the event, start time, row ID and email out of the webhook and builds the lookup. |
| Find Entry for Tour Booking | HTTP GET Airtable | The row by ID, or by email among rows waiting for a tour. |
| Build Tour Booking | Code | Booked or moved → writes **Tour At** and logs Tour Booked. Cancelled → clears it (the spot stays held) and logs Tour Cancelled. Anything else is ignored. |

### Executor (shared)
| Node | Type | What it does |
|---|---|---|
| Action Queue | Wait 1s | Separates the lane's lookups from the writes (Airtable rate limit). |
| Generate Tokens | Crypto (random hex, 48 chars) | Unguessable response-link tokens. Code nodes can't reach secure randomness on self-hosted n8n 2.x, so this is a dedicated node. |
| Apply Tokens | Code | Swaps the `__TOKEN__` placeholder in fields and emails for the real token. |
| Chunk Waitlist Updates | Code | Merges updates per row, 10 rows per request. |
| Update Waitlist Rows | HTTP PATCH Airtable | Batch update, ≥500ms apart. |
| Chunk Log Rows / Write Activity Log | Code / HTTP POST Airtable | Batch log writes. |
| Build Emails | Code | SendGrid payloads. Applies `testRecipient` and `sandboxMode`, and turns click tracking off so links aren't rewritten. |
| Send Email (SendGrid) | HTTP POST SendGrid | Sends. |

### Lane 5 · Daily report
| Node | Type | What it does |
|---|---|---|
| Get Log (30 days) · Get Queue Snapshot · Get Capacity (report) · Get Not Right Now (report) | HTTP GET Airtable | Report data. |
| Build Daily Report | Code | Jack's template 4: *Needs attention* (invites expiring in 24h, tours not booked, open spots with no invite, "not ready yet" due a check-in), *Last 24 hours* (sign-ups, invites, accepted, passed, expired, tour requests), *By location*, dashboard link. Underneath: details to check (no Signup URL, paused queues, empty queues, stale tour holds, released holds, test/sandbox mode), the check-in list, activity, 30-day conversion by location, queues now, reasons given. |
| Send Report (SendGrid) | HTTP POST SendGrid | To `teamEmails`. |

### Error workflow
| On Workflow Error → Build Alert Email → Send Alert (SendGrid) | Emails the failed node, the error message and a link to the execution. |
|---|---|

---

## 6. Test plan

**Stage 0 · Automated (no accounts needed)**
```bash
npm test          # 82 business-rule tests
# End-to-end in a real n8n (needs Node 24 + an n8n install):
NODE24=/path/to/node24 N8N_BIN=/path/to/node_modules/n8n/bin/n8n npm run e2e
# Client UAT: "a week at Akari" from Jack's seat, ~15 min (see §13)
NODE24=/path/to/node24 N8N_BIN=/path/to/node_modules/n8n/bin/n8n npm run uat
```

**Stage 1 · Sandbox base, no email delivery.** Use a copy of the Airtable base, with `sandboxMode: true`. Run T1–T17 and check Airtable plus n8n's **Executions** list. SendGrid validates every payload but delivers nothing.

**Stage 2 · Real emails, all to you.** Set `sandboxMode: false` and `testRecipient: 'you@…'`. Repeat T4–T14 and click the real buttons. Check that emails land in the inbox, not spam.

**Stage 3 · Production base, dark launch.** Set `testRecipient: ''` and leave every Capacity row un-ticked. Press **Send Now** on a staff member's row and go through Yes end to end. Then tick one queue, watch one daily report, and enable the rest.

| # | Scenario | How | Expect |
|---|---|---|---|
| T1 | New signup | Submit the Typeform with 2 locations × 2 memberships | 4 Waitlist rows `Waiting`, 4 `Joined` logs |
| T2 | Duplicate | Submit again | No new rows; Typeform shows a successful delivery |
| T3 | Bad submission | Submit without a location | Failed delivery in Typeform; error-alert email |
| T4 | Invite | Capacity: Minimum = Active + 1, Enabled, Signup URL set → **Run Engine Now** | Top-priority person `Invited`, token set, expiry = +48h, invite email |
| T5 | Heads-up | Same run, with ≥ 3 people waiting | Next ones `Primed`; one email per person |
| T6 | Link scanner safety | Open an email button link in a browser | Confirmation page only; row unchanged |
| T7 | Yes | Press the button | Redirect to the Glofox URL; `Signed Up`; confirmation email |
| T8 | Unlimited clean-up | T7 on Unlimited for someone on other queues | Other rows `Removed` |
| T9 | Lower tier | T7 on Daytime for someone on other queues | Others untouched; email has the "remove me" link, and it works |
| T10 | Tour | "Tour first" + preferred times | `Tour Requested`, `Tour Notes`, team alert; engine doesn't refill that spot |
| T11 | Not now / No | Each with a reason | Right bucket, `Reason` saved, reason appears in the report |
| T12 | Timeout | Set `Invite Expires At` in the past → Run Engine Now | `Warm`, `Timeout Count 1`; next person invited if a spot is still open |
| T13 | Late reply | Click Yes on the expired invite | Page "first in line"; stays `Warm`; `Late Reply` log |
| T14 | Send Now | Airtable button on anyone (also try a wrong `k`) | Invite sent even when the queue is full; wrong key → 403 |
| T15 | Prioritise New Only | Tick it with an Existing member at the front | Existing member skipped |
| T16 | Manual reorder | Set `Manual Rank = 1` on someone new | Invited first |
| T17 | Daily report | Execute from **Daily Report 7:30am** | Email with counts, conversion by location, queue table |

*Emails link to production webhook URLs, so the workflow must be published to test T6–T14. Manual editor runs don't trigger the error workflow; test T3 against the published workflow.*

## 7. Go-live checklist
- [ ] SendGrid domain authenticated; a test invite lands in Gmail and Outlook inboxes
- [ ] `sandboxMode: false`, `testRecipient: ''`, `sendNowSecret` changed and matching both Airtable buttons
- [ ] Cal.com links in `tourBookingUrlByLocation`; Cal.com webhook pointing at `…/tour-booking?k=<calWebhookSecret>`
- [ ] Error workflow published and linked; a test failure produced an email
- [ ] Every enabled queue has Minimum, Active, **Signup URL**, and Minimum − Active ≤ `pauseIfOpenSpotsOver`
- [ ] Waitlist has the **Interest Confirmed At** field (date with time)
- [ ] Legacy Excel waitlist imported with original `Joined At` dates
- [ ] Staff briefed on the runbook (§9)

## 8. Airtable schema (manual build)
**Waitlist** — Name (text, primary) · Email (email) · Phone (phone) · Zip Code (text) · Referral Source (text) · Location (single select) · Membership (single select) · Member Type (New / Existing) · Entry Source (Typeform / Admin) · Joined At (date-time) · Manual Rank (integer) · Status (single select — see §3) · Invite Token (text) · Invited At · Invite Expires At (date-time) · Invite Source (Auto / Send Now) · Timeout Count (integer) · Primed At · Response At (date-time) · Reason · Tour Notes (long text) · Tour At · Interest Confirmed At (date-time) · Notes (long text) · Priority Score (formula, see `airtable/setup-airtable.mjs`) · Send Now (button) · Send Sign-up Link (button).

**Capacity** — Queue (text, primary, e.g. "Williamsburg · Unlimited") · Location · Membership (single select; new options are added automatically) · Minimum Members · Active Members (integer) · Active Updated At (last modified time → Active Members) · Active Counted At (date-time, written by the Glofox sync) · Glofox Memberships (long text, one Glofox name per line) · Prioritise New Only · Enabled (checkbox) · Signup URL (URL) · Price (currency) · Tour Booking URL (URL).

**Activity Log** — Summary (text, primary) · Timestamp (date-time) · Event (single select) · Email · Name · Location · Membership · Source (text) · Reason · Detail (long text) · Entry ID (text).

Date-time fields: time zone America/New_York.

## 9. Runbook for the Akari team
- **Active Members** is set every morning at 5:30 by the Glofox sync; don't type over it (the next sync replaces it). To change how a queue is counted, edit its **Glofox Memberships** names.
- **New location or membership**: add it in Typeform following the three naming rules (§4.6). Its Capacity row appears, switched off, after the first person picks it; fill in Minimum, Active, Signup URL (and Price / Tour Booking URL), then tick Enabled.
- **Tour Requested**: the candidate books through Cal.com and the time appears in **Tour At**. After the tour, press **Send Sign-up Link** if they want to join. If nothing is sent, the hold is released 48h after the tour and they move to Not Right Now (the daily summary lists them).
- **Who's next?** Open the **Line** view: each queue is sorted by Priority Score, highest first.
- **Not Right Now**: follow up by hand; press Send Now when they're ready. After 60 days they're listed in the daily summary under *due a check-in*.
- **No Reply** (missed their 48h window): out of the line. To put someone back, set Status to **Warm** (invited first on the next hourly run) or **Waiting** (back to their original place). If they press Sign up on the old email, they return as Warm by themselves.
- **"Check Minimum Members: … is paused" email**: the queue's numbers give more open spots than `pauseIfOpenSpotsOver` (80 in the live Config). Fix `Minimum Members` / `Active Members` on that Capacity row and the next hourly run carries on. If the number is right (a new location), raise `pauseIfOpenSpotsOver` in Config.
- **Who is ready?** In the Line view, `Interest Confirmed At` shows who pressed "I'm still interested" in their heads-up.
- **Reorder**: type a number in `Manual Rank` (1 = next). Clear it to go back to the rules.
- **Pause everything**: set `engineEnabled: false` in Config. Links and Send Now keep working.
- **"Waitlist form: sign-ups restored" email** (Typeform safety net): the form had stopped sending, and it was fixed automatically. Act only on a line that asks you to (a repeat sign-up to check in Typeform). **"No sign-ups in the last few days"**: check the form is live and linked from the website.
- **"Temporary Airtable rate limit" email**: no action. Several things hit Airtable in the same second; it locks the base for 30s. Candidates were shown "try again in a minute" (their page retries by itself), saves wait the lockout out, and the hourly engine runs again next hour. Act only if it repeats every hour.
- **Any other error email**: open the execution link, fix the cause, and retry it. If an engine run failed part-way, look for rows with `Status = Invited` from that run that have no matching `Invited` row in Activity Log, and press Send Now on them.

## 10. Limits and risks

| Risk | Mitigation in v1 | If it grows |
|---|---|---|
| Airtable allows **5 requests/second per base** and then **locks the base for 30s** — longer than n8n's retry settings can wait (max 5 tries × 5s). A burst of replies, or replies landing as the hourly run starts, trips it (reproduced in UAT R7/X1). | Writes paced ≤2/s, 10 rows per request. Refused write batches wait 35s and are resent (only those, up to 4 attempts), so nothing shown to a candidate as done goes unsaved. Refused candidate lookups show "try again in a minute", which retries itself after a random 35–55s. The engine fails loudly and reruns next hour; its alert says no action is needed. | Self-hosted: `N8N_CONCURRENCY_PRODUCTION_LIMIT=1` serialises executions and removes the collisions entirely. Longer term: state in Postgres / n8n Data Tables, Airtable as the admin view. |
| **n8n execution quota**: the hourly engine alone is ~720 runs/month, plus 1 per signup and 2 per response. | — | Check the plan. Every 2 hours halves it at the cost of slower chain advance. |
| **Deliverability**: an invite in spam burns a 48h hold. | The heads-up email warns people an invite is coming. | Domain authentication is a go-live gate (§7). |
| "Signed Up" ≠ paid. | Staff recount resets the maths. | Glofox payment or member webhook, once confirmed. |
| Send Now secret lives in the Airtable button URL. | Internal base only; Send Now is refused while the secret is still the default. | Rotate the secret when staff change. |
| Typeform label changes. | Parser matches by keywords; bad submissions alert instead of vanishing. | — |

## 11. Changing the logic
Edit `src/`, run `npm test && npm run build`, and re-import the JSON (or paste the changed Code node). Keeping `src/` as the source of truth means every change stays tested.

## 12. Live simulation

`simulation/run-simulation.mjs` plays out a realistic multi-round wait-and-assignment cycle — intake, gap-fill, timeout, tour request, Send Now, recount, more invites — against a real Airtable base, calling the exact node code from `src/` (via the same `runNode` helper the test suite uses) rather than a reimplementation. Each step reads back what actually happened and stops immediately on any disagreement.

```bash
npm run simulate                 # MODE=mock (default) — in-memory, no credentials, safe to run anytime
MODE=live AIRTABLE_TOKEN=pat... AIRTABLE_BASE_ID=app... npm run simulate
```

Writes a dated log to `simulation/log-<timestamp>.md`. In `live` mode it creates real Waitlist rows (tagged `Entry Source = Simulation`, safe to filter or delete whenever) and temporarily reconfigures the Williamsburg · Unlimited Capacity row — reset `Minimum Members` / `Active Members` / `Enabled` there before relying on that queue for anything real. No SendGrid credential is used or required: every email that would have sent is logged (subject + recipient) instead.

## 13. Client UAT (`npm run uat`)

`test/uat/run-uat.mjs` runs "a week at Akari" from the client's seat through the shipped workflow in a real n8n, against mock Airtable and SendGrid. The mock is strict: 5 requests/second, 30s lockout, 10-row batches, real formulas. The run covers 10 Typeform variants, the hourly engine, every candidate response (including scanners, double-clicks, bursts, late and changed-mind replies), staff actions (Send Now, recounts, manual rank, putting a No Reply person back), heads-up replies (still interested / remove me), a paused queue, time travel across 62 days, three daily reports, a copy review of every email against Jack's approved templates, and whole-run data-integrity checks.

Each check reads as what Jack expects. Results: ✅ pass · ❌ fail (defect) · ⚠️ risk (works, residual risk) · ❓ open (needs a product decision). The report, including the full inbox and final Airtable state, is written to `test/uat/reports/uat-<label>.md`.

