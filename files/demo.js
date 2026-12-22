/* ============================================================
   Demo data source.

   Stands in for the Supabase client when the page is built in demo
   mode, so anyone can try the app without signing in. Restaurants,
   orders and reports below are invented. Everything a visitor changes
   lives in this page's memory and is gone after a reload; nothing is
   sent anywhere.
   ============================================================ */

const VOID = ['cancelled', 'canceled', 'rejected', 'refunded', 'failed', 'void'];
const DAYS_OF_HISTORY = 75;

const platforms = [
  { code: 'uber',   name: 'Uber Eats', color: '#2B2B2B', sort_order: 1 },
  { code: 'bolt',   name: 'Bolt Food', color: '#34C266', sort_order: 2 },
  { code: 'glovo',  name: 'Glovo',     color: '#F5A623', sort_order: 3 },
  { code: 'wolt',   name: 'Wolt',      color: '#1BA0C4', sort_order: 4 },
  { code: 'pyszne', name: 'Pyszne',    color: '#D8362C', sort_order: 5 },
  { code: 'upmenu', name: 'UpMenu',    color: '#FF6B00', sort_order: 6 },
];

const restaurants = [
  { id: 'demo_bistro', name: 'Demo Bistro', sort_order: 1 },
  { id: 'demo_pizza',  name: 'Demo Pizza',  sort_order: 2 },
  { id: 'demo_sushi',  name: 'Demo Sushi',  sort_order: 3 },
];

// restaurant -> platform -> [commission %, typical orders a day, typical order value]
const menu = {
  demo_bistro: { uber: [30, 5, 58], bolt: [25, 4, 49], glovo: [30, 3, 55], wolt: [30, 3, 62], pyszne: [30, 4, 53], upmenu: [0, 2, 66] },
  demo_pizza:  { uber: [30, 5, 47], bolt: [25, 5, 44], glovo: [30, 3, 46] },
  demo_sushi:  { uber: [30, 4, 88], bolt: [25, 3, 79] },
};

const restaurant_platforms = Object.entries(menu).flatMap(([restaurant_id, byPlatform]) =>
  Object.entries(byPlatform).map(([platform_code, [commission_pct]]) =>
    ({ restaurant_id, platform_code, enabled: true, commission_pct })));

