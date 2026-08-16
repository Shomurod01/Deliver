// ============================================================
// Restimo webhook receiver
//
// Deploy:  supabase functions deploy restimo-webhook --no-verify-jwt
// Secret:  supabase secrets set RESTIMO_WEBHOOK_SECRET=...
// URL:     https://<project-ref>.supabase.co/functions/v1/restimo-webhook
//
// Everything here is finished except readOrder() below, which needs the
// real field names from Restimo's docs. Until then it guesses at common
// shapes, and every payload is stored in webhook_events either way — so
// the first real order tells you exactly what to change.
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const SECRET         = Deno.env.get('RESTIMO_WEBHOOK_SECRET') ?? '';
const SIGNATURE_HEAD = Deno.env.get('RESTIMO_SIGNATURE_HEADER') ?? 'x-restimo-signature';

// ------------------------------------------------------------
// EDIT THIS when you have the docs.
// Return one normalised order, or null if this event isn't an order.
// ------------------------------------------------------------
type ParsedOrder = {
  venueId: string;
  channel: string;
  externalId: string;
  status: string;
  gross: number;
  deliveryFee: number;
  serviceFee: number;
  tip: number;
  discount: number;
  currency: string;
  placedAt: string;
};

function readOrder(body: Record<string, any>): ParsedOrder | null {
  const o = body.order ?? body.data ?? body;
  const externalId = o.id ?? o.order_id ?? o.orderId ?? o.reference ?? o.code;
  if (!externalId) return null;

  const money = (v: unknown) => {
    const n = Number(v ?? 0);
    if (!isFinite(n)) return 0;
    // If Restimo sends integer minor units (grosze), divide by 100 here.
    return Math.round(n * 100) / 100;
  };

  return {
    venueId:     String(o.venue_id ?? o.venueId ?? o.restaurant_id ?? o.location_id ?? ''),
    channel:     String(o.channel ?? o.source ?? o.platform ?? o.provider ?? ''),
    externalId:  String(externalId),
    status:      String(o.status ?? o.state ?? 'delivered').toLowerCase(),
    gross:       money(o.total ?? o.total_price ?? o.gross ?? o.amount),
    deliveryFee: money(o.delivery_fee ?? o.deliveryFee),
    serviceFee:  money(o.service_fee ?? o.serviceFee),
    tip:         money(o.tip ?? o.tip_amount),
    discount:    money(o.discount ?? o.discount_amount),
    currency:    String(o.currency ?? 'PLN').toUpperCase().slice(0, 3),
    placedAt:    String(o.created_at ?? o.placed_at ?? o.ordered_at ?? new Date().toISOString()),
  };
}
// ------------------------------------------------------------

async function signatureValid(raw: string, header: string | null): Promise<boolean> {
  if (!SECRET) return true;              // no secret configured yet
  if (!header) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  const expected = [...new Uint8Array(sig)]
    .map(b => b.toString(16).padStart(2, '0')).join('');

  const given = header.replace(/^sha256=/, '').trim().toLowerCase();
  if (given.length !== expected.length) return false;

  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-restimo-signature',
      },
    });
  }

  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const raw = await req.text();
  const okSig = await signatureValid(raw, req.headers.get(SIGNATURE_HEAD));

  let body: Record<string, any>;
  try {
    body = JSON.parse(raw);
  } catch {
    await db.from('webhook_events').insert({
      signature_ok: okSig, processed: false,
      error: 'Body was not valid JSON', payload: { raw },
    });
    return new Response('Bad JSON', { status: 400 });
  }

  // Log first, always. If parsing fails later, the payload is still here.
  const { data: event } = await db.from('webhook_events').insert({
    signature_ok: okSig,
    event_type: body.event ?? body.type ?? null,
    payload: body,
  }).select('id').single();

  if (!okSig) {
    await db.from('webhook_events').update({ error: 'Signature did not match' }).eq('id', event?.id);
    return new Response('Invalid signature', { status: 401 });
  }

  const fail = async (msg: string) => {
    await db.from('webhook_events').update({ error: msg }).eq('id', event?.id);
    // 200 on purpose: retrying won't fix a mapping problem, and the payload
    // is saved, so you can replay it once the mapping is corrected.
    return new Response(msg, { status: 200 });
  };

  const parsed = readOrder(body);
  if (!parsed) return await fail('No order found in this event');

  const [{ data: venue }, { data: channel }] = await Promise.all([
    db.from('restimo_venues').select('restaurant_id').eq('restimo_venue_id', parsed.venueId).maybeSingle(),
    db.from('channel_map').select('platform_code').eq('restimo_channel', parsed.channel).maybeSingle(),
  ]);

  if (!venue)   return await fail(`Unknown venue "${parsed.venueId}" — add it to restimo_venues`);
  if (!channel) return await fail(`Unknown channel "${parsed.channel}" — add it to channel_map`);

  const { error } = await db.from('orders').upsert({
    restaurant_id: venue.restaurant_id,
    platform:      channel.platform_code,
    external_id:   parsed.externalId,
    source:        'restimo',
    status:        parsed.status,
    gross_amount:  parsed.gross,
    delivery_fee:  parsed.deliveryFee,
    service_fee:   parsed.serviceFee,
    tip:           parsed.tip,
    discount:      parsed.discount,
    currency:      parsed.currency,
    placed_at:     parsed.placedAt,
    business_date: parsed.placedAt.slice(0, 10),   // the trigger recomputes this
    raw:           body,
  }, { onConflict: 'restaurant_id,platform,external_id' });

  if (error) return await fail(`Could not save order: ${error.message}`);

  await db.from('webhook_events')
    .update({ processed: true, external_id: parsed.externalId })
    .eq('id', event?.id);

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
});
