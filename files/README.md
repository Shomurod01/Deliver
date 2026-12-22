# Delivery Calculator

Orders from every delivery platform, per restaurant, per day, in one place.
Restimo pushes orders in automatically; staff can still type in phone and
walk-in orders by hand.

## What's in the box

| File | What it is |
|---|---|
| `schema.sql` | The whole database. Run once. |
| `index.html` | The app. Sign in, add orders, browse the calendar. |
| `demo.js`, `build-demo.mjs` | The public demo: the same app on invented data, with no sign-in. |
| `migrate.html` | Moves your old single-file records into the database. Run once. |
| `supabase/functions/restimo-webhook/index.ts` | Receives orders from Restimo. |

## Public demo

`node build-demo.mjs` writes `dist/`, a copy of the app that opens without
signing in, runs on invented restaurants and orders, and has no connection to
the real database. Vercel builds this (root directory `files`).

## Setup

**1. Create a Supabase project** at supabase.com. The free tier is enough for
three restaurants. Note the region — pick Frankfurt, it's closest to Warsaw.

**2. Run the schema.** Open SQL Editor → New query → paste all of `schema.sql`
→ Run. This creates the tables, the daily total views, the security rules, and
seeds your three restaurants and six platforms.

**3. Create accounts for your staff.** Authentication → Users → Add user.
Tick "auto confirm". There is no sign-up screen on purpose — only you can
create accounts. Staff sign in with that email and password. To show a proper name
on shifts, set `name` in the user's metadata.

**4. Paste your keys.** Project Settings → API gives you a project URL and an
anon key. Put both near the top of `index.html` **and** `migrate.html`, replacing
`PASTE_YOUR_PROJECT_URL_HERE` and `PASTE_YOUR_ANON_KEY_HERE`.

The anon key is meant to be public. Row level security is what protects the
data, and it requires a signed-in user. Never put the *service role* key in
either of these files.

**5. Put the files somewhere.** They need to be served over http, not opened
from the desktop. Easiest: drag the folder onto netlify.com/drop. For a quick
local test: `python3 -m http.server 8000` and open `http://localhost:8000`.

**6. Import your old data.** Open `migrate.html`, follow the three steps, then
check two or three days in the app against the old file before deleting it.

## Connecting Restimo

Deploy the webhook:

```
supabase functions deploy restimo-webhook --no-verify-jwt
supabase secrets set RESTIMO_WEBHOOK_SECRET=whatever-restimo-gives-you
```

Your endpoint is `https://<project-ref>.supabase.co/functions/v1/restimo-webhook`.
Send that to Restimo along with the questions about their API.

`--no-verify-jwt` is required: Restimo isn't a signed-in user. The HMAC
signature check inside the function is what keeps strangers out, so set
`RESTIMO_WEBHOOK_SECRET` as soon as they give you one. Until it's set, the
function accepts anything — fine for testing, not for live orders.

### When the first real order lands

1. Look at it: `select payload from webhook_events order by received_at desc limit 5;`
2. Fix `readOrder()` in the function so it reads the real field names.
3. Add the venue: `insert into restimo_venues values ('<their id>', 'grill_and_roll');`
4. Check the channel names in `channel_map` match what they actually send. Any
   mismatch is written into `webhook_events.error` in plain words, telling you
   exactly which value is missing.

Nothing is lost while you're getting this right — every payload is stored, so
you can replay them once the mapping is correct.

## Things you'll want to change

**Commission rates.** The seed data guesses 25–30%. Put in the real numbers
from each contract, or the "You keep" figures will be wrong:

```sql
update restaurant_platforms set commission_pct = 27.5
 where restaurant_id = 'lawa' and platform_code = 'uber';
```

**When the day ends.** Default is 4am, so an order at 01:30 counts toward the
night before. Change per restaurant:

```sql
update restaurants set business_day_cutoff = 5 where id = 'lawa';
```

**A new platform for a restaurant:**

```sql
insert into restaurant_platforms (restaurant_id, platform_code, commission_pct)
values ('lawa', 'wolt', 30.00);
```

**A new restaurant:** add a row to `restaurants`, then its rows in
`restaurant_platforms`, then map its Restimo venue id in `restimo_venues`.
The app picks it up on reload — no code change.

## What's deliberately not built yet

**The nightly reconciliation job.** It should pull yesterday's orders from
Restimo's API and compare the count against what arrived by webhook, so you
find out when webhooks silently stop instead of the owner finding out. It
can't be written until Restimo tells you the orders endpoint. That's the
first thing to build after they reply.

**Per-user restaurant access.** Right now anyone who signs in sees all three
restaurants. To restrict it, add a `user_restaurants (user_id, restaurant_id)`
table and change the `read_orders` policy to check it. The views already run
as the calling user, so they'll follow the new rule automatically.