function localDate(d) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Same numbers on every visit, so the demo always tells the same story.
function seededRandom(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleOrders() {
  const random = seededRandom(20260802);
  const now = new Date();
  const orders = [];
  for (let back = DAYS_OF_HISTORY; back >= 0; back--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const weekend = [0, 5, 6].includes(day.getDay()) ? 1.45 : 1;
    for (const [restaurant_id, byPlatform] of Object.entries(menu)) {
      for (const [platform, [, perDay, value]] of Object.entries(byPlatform)) {
        const count = Math.round(perDay * weekend * (0.5 + random()));
        for (let i = 0; i < count; i++) {
          const placed = new Date(day);
          placed.setHours(11 + Math.floor(random() * 11), Math.floor(random() * 60));
          const gross_amount = Math.round(value * (0.55 + random() * 0.95) * 100) / 100;
          const status = random() < 0.03 ? 'cancelled' : 'delivered';
          // Today starts with a handful of orders whatever the hour is.
          if (back === 0) {
            if (i > 1) continue;
            const midnight = day.getTime();
            placed.setTime(midnight + random() * (now.getTime() - midnight));
          }
          orders.push({
            id: crypto.randomUUID(), restaurant_id, platform, status, gross_amount, tip: 0, note: null,
            source: 'restimo', placed_at: placed.toISOString(), business_date: localDate(day),
          });
        }
      }
    }
  }
  return orders;
}

const db = {
  platforms,
  restaurants,
  restaurant_platforms,
  orders: sampleOrders(),
  daily_reports: [],
  staff_shifts: [],
  webhook_events: [],
  restimo_venues: [
    { restimo_venue_id: 'demo-venue-1', restaurant_id: 'demo_bistro' },
    { restimo_venue_id: 'demo-venue-2', restaurant_id: 'demo_pizza' },
    { restimo_venue_id: 'demo-venue-3', restaurant_id: 'demo_sushi' },
  ],
  channel_map: platforms.map(p => ({ restimo_channel: p.code.toUpperCase(), platform_code: p.code })),
};

/* The two totals the real database computes as views (see schema.sql). */
function platformTotals() {
  const totals = new Map();
  for (const o of db.orders) {
    if (VOID.includes(o.status)) continue;
    const key = `${o.restaurant_id}|${o.business_date}|${o.platform}`;
    if (!totals.has(key)) {
      totals.set(key, { restaurant_id: o.restaurant_id, business_date: o.business_date, platform: o.platform, order_count: 0, gross: 0, net_estimate: 0 });
    }
    const t = totals.get(key);
    const pct = menu[o.restaurant_id]?.[o.platform]?.[0] ?? 0;
    t.order_count += 1;
    t.gross += o.gross_amount;
    t.net_estimate += o.gross_amount * (1 - pct / 100);
  }
  return [...totals.values()];
}

function restaurantTotals() {
  const totals = new Map();
  for (const p of platformTotals()) {
    const key = `${p.restaurant_id}|${p.business_date}`;
    if (!totals.has(key)) {
      totals.set(key, { restaurant_id: p.restaurant_id, business_date: p.business_date, order_count: 0, gross: 0, net_estimate: 0 });
    }
    const t = totals.get(key);
    t.order_count += p.order_count;
    t.gross += p.gross;
    t.net_estimate += p.net_estimate;
  }
  return [...totals.values()];
}

const views = { daily_platform_totals: platformTotals, daily_restaurant_totals: restaurantTotals };

/* Just enough of the supabase-js query builder for the calls index.html makes. */
class Query {
  constructor(table) { this.table = table; this.filters = []; this.action = 'select'; }

  select() { return this; }
  insert(row) { this.action = 'insert'; this.row = row; return this; }
  update(row) { this.action = 'update'; this.row = row; return this; }
  delete() { this.action = 'delete'; return this; }
  upsert(row, { onConflict } = {}) { this.action = 'upsert'; this.row = row; this.conflict = onConflict; return this; }

  eq(col, v)  { this.filters.push(r => r[col] === v); return this; }
  gte(col, v) { this.filters.push(r => r[col] >= v); return this; }
  lte(col, v) { this.filters.push(r => r[col] <= v); return this; }
  is(col, v)  { this.filters.push(r => (r[col] ?? null) === v); return this; }
  order(col, { ascending = true } = {}) { this.sort = { col, ascending }; return this; }
  limit(n) { this.max = n; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }

  run() {
    const matches = r => this.filters.every(f => f(r));
    if (this.action === 'insert') return [this.add(this.row)];
    if (this.action === 'upsert') {
      const found = db[this.table].find(r => r[this.conflict] === this.row[this.conflict]);
      return [found ? Object.assign(found, this.row) : this.add(this.row)];
    }
    if (this.action === 'update') {
      return db[this.table].filter(matches).map(r => Object.assign(r, this.row));
    }
    if (this.action === 'delete') {
      const gone = db[this.table].filter(matches);
      db[this.table] = db[this.table].filter(r => !matches(r));
      return gone;
    }
    let rows = (views[this.table] ? views[this.table]() : db[this.table]).filter(matches);
    if (this.sort) {
      const { col, ascending } = this.sort;
      rows.sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (ascending ? 1 : -1));
    }
    return this.max ? rows.slice(0, this.max) : rows;
  }

  add(row) {
    const now = new Date().toISOString();
    const full = { id: crypto.randomUUID(), created_at: now, clock_in: now, clock_out: null, ...row };
    db[this.table].push(full);
    return full;
  }

  then(resolve, reject) {
    return Promise.resolve()
      .then(() => {
        const rows = this.run().map(r => ({ ...r }));
        return { data: this.one ? (rows[0] ?? null) : rows, error: null };
      })
      .then(resolve, reject);
  }
}

export function createDemoClient() {
  const session = { user: { id: 'demo-visitor', email: 'visitor@example.com', user_metadata: { name: 'Visitor' } } };
  const channel = {
    on() { return channel; },
    subscribe(callback) { callback('SUBSCRIBED'); return channel; },
  };
  return {
    from: table => new Query(table),
    channel: () => channel,
    auth: { getSession: async () => ({ data: { session }, error: null }) },
  };
}

/* What the restimo-webhook function does with a test order, without the network. */
export function receiveDemoWebhook({ event, order }) {
  const venue = db.restimo_venues.find(v => v.restimo_venue_id === order.venue_id);
  const channel = db.channel_map.find(c => c.restimo_channel === order.channel);
  const problem = !venue ? `Unknown venue "${order.venue_id}"` : !channel ? `Unknown channel "${order.channel}"` : null;
  if (!problem) {
    db.orders.push({
      id: crypto.randomUUID(), restaurant_id: venue.restaurant_id, platform: channel.platform_code, source: 'restimo',
      status: order.status, gross_amount: order.total, tip: order.tip, note: null,
      placed_at: order.created_at, business_date: localDate(new Date()),
    });
  }
  db.webhook_events.push({
    id: crypto.randomUUID(), received_at: new Date().toISOString(), signature_ok: true, event_type: event,
    external_id: order.id, processed: !problem, error: problem, payload: { event, order },
  });
  return problem
    ? { ok: false, message: `The order was stored but not counted: ${problem}. Add the mapping below and try again.` }
    : { ok: true, message: '✓ Order received. It is in the log below and in today’s totals.' };
}
