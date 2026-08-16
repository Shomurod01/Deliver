import { createClient } from 'jsr:@supabase/supabase-js@2';

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

Deno.serve(async (req) => {
  const { data, error } = await db.from('webhook_events').select('*').order('received_at', { ascending: false }).limit(5);
  return new Response(JSON.stringify({ data, error }), {
    headers: { 'content-type': 'application/json' },
  });
});
