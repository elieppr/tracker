// @ts-nocheck
// "quick": logging from the iPhone shortcuts and the home-screen widget, without opening the app.
//
// GENERATED FILE: made by `npm run build:function` from dev/quick-function.template.ts and
// js/backend.js (the same rules the app uses). Edit those, not this.
//
// Deploy: Supabase → Edge Functions → Deploy a new function → Via Editor, name it "quick",
// paste this whole file, and turn OFF "Verify JWT" (the shortcuts sign in with their own key).
//
// Requests are POSTs with the project's publishable key in an `apikey` header (Supabase's
// gateway asks for it) and a JSON body:
//   { "key": "tk_…", "action": "today" }                       → today's summary, for the widget
//   { "key": "tk_…", "action": "ask", "command": "Water +1" }   → a step of a conversation
//   { "key": "tk_…", "action": "ask", "state": "…", "answer": "…" }
// Keys are made in the app under Manage → Shortcuts and widget. Only their hashes are stored.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

/*BACKEND*/

const { makeBackend, localStamp } = globalThis.TrackerBackend;

// Newer projects provide "secret" keys (SUPABASE_SECRET_KEYS, JSON); older ones provide
// SUPABASE_SERVICE_ROLE_KEY. Use whichever exists.
function serverKey() {
  const raw = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (raw) {
    try {
      const keys = JSON.parse(raw);
      const k = keys.default ?? Object.values(keys)[0];
      if (k) return k;
    } catch { /* fall through */ }
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('No server key available to the function');
}

const admin = createClient(Deno.env.get('SUPABASE_URL'), serverKey(), { auth: { persistSession: false } });

// The server key can see everyone's rows, so every query is limited to the key owner's.
function ownerDb(userId) {
  const PAGE = 1000;
  const must = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data;
  };
  const filtered = (query, filter) => {
    query = query.eq('user_id', userId);
    for (const k of Object.keys(filter)) {
      const want = filter[k];
      query = want && typeof want === 'object' && 'prefix' in want
        ? query.like(k, want.prefix.replace(/[%_\\]/g, '\\$&') + '%')
        : query.eq(k, want);
    }
    return query;
  };
  return {
    async select(table) {
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const page = must(await admin.from(table).select('*').eq('user_id', userId).order('created_at').order('id').range(from, from + PAGE - 1));
        rows.push(...page);
        if (page.length < PAGE) return rows;
      }
    },
    async insert(table, rows) {
      return rows.length ? must(await admin.from(table).insert(rows.map(r => ({ ...r, user_id: userId }))).select()) : [];
    },
    async update(table, filter, patch) {
      return must(await filtered(admin.from(table).update(patch), filter).select());
    },
    async remove(table, filter) {
      return must(await filtered(admin.from(table).delete(), filter).select());
    },
  };
}

async function sha256Hex(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  let body = {};
  try {
    body = await req.json();
  } catch { /* handled below */ }
  const fail = message => json(body.action === 'ask'
    ? { ok: false, type: 'done', prompt: '', options: [], state: '', message }
    : { ok: false, error: message });

  try {
    if (req.method !== 'POST') return fail('Use POST');
    const key = String(body.key || '').trim();
    if (!key) return fail('This shortcut has no key. Make one in the app under Manage → Shortcuts and widget.');
    const { data: found, error } = await admin.from('quick_keys').select('id, user_id, time_zone').eq('key_hash', await sha256Hex(key)).maybeSingle();
    if (error) throw new Error(error.message);
    if (!found) return fail('That key was removed or mistyped. Make a new one in the app under Manage → Shortcuts and widget.');
    admin.from('quick_keys').update({ last_used_at: new Date().toISOString() }).eq('id', found.id).then(() => {});

    const backend = makeBackend(ownerDb(found.user_id), { now: () => localStamp(new Date(), found.time_zone) });
    if (body.action === 'today') return json({ ok: true, ...(await backend.today()) });
    if (body.action === 'ask') {
      const reply = await backend.ask({ command: body.command, state: body.state, answer: body.answer });
      return json({ ok: true, ...reply });
    }
    return fail('Unknown action: ' + body.action);
  } catch (err) {
    return fail(err.message || String(err));
  }
});
