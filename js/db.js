// The Supabase version of the db that js/backend.js works on (see the top of that file).
// Reads and writes go straight from the browser to the database; the database's rules make
// sure only your signed-in account can see or change your rows.

let supabaseClient = null;

function supabaseReady() {
    return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && window.supabase);
}

function getSupabase() {
    if (!supabaseClient) {
        supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            auth: { persistSession: true, autoRefreshToken: true }
        });
    }
    return supabaseClient;
}

function makeSupabaseDb(sb) {
    const PAGE = 1000; // the most rows Supabase returns per request
    const must = ({ data, error }) => {
        if (error) throw new Error(error.message);
        return data;
    };
    const filtered = (query, filter) => {
        Object.keys(filter).forEach(k => {
            const want = filter[k];
            query = want && typeof want === 'object' && 'prefix' in want
                ? query.like(k, want.prefix.replace(/[%_\\]/g, '\\$&') + '%')
                : query.eq(k, want);
        });
        return query;
    };
    return {
        async select(table) {
            const rows = [];
            for (let from = 0; ; from += PAGE) {
                const page = must(await sb.from(table).select('*').order('created_at').order('id').range(from, from + PAGE - 1));
                rows.push(...page);
                if (page.length < PAGE) return rows;
            }
        },
        async insert(table, rows) {
            const saved = [];
            for (let i = 0; i < rows.length; i += 500) {
                saved.push(...must(await sb.from(table).insert(rows.slice(i, i + 500)).select()));
            }
            return saved;
        },
        async update(table, filter, patch) {
            return must(await filtered(sb.from(table).update(patch), filter).select());
        },
        async remove(table, filter) {
            return must(await filtered(sb.from(table).delete(), filter).select());
        }
    };
}
