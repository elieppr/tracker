// @ts-nocheck
// "quick": logging from the iPhone shortcuts and the home-screen widget, without opening the app.
//
// GENERATED FILE: made by `npm run build:function` from dev/quick-function.template.ts and
// js/backend.js (the same rules the app uses). Edit those, not this.
//
// Deploy: Supabase \u2192 Edge Functions \u2192 Deploy a new function \u2192 Via Editor, name it "quick",
// paste this whole file, and turn OFF "Verify JWT" (the shortcuts sign in with their own key).
//
// Requests are POSTs with the project's publishable key in an `apikey` header (Supabase's
// gateway asks for it) and a JSON body:
//   { "key": "tk_\u2026", "action": "today" }                       \u2192 today's summary, for the widget
//   { "key": "tk_\u2026", "action": "ask", "command": "Water +1" }   \u2192 a step of a conversation
//   { "key": "tk_\u2026", "action": "ask", "state": "\u2026", "answer": "\u2026" }
// Keys are made in the app under Manage \u2192 Shortcuts and widget. Only their hashes are stored.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

// ---- js/backend.js ----
// The tracker's data rules: what can be saved, how renames carry over to past entries, sample
// data, importing from Google Sheets, and quick logging for the shortcuts and widget.
//
// It works on any `db` with four async methods, so the same rules run everywhere:
//   select(table)                \u2192 every row of the table (for the signed-in account)
//   insert(table, rows)          \u2192 the inserted rows
//   update(table, filter, patch) \u2192 the updated rows
//   remove(table, filter)        \u2192 the removed rows
// A filter is { column: value } (equal), or { column: { prefix: 'x' } }.
//
// The app uses a Supabase db (js/db.js), demo mode and the tests an in-memory one
// (makeMemoryDb below), and the shortcuts' edge function a Supabase one too.
(function (root) {
'use strict';

const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FALLBACK_COLOR = '#9ca3af';
const SAMPLE_PREFIX = 'sample-';
const COPING_FIELD = 'Coping'; // from old check-ins; ignored

const DEFAULT_CATEGORIES = [
  { name: 'Habit', color: '#8b5cf6' },
  { name: 'Health', color: '#10b981' },
  { name: 'Time', color: '#f59e0b' },
];

const DEFAULT_TRACKERS = [
  { name: 'Water Intake', category: 'Health', timing: 'moment', tally: true, missing: 'unknown', fields: [{ name: '', unit: 'glasses' }] },
  { name: 'Sleep', category: 'Health', timing: 'span', missing: 'unknown', fields: [{ name: '', unit: 'hours' }] },
  { name: 'Mood', category: 'Health', timing: 'moment', missing: 'unknown', colors: 'higher-better', fields: [{ name: '', unit: '1-5' }] },
  { name: 'Reading', category: 'Habit', timing: 'span', missing: 'zero', fields: [{ name: '', unit: 'mins' }] },
];

function newId() {
  return globalThis.crypto && globalThis.crypto.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function sameName(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function validColor(c) {
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
}

// ---- Rows \u2194 app objects ----

function rowToEntry(r) {
  return {
    id: String(r.id),
    date: String(r.date).slice(0, 10),
    tracker: r.tracker,
    category: r.category || '',
    notes: r.notes || '',
    start: r.start_time || '',
    end: r.end_time || '',
    created: r.created_at ? new Date(r.created_at).toISOString() : '',
    values: (Array.isArray(r.values) ? r.values : []).map(v => ({ field: String(v.field || ''), value: Number(v.value) || 0, unit: String(v.unit || '') })),
  };
}

function rowToTracker(r) {
  return {
    name: r.name,
    category: r.category || '',
    timing: ['span', 'days'].includes(r.timing) ? r.timing : 'moment',
    tally: Boolean(r.tally),
    cycle: r.timing === 'days' && Boolean(r.cycle),
    feelings: r.timing !== 'days' && Boolean(r.feelings),
    missing: ['zero', 'unknown'].includes(r.missing) ? r.missing : 'auto',
    colors: ['higher-better', 'lower-better'].includes(r.colors) ? r.colors : 'amount',
    fields: (Array.isArray(r.fields) ? r.fields : []).map(cleanField),
  };
}

function trackerToRow(t) {
  return {
    name: t.name,
    category: t.category,
    timing: t.timing,
    tally: Boolean(t.tally),
    cycle: Boolean(t.cycle),
    feelings: Boolean(t.feelings),
    missing: t.missing || 'auto',
    colors: t.colors || 'amount',
    fields: t.fields,
  };
}

function rowToCategory(r) {
  return { name: r.name, color: validColor(r.color) ? r.color : FALLBACK_COLOR };
}

function rowToMark(r) {
  return {
    id: String(r.id),
    label: r.label,
    start: r.start_time,
    end: r.end_time,
    color: validColor(r.color) ? r.color : '#64748b',
    lanes: Array.isArray(r.lanes) ? r.lanes.map(String) : [],
    notes: r.notes || '',
  };
}

// ---- Checking what's saved ----

// A tracker value: name and unit, plus "positive"/"negative" for feelings in a check-in.
function cleanField(f) {
  const field = { name: String((f && f.name) || '').trim(), unit: String((f && f.unit) || '').trim() };
  if (f && ['positive', 'negative'].includes(f.valence)) field.valence = f.valence;
  return field;
}

function cleanTracker(tracker) {
  const name = String((tracker && tracker.name) || '').trim();
  if (!name) throw new Error('Tracker name is required');
  const fields = ((tracker && tracker.fields) || []).map(cleanField).filter(f => f.name || f.unit);
  const timing = ['span', 'days'].includes(tracker.timing) ? tracker.timing : 'moment';
  // Day episodes (like a period) don't need values; everything else records at least one.
  if (!fields.length && timing !== 'days') throw new Error('Add at least one value to record');
  if (fields.length > 1 && fields.some(f => !f.name)) {
    throw new Error('Give each value a name when a tracker records more than one');
  }
  const names = fields.map(f => f.name.toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) throw new Error('Value names must be different');
  return {
    name,
    category: String(tracker.category || ''),
    timing,
    tally: timing !== 'days' && Boolean(tracker.tally),
    cycle: timing === 'days' && Boolean(tracker.cycle),
    feelings: timing !== 'days' && Boolean(tracker.feelings),
    missing: ['zero', 'unknown'].includes(tracker.missing) ? tracker.missing : 'auto',
    colors: ['higher-better', 'lower-better'].includes(tracker.colors) ? tracker.colors : 'amount',
    fields,
  };
}

function cleanValues(values) {
  const clean = (values || [])
    .filter(v => v && v.value !== '' && v.value != null)
    .map(v => ({ field: String(v.field || ''), value: Number(v.value), unit: String(v.unit || '') }));
  if (clean.some(v => !isFinite(v.value))) throw new Error('Values must be numbers');
  return clean;
}

function cleanTime(t) {
  const time = t ? String(t).slice(0, 16) : '';
  if (time && !TIME_PATTERN.test(time)) throw new Error('Invalid time');
  return time;
}

function cleanMark(mark) {
  const label = String((mark && mark.label) || '').trim().slice(0, 80);
  if (!label) throw new Error('Give the mark a label');
  const start = String(mark.start || '');
  const end = String(mark.end || '');
  if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)) throw new Error('Invalid time');
  if (end <= start) throw new Error('The end has to be after the start');
  return {
    label,
    start,
    end,
    color: validColor(mark.color) ? mark.color : '#64748b',
    lanes: Array.isArray(mark.lanes) ? mark.lanes.map(String).filter(Boolean) : [],
    notes: String(mark.notes || '').trim(),
  };
}

// ---- Actions ----

// `options.now()` gives the current local time as "yyyy-MM-ddTHH:mm" (for quick logging), and
// `options.sample` the sample data builders (js/sample-data.js).
function makeBackend(db, options = {}) {
  const now = options.now || (() => localStamp(new Date()));

  async function trackerRows() {
    return (await db.select('trackers')).filter(r => String(r.name || '').trim());
  }

  async function findTrackerRow(name) {
    return (await trackerRows()).find(r => r.name === name) || null;
  }

  async function insertEntry(entry) {
    if (!entry || !DATE_PATTERN.test(entry.date)) throw new Error('Invalid date');
    const row = await findTrackerRow(entry.tracker);
    if (!row) throw new Error(`Tracker "${entry.tracker}" not found`);
    const tracker = rowToTracker(row);
    const values = cleanValues(entry.values);
    if (!values.length && tracker.timing !== 'days') throw new Error('Enter at least one value');
    const start = cleanTime(entry.start);
    const end = cleanTime(entry.end);
    if (start && end && end <= start) throw new Error('The end time must be after the start time');
    const [saved] = await db.insert('entries', [{
      id: newId(),
      date: entry.date,
      tracker: tracker.name,
      category: tracker.category,
      values,
      notes: String(entry.notes || '').trim(),
      start_time: start,
      end_time: end,
    }]);
    return rowToEntry(saved);
  }

  const actions = {
    // Everything, for the app. A brand new account starts with a few example trackers.
    async list() {
      let [entries, trackers, categories, marks] = await Promise.all(['entries', 'trackers', 'categories', 'marks'].map(t => db.select(t)));
      if (!categories.length && !trackers.length && !entries.length) {
        categories = await db.insert('categories', DEFAULT_CATEGORIES);
        trackers = await db.insert('trackers', DEFAULT_TRACKERS.map(cleanTracker).map(trackerToRow));
      }
      return {
        entries: entries.map(rowToEntry),
        trackers: trackers.map(rowToTracker),
        categories: categories.map(rowToCategory),
        marks: marks.map(rowToMark),
      };
    },

    async addEntry({ entry }) {
      return insertEntry(entry);
    },

    // Changes an entry: its times, notes or day (e.g. to end an ongoing episode), or its values.
    async updateEntry({ id, changes }) {
      changes = changes || {};
      const current = (await db.select('entries')).find(r => String(r.id) === id);
      if (!current) throw new Error('Entry not found');
      const patch = {};
      if ('start' in changes) patch.start_time = cleanTime(changes.start);
      if ('end' in changes) patch.end_time = cleanTime(changes.end);
      if ('notes' in changes) patch.notes = String(changes.notes || '').trim();
      if ('date' in changes) {
        if (!DATE_PATTERN.test(changes.date)) throw new Error('Invalid date');
        patch.date = changes.date;
      }
      if ('values' in changes) {
        const values = cleanValues(changes.values);
        const row = await findTrackerRow(current.tracker);
        const days = row && rowToTracker(row).timing === 'days';
        if (!values.length && !days) throw new Error('Enter at least one value');
        patch.values = values;
      }
      const start = 'start_time' in patch ? patch.start_time : current.start_time;
      const end = 'end_time' in patch ? patch.end_time : current.end_time;
      if (start && end && end <= start) throw new Error('The end has to be after the start');
      const [updated] = await db.update('entries', { id }, patch);
      return rowToEntry(updated);
    },

    async deleteEntry({ id }) {
      if (!(await db.remove('entries', { id })).length) throw new Error('Entry not found');
      return { id };
    },

    // Creates a mark, or updates the one with mark.id.
    async saveMark({ mark }) {
      const clean = cleanMark(mark);
      const row = { label: clean.label, start_time: clean.start, end_time: clean.end, color: clean.color, lanes: clean.lanes, notes: clean.notes };
      if (mark.id) {
        const [updated] = await db.update('marks', { id: mark.id }, row);
        if (!updated) throw new Error('Mark not found');
        return rowToMark(updated);
      }
      const [saved] = await db.insert('marks', [{ ...row, id: newId() }]);
      return rowToMark(saved);
    },

    async deleteMark({ id }) {
      if (!(await db.remove('marks', { id })).length) throw new Error('Mark not found');
      return { id };
    },

    // Creates a tracker, or updates the one named originalName. Renaming or recategorizing a
    // tracker updates its past entries too.
    async saveTracker({ originalName, tracker }) {
      const t = cleanTracker(tracker);
      const categories = await db.select('categories');
      if (!categories.some(c => c.name === t.category)) throw new Error(`Category "${t.category}" not found`);
      const rows = await trackerRows();
      if (rows.some(r => sameName(r.name, t.name) && r.name !== originalName)) {
        throw new Error(`A tracker named "${t.name}" already exists`);
      }
      if (originalName) {
        const [updated] = await db.update('trackers', { name: originalName }, trackerToRow(t));
        if (!updated) throw new Error(`Tracker "${originalName}" not found`);
        const old = rows.find(r => r.name === originalName);
        if (old.name !== t.name || old.category !== t.category) {
          await db.update('entries', { tracker: originalName }, { tracker: t.name, category: t.category });
        }
        return rowToTracker(updated);
      }
      const [saved] = await db.insert('trackers', [trackerToRow(t)]);
      return rowToTracker(saved);
    },

    // Removes the tracker from the list only; its past entries are kept.
    async deleteTracker({ name }) {
      if (!(await db.remove('trackers', { name })).length) throw new Error(`Tracker "${name}" not found`);
      return { name };
    },

    async saveCategory({ originalName, category }) {
      const name = String((category && category.name) || '').trim();
      if (!name) throw new Error('Category name is required');
      const color = validColor(category.color) ? category.color : FALLBACK_COLOR;
      const rows = await db.select('categories');
      if (rows.some(r => sameName(r.name, name) && r.name !== originalName)) {
        throw new Error(`A category named "${name}" already exists`);
      }
      if (originalName) {
        const [updated] = await db.update('categories', { name: originalName }, { name, color });
        if (!updated) throw new Error(`Category "${originalName}" not found`);
        if (name !== originalName) {
          await db.update('trackers', { category: originalName }, { category: name });
          await db.update('entries', { category: originalName }, { category: name });
        }
      } else {
        await db.insert('categories', [{ name, color }]);
      }
      return { name, color };
    },

    async deleteCategory({ name }) {
      const inUse = (await trackerRows()).filter(r => r.category === name).length;
      if (inUse) throw new Error(`Move or delete the ${inUse} tracker(s) in "${name}" first`);
      if ((await db.select('categories')).length <= 1) throw new Error('You need at least one category');
      if (!(await db.remove('categories', { name })).length) throw new Error(`Category "${name}" not found`);
      return { name };
    },

    // About 4 months of realistic entries for trying things out. Their IDs start with
    // "sample-", and trackers/categories they add are flagged, so they can be removed again.
    async addSampleData() {
      const sample = options.sample || root.TrackerSample;
      if (!sample) throw new Error('Sample data is not available here');
      if ((await db.select('entries')).some(r => String(r.id).startsWith(SAMPLE_PREFIX))) {
        throw new Error('Sample data is already there. Remove it first.');
      }
      const categories = await db.select('categories');
      const newCategories = sample.SAMPLE_CATEGORIES.filter(c => !categories.some(r => sameName(r.name, c.name)));
      if (newCategories.length) await db.insert('categories', newCategories.map(c => ({ ...c, sample: true })));
      const existing = await trackerRows();
      const newTrackers = sample.SAMPLE_TRACKERS.filter(t => !existing.some(r => sameName(r.name, t.name)));
      if (newTrackers.length) await db.insert('trackers', newTrackers.map(t => ({ ...trackerToRow(cleanTracker(t)), sample: true })));

      // Fit sample values to the fields of trackers that already existed.
      const trackers = (await trackerRows()).map(rowToTracker);
      const rows = [];
      sample.buildSampleEntries(new Date()).forEach(entry => {
        const tracker = trackers.find(t => sameName(t.name, entry.tracker));
        if (!tracker) return;
        const values = sample.fitSampleValues(tracker.fields, entry.values);
        if (!values.length && entry.values.length) return; // none of its values fit this tracker
        rows.push({
          id: SAMPLE_PREFIX + newId(),
          date: entry.date,
          tracker: tracker.name,
          category: tracker.category,
          values,
          notes: entry.notes || '',
          start_time: entry.start || '',
          end_time: entry.end || '',
          created_at: entry.created,
        });
      });
      await db.insert('entries', rows);
      await db.insert('marks', sample.buildSampleMarks(new Date()).map(m => ({
        id: SAMPLE_PREFIX + newId(), label: m.label, start_time: m.start, end_time: m.end, color: m.color, lanes: m.lanes, notes: m.notes,
      })));
      return { rows: rows.length };
    },

    // Removes sample entries and marks, plus sample trackers and categories nothing else uses.
    async removeSampleData() {
      const removed = await db.remove('entries', { id: { prefix: SAMPLE_PREFIX } });
      await db.remove('marks', { id: { prefix: SAMPLE_PREFIX } });
      const entries = await db.select('entries');
      for (const t of (await db.select('trackers')).filter(r => r.sample)) {
        if (!entries.some(e => e.tracker === t.name)) await db.remove('trackers', { name: t.name });
      }
      const trackers = await db.select('trackers');
      for (const c of (await db.select('categories')).filter(r => r.sample)) {
        if (!trackers.some(t => t.category === c.name)) await db.remove('categories', { name: c.name });
      }
      return { rows: removed.length };
    },

    // Copies everything from the old Google Sheets version (its "list" result). Anything
    // already here is kept; entries and marks that were already copied are skipped.
    async importData({ data }) {
      if (!data || !Array.isArray(data.entries) || !Array.isArray(data.trackers)) throw new Error('Nothing to import');
      const counts = { categories: 0, trackers: 0, entries: 0, marks: 0 };
      const categories = await db.select('categories');
      const newCategories = (data.categories || [])
        .filter(c => String(c.name || '').trim() && !categories.some(r => sameName(r.name, c.name)))
        .map(c => ({ name: String(c.name).trim(), color: validColor(c.color) ? c.color : FALLBACK_COLOR }));
      // Trackers need their category to exist.
      const allCategories = categories.map(c => c.name).concat(newCategories.map(c => c.name));
      data.trackers.forEach(t => {
        if (t.category && !allCategories.some(n => sameName(n, t.category))) {
          newCategories.push({ name: t.category, color: FALLBACK_COLOR });
          allCategories.push(t.category);
        }
      });
      if (newCategories.length) await db.insert('categories', newCategories);
      counts.categories = newCategories.length;

      const existingTrackers = await trackerRows();
      const newTrackers = [];
      data.trackers.forEach(t => {
        if (existingTrackers.some(r => sameName(r.name, t.name)) || newTrackers.some(r => sameName(r.name, t.name))) return;
        try {
          newTrackers.push(trackerToRow(cleanTracker(t)));
        } catch (err) {
          // Skip trackers that wouldn't be valid today.
        }
      });
      if (newTrackers.length) await db.insert('trackers', newTrackers);
      counts.trackers = newTrackers.length;

      const have = new Set((await db.select('entries')).map(r => String(r.id)));
      const rows = data.entries
        .filter(e => e && DATE_PATTERN.test(e.date) && e.tracker && !have.has(String(e.id)))
        .map(e => ({
          // Entries typed into the sheet by hand had no ID ("row-12"); give them a real one.
          id: e.id && !/^row-\d+$/.test(e.id) ? String(e.id) : newId(),
          date: e.date,
          tracker: e.tracker,
          category: e.category || '',
          values: (e.values || []).filter(v => isFinite(Number(v.value))).map(v => ({ field: String(v.field || ''), unit: String(v.unit || ''), value: Number(v.value) })),
          notes: String(e.notes || ''),
          start_time: TIME_PATTERN.test(e.start) ? e.start : '',
          end_time: TIME_PATTERN.test(e.end) ? e.end : '',
          created_at: e.created && !isNaN(Date.parse(e.created)) ? e.created : undefined,
        }));
      for (let i = 0; i < rows.length; i += 500) await db.insert('entries', rows.slice(i, i + 500));
      counts.entries = rows.length;

      const haveMarks = new Set((await db.select('marks')).map(r => String(r.id)));
      const marks = (data.marks || []).filter(m => !haveMarks.has(String(m.id))).flatMap(m => {
        try {
          const c = cleanMark(m);
          return [{ id: String(m.id || newId()), label: c.label, start_time: c.start, end_time: c.end, color: c.color, lanes: c.lanes, notes: c.notes }];
        } catch (err) {
          return [];
        }
      });
      if (marks.length) await db.insert('marks', marks);
      counts.marks = marks.length;
      return counts;
    },

    // ---- Quick logging (shortcuts and the widget) ----

    async today() {
      return todaySummary(await loadQuick());
    },

    // A conversation for shortcuts: see the notes above startConversation.
    async ask({ command, state, answer }) {
      const q = await loadQuick();
      let st;
      if (state) {
        st = JSON.parse(state);
        applyAnswer(q, st, answer);
      } else {
        st = startConversation(q, String(command || ''));
      }
      let reply = advance(q, st);
      // Writes are queued while the conversation works out what to do, then saved here.
      for (const [action, payload] of q.writes) await actions[action](payload);
      return reply;
    },
  };

  async function loadQuick() {
    const data = await actions.list();
    const stamp = now();
    return { now: stamp, today: stamp.slice(0, 10), ...data, writes: [] };
  }

  return actions;
}

// "yyyy-MM-ddTHH:mm" for a Date, in this device's time zone, or in `timeZone`.
function localStamp(date, timeZone) {
  if (!timeZone) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  const parts = {};
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).forEach(p => { parts[p.type] = p.value; });
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// ---- In-memory db (demo mode and tests) ----

function matches(row, filter) {
  return Object.keys(filter).every(k => {
    const want = filter[k];
    if (want && typeof want === 'object' && 'prefix' in want) return String(row[k]).startsWith(want.prefix);
    return row[k] === want;
  });
}

function makeMemoryDb() {
  const tables = { categories: [], trackers: [], entries: [], marks: [], quick_keys: [] };
  let nextId = 1;
  const copy = r => JSON.parse(JSON.stringify(r));
  return {
    tables,
    async select(table) {
      return tables[table].map(copy);
    },
    async insert(table, rows) {
      const added = rows.map(r => {
        const row = copy({ ...r });
        if (row.id === undefined) row.id = table === 'entries' || table === 'marks' ? newId() : nextId++;
        if (!row.created_at) row.created_at = new Date().toISOString();
        if (table === 'trackers' || table === 'categories') {
          if (tables[table].some(x => sameName(x.name, row.name))) throw new Error(`duplicate key value violates unique constraint "${table}_name"`);
        }
        if (tables[table].some(x => x.id === row.id)) throw new Error('duplicate key value violates unique constraint');
        tables[table].push(row);
        return row;
      });
      return added.map(copy);
    },
    async update(table, filter, patch) {
      const hits = tables[table].filter(r => matches(r, filter));
      hits.forEach(r => Object.assign(r, copy(patch)));
      return hits.map(copy);
    },
    async remove(table, filter) {
      const hits = tables[table].filter(r => matches(r, filter));
      tables[table] = tables[table].filter(r => !hits.includes(r));
      return hits.map(copy);
    },
  };
}

// ==== Quick logging: shared lookups ====

// Saves are queued during a conversation step and made afterwards (see actions.ask).
function queueWrite(q, action, payload) {
  q.writes.push([action, payload]);
}

function findTracker(q, name) {
  return q.trackers.find(t => sameName(t.name, name)) || null;
}

// Stamps are local wall-clock times, so do the arithmetic as if they were UTC.
function stampToMs(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(stamp);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0));
}

function msToStamp(ms) {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function shiftStamp(stamp, minutes) {
  return msToStamp(stampToMs(stamp) + minutes * 60000);
}

function shiftDate(date, days) {
  return msToStamp(stampToMs(date) + days * 86400000).slice(0, 10);
}

function daysApart(a, b) {
  return Math.round((stampToMs(b.slice(0, 10)) - stampToMs(a.slice(0, 10))) / 86400000);
}

// "7:05 AM"
function clockText(stamp) {
  const h = Number(stamp.slice(11, 13));
  return `${h % 12 || 12}:${stamp.slice(14, 16)} ${h < 12 ? 'AM' : 'PM'}`;
}

function durationText(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function numberText(n) {
  return String(Math.round(Number(n) * 100) / 100);
}

// "5 km", "1 glass", or "4 / 5" for scale units like "1-5".
function valueText(value, unit) {
  const scale = scaleEnds(unit);
  if (scale) return `${numberText(value)} / ${scale[1]}`;
  let u = String(unit || '');
  if (Math.abs(value) === 1) {
    if (/(ss|sh|ch|x)es$/i.test(u)) u = u.slice(0, -2);
    else if (/[^s]s$/i.test(u) && u.length > 3) u = u.slice(0, -1);
  }
  return `${numberText(value)} ${u}`.trim();
}

// [low, high] for scale units like "1-10".
function scaleEnds(unit) {
  const m = /^\s*(\d+)\s*[-\u2013]\s*(\d+)\s*$/.exec(unit || '');
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function entriesOf(q, tracker) {
  return q.entries.filter(e => e.tracker === tracker.name);
}

function feelingList(tracker) {
  return tracker.fields.filter(f => f.name && f.name !== 'Coping');
}

function isNegative(field) {
  return field.valence === 'negative';
}

// Per-value totals for a tracker on one day.
function dayTotalsOf(q, tracker, date) {
  const totals = tracker.fields.map(() => 0);
  entriesOf(q, tracker).filter(e => e.date === date).forEach(e => e.values.forEach(v => {
    const i = tracker.fields.length === 1 ? 0 : tracker.fields.findIndex(f => f.name === v.field);
    if (i !== -1) totals[i] += v.value;
  }));
  return totals;
}

function totalsText(tracker, totals) {
  return tracker.fields
    .map((f, i) => (tracker.fields.length > 1 && f.name ? `${f.name} ` : '') + valueText(totals[i], f.unit))
    .join(' \u00b7 ');
}

function entryValuesText(tracker, e) {
  if (tracker.feelings) {
    return e.values.filter(v => v.field !== 'Coping').map(v => `${v.field} ${numberText(v.value)}`).join(', ');
  }
  return e.values.map(v => (e.values.length > 1 && v.field ? `${v.field} ` : '') + valueText(v.value, v.unit)).join(' \u00b7 ');
}

// Is this something to log every day (so it shows up as "still to log")? Check-ins, daily
// totals and "I just didn't log it" trackers are; "it didn't happen" ones and day trackers
// aren't; otherwise it goes by whether it was logged on at least half of the last two weeks.
function isEveryday(q, tracker) {
  if (tracker.timing === 'days') return false;
  if (tracker.feelings || tracker.missing === 'unknown') return true;
  if (tracker.missing === 'zero') return false;
  if (tracker.tally) return true;
  const from = shiftDate(q.today, -14);
  const days = new Set(entriesOf(q, tracker).filter(e => e.date >= from && e.date < q.today).map(e => e.date));
  return days.size >= 7;
}

function loggedToday(q, tracker) {
  return entriesOf(q, tracker).some(e => e.date === q.today);
}

function pendingTrackers(q) {
  return q.trackers.filter(t => isEveryday(q, t) && !loggedToday(q, t));
}

// The cycle day today, for the first tracker set to repeat as a cycle.
function cycleToday(q) {
  const tracker = q.trackers.find(t => t.timing === 'days' && t.cycle);
  if (!tracker) return null;
  const episodes = entriesOf(q, tracker).filter(e => e.start && e.start.slice(0, 10) <= q.today)
    .sort((a, b) => a.start.localeCompare(b.start));
  const latest = episodes[episodes.length - 1];
  if (!latest) return null;
  const day = daysApart(latest.start, q.today) + 1;
  if (day > 60) return null;
  const going = !latest.end || q.today < latest.end.slice(0, 10);
  return { name: tracker.name, day, period: going, periodDay: going ? day : null };
}

function ongoingEpisodeOf(q, tracker) {
  return entriesOf(q, tracker).filter(e => e.start && !e.end).sort((a, b) => b.start.localeCompare(a.start))[0] || null;
}

function streakOf(q) {
  const days = new Set(q.entries.map(e => e.date));
  let day = days.has(q.today) ? q.today : shiftDate(q.today, -1);
  let streak = 0;
  while (days.has(day)) {
    streak++;
    day = shiftDate(day, -1);
  }
  return streak;
}

// ---- Today (for the widget) ----

function todaySummary(q) {
  const color = name => (q.categories.find(c => c.name === name) || { color: FALLBACK_COLOR }).color;
  const trackers = q.trackers.map(t => {
    const todays = entriesOf(q, t).filter(e => e.date === q.today);
    let text = '';
    if (t.timing === 'days') {
      const going = ongoingEpisodeOf(q, t);
      text = going ? `Day ${daysApart(going.start, q.today) + 1}` : '';
    } else if (t.tally) {
      text = todays.length ? totalsText(t, dayTotalsOf(q, t, q.today)) : '';
    } else if (todays.length) {
      text = entryValuesText(t, todays[todays.length - 1]);
    }
    return {
      name: t.name,
      category: t.category,
      color: color(t.category),
      everyday: isEveryday(q, t),
      done: t.timing === 'days' ? Boolean(text) : todays.length > 0,
      text,
    };
  });
  return {
    date: q.today,
    time: q.now.slice(11),
    entriesToday: q.entries.filter(e => e.date === q.today).length,
    streak: streakOf(q),
    cycle: cycleToday(q),
    pending: pendingTrackers(q).map(t => t.name),
    trackers,
  };
}

function todayText(q) {
  const summary = todaySummary(q);
  const done = summary.trackers.filter(t => t.done && t.text).map(t => `${t.name}: ${t.text}`);
  const lines = [done.length ? done.join('\n') : 'Nothing logged yet today.'];
  if (summary.pending.length) lines.push(`Still to log: ${summary.pending.join(', ')}`);
  if (summary.cycle) lines.push(`${summary.cycle.name} cycle day ${summary.cycle.day}`);
  return lines.join('\n');
}

// ---- The conversation ----
//
// The shortcut sends a command ("Water Intake +1", "check-in", "undo", or nothing for a
// menu), and gets back either a question to show (type "choose" = pick one, "multi" = pick
// several, "number") or a final message (type "done"). It sends each answer back with the
// `state` it was given, so all the logic lives here and the shortcut itself stays tiny.

function startConversation(q, command) {
  const text = command.trim();
  const lower = text.toLowerCase();
  if (!text || lower === 'menu') return { menu: true, log: [] };
  if (/^check[\s-]?in$/.test(lower)) return { checkin: true, queue: pendingTrackers(q).map(t => t.name), log: [] };
  if (lower === 'undo') return { undo: 'ask', log: [] };
  if (lower === 'today') return { say: todayText(q), log: [] };

  // "<tracker name>" optionally followed by a number ("Water Intake +1") or a word ("Period start").
  const tracker = q.trackers
    .filter(t => lower === t.name.toLowerCase() || lower.startsWith(t.name.toLowerCase() + ' '))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!tracker) return { say: `No tracker called "${text}". Run it with nothing to pick from a list.`, log: [] };
  const rest = text.slice(tracker.name.length).trim();
  return { queue: [], cur: { t: tracker.name, arg: rest }, log: [] };
}

// Moves the conversation on until there's a question to ask or nothing left to do.
function advance(q, st) {
  for (let guard = 0; guard < 50; guard++) {
    if (st.say) return finish(st.say);
    if (st.menu) return question(st, 'choose', 'Tracker', menuOptions(q));
    if (st.undo === 'ask') {
      const last = latestEntry(q);
      if (!last) return finish('Nothing to undo.');
      st.undo = last.id;
      const tracker = findTracker(q, last.tracker);
      const what = `${last.tracker}${tracker && last.values.length ? ` ${entryValuesText(tracker, last)}` : ''}`;
      return question(st, 'choose', 'Undo the last entry?', [`Remove: ${what}`, 'Keep it']);
    }
    if (!st.cur) {
      if (!st.queue || !st.queue.length) {
        if (st.log.length) return finish(st.log.join('\n'));
        if (st.skipped) return finish('Nothing logged. Skipped for now.');
        return finish(st.checkin ? 'All caught up for today.' : 'Nothing logged.');
      }
      st.cur = { t: st.queue.shift() };
    }
    const tracker = findTracker(q, st.cur.t);
    if (!tracker) {
      st.log.push(`No tracker called "${st.cur.t}"`);
      st.cur = null;
      continue;
    }
    const ask = stepTracker(q, st, tracker);
    if (ask) return question(st, ask.type, ask.prompt, ask.options);
  }
  return finish('Something went wrong. Please try again.');
}

function question(st, type, prompt, options) {
  return { type, prompt, options: options || [], state: JSON.stringify(st), message: '' };
}

function finish(message) {
  return { type: 'done', prompt: '', options: [], state: '', message };
}

const MENU_CHECKIN = 'Check in';
const MENU_TODAY = 'Today so far';
const MENU_UNDO = 'Undo last entry';

function menuOptions(q) {
  const pending = pendingTrackers(q);
  const names = q.trackers.map(t => t.name);
  return [pending.length ? `${MENU_CHECKIN} (${pending.length} left today)` : MENU_CHECKIN]
    .concat(names, [MENU_TODAY, MENU_UNDO]);
}

// The entry that was logged last (not the one with the latest date).
function latestEntry(q) {
  let latest = null;
  q.entries.forEach(e => {
    if (String(e.id).startsWith(SAMPLE_PREFIX) || !e.created) return;
    if (!latest || String(e.created) >= String(latest.created)) latest = e;
  });
  return latest;
}

// Takes the answer to the question that was just asked.
function applyAnswer(q, st, answer) {
  const text = Array.isArray(answer) ? answer.join('|') : String(answer == null ? '' : answer).trim();
  if (st.menu) {
    st.menu = false;
    if (text.startsWith(MENU_CHECKIN)) {
      st.checkin = true;
      st.queue = pendingTrackers(q).map(t => t.name);
    } else if (text === MENU_TODAY) {
      st.say = todayText(q);
    } else if (text === MENU_UNDO) {
      st.undo = 'ask';
    } else {
      st.queue = [];
      st.cur = { t: text };
    }
    return;
  }
  if (st.undo && st.undo !== 'ask') {
    if (text.startsWith('Remove')) {
      queueWrite(q, 'deleteEntry', { id: st.undo });
      st.say = 'Removed.';
    } else {
      st.say = 'Kept.';
    }
    return;
  }
  if (st.cur) st.cur.answer = text;
}

const SKIP = 'Skip';
const OTHER = 'Other\u2026';

// The amounts logged most often lately for one of a tracker's values, smallest first, to offer
// as one-tap answers.
function commonValues(q, tracker, index) {
  const field = tracker.fields[index];
  const counts = new Map();
  entriesOf(q, tracker)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-40)
    .forEach(e => {
      const v = tracker.fields.length === 1 ? e.values[0] : e.values.find(x => x.field === field.name);
      if (v) counts.set(v.value, (counts.get(v.value) || 0) + 1);
    });
  const common = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(c => c[0]);
  if (!common.length && tracker.tally) return [1, 2, 3];
  return common.sort((a, b) => a - b);
}

// One tracker's part of the conversation. Returns the next question, or null once it has
// logged (or skipped) and the conversation can move on.
function stepTracker(q, st, tracker) {
  const c = st.cur;
  const answer = c.answer;
  delete c.answer;
  const done = message => {
    if (message) st.log.push(message);
    st.cur = null;
    return null;
  };
  if (answer === SKIP) {
    st.skipped = (st.skipped || 0) + 1;
    return done('');
  }
  const skip = st.checkin ? [SKIP] : [];

  if (tracker.timing === 'days') return stepDays(q, c, tracker, answer, done, skip);
  if (tracker.feelings) return stepFeelings(q, c, tracker, answer, done, skip);
  return stepValues(q, st, c, tracker, answer, done, skip);
}

// Day trackers (a period, a cold): start or end one.
function stepDays(q, c, tracker, answer, done, skip) {
  const going = ongoingEpisodeOf(q, tracker);
  const said = (answer || c.arg || '').toLowerCase();
  delete c.arg;
  if (!said) {
    return going
      ? { type: 'choose', prompt: `${tracker.name}: day ${daysApart(going.start, q.today) + 1}`, options: ['Ended today', 'Ended yesterday', 'Still going'] }
      : { type: 'choose', prompt: tracker.name, options: ['Started today', 'Started yesterday'].concat(skip.length ? skip : ['Not now']) };
  }
  const yesterday = said.includes('yesterday');
  if (said.startsWith('start')) {
    if (going) return done(`${tracker.name} is already going (day ${daysApart(going.start, q.today) + 1}).`);
    const first = yesterday ? shiftDate(q.today, -1) : q.today;
    queueWrite(q, 'addEntry', { entry: { date: first, tracker: tracker.name, start: `${first}T00:00`, end: '', values: [] } });
    return done(`${tracker.name} started ${yesterday ? 'yesterday' : 'today'}.`);
  }
  if (said.startsWith('end')) {
    if (!going) return done(`${tracker.name} isn't going on right now.`);
    const last = yesterday ? shiftDate(q.today, -1) : q.today;
    if (last < going.start.slice(0, 10)) return done(`${tracker.name} only started today.`);
    queueWrite(q, 'updateEntry', { id: going.id, changes: { end: `${shiftDate(last, 1)}T00:00` } });
    return done(`${tracker.name} ended after ${daysApart(going.start, last) + 1} days.`);
  }
  return done('');
}

// Feelings check-ins: pick any number of feelings, then how strong each one is.
function stepFeelings(q, c, tracker, answer, done, skip) {
  const feelings = feelingList(tracker);
  const label = f => `${isNegative(f) ? '\u2212' : '+'} ${f.name}`;
  if (!c.picked) {
    if (answer === undefined) {
      const ordered = feelings.filter(f => !isNegative(f)).concat(feelings.filter(isNegative));
      return { type: 'multi', prompt: 'How are you feeling?', options: ordered.map(label).concat(skip) };
    }
    const names = answer.split(/\s*[|\n]\s*/).map(s => s.replace(/^[+\u2212-]\s*/, '').trim()).filter(Boolean);
    if (names.includes(SKIP)) return done('');
    c.picked = names.filter(n => feelings.some(f => f.name === n));
    c.values = [];
    if (!c.picked.length) return done('');
  } else if (answer !== undefined) {
    const strength = Math.min(5, Math.max(1, parseInt(answer, 10) || 3));
    c.values.push({ field: c.picked[c.values.length], unit: '1-5', value: strength });
  }
  if (c.values.length < c.picked.length) {
    return { type: 'choose', prompt: `How strong: ${c.picked[c.values.length]}?`, options: ['1 \u00b7 mild', '2', '3', '4', '5 \u00b7 strong'] };
  }
  queueWrite(q, 'addEntry', { entry: { date: q.today, start: q.now, tracker: tracker.name, values: c.values } });
  return done(`Checked in: ${c.values.map(v => `${v.field} ${v.value}`).join(', ')}`);
}

// Which value of a time-span tracker is its duration (and so can be filled in from the times).
function durationFieldIndex(tracker) {
  return tracker.fields.findIndex(f => {
    const timeUnit = /^(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)$/i.test(f.unit);
    return timeUnit && (tracker.fields.length === 1 || /dur|time|length|sleep/i.test(f.name));
  });
}

function inHours(unit) {
  return /^(h|hr|hrs|hour|hours)$/i.test(unit);
}

// The usual times for a time-span tracker, from its last entry: today's if that's already
// over, start-until-now if it's in progress, otherwise yesterday's.
function usualSpan(q, tracker) {
  const last = entriesOf(q, tracker).filter(e => e.start && e.end).sort((a, b) => b.start.localeCompare(a.start))[0];
  if (!last) return null;
  const minutes = (stampToMs(last.end) - stampToMs(last.start)) / 60000;
  const end = `${q.today}T${last.end.slice(11)}`;
  const start = shiftStamp(end, -minutes);
  if (end <= q.now) return { start, end };
  if (start < q.now) return { start, end: q.now };
  return { start: shiftStamp(start, -1440), end: shiftStamp(end, -1440) };
}

// Trackers with number values, as a moment or a time span.
function stepValues(q, st, c, tracker, answer, done, skip) {
  c.vals = c.vals || {};
  const fields = tracker.fields;

  // A number given up front ("Water Intake +1") is the first value.
  if (c.arg !== undefined) {
    const n = /^\+?(-?\d+(?:\.\d+)?)$/.exec(c.arg);
    if (n) c.vals[0] = Number(n[1]);
    delete c.arg;
  }

  // Time spans: when was it?
  if (tracker.timing === 'span' && !c.when) {
    const usual = usualSpan(q, tracker);
    const usualLabel = usual ? `Usual: ${clockText(usual.start)} \u2013 ${clockText(usual.end)} (${durationText((stampToMs(usual.end) - stampToMs(usual.start)) / 60000)})` : '';
    const di = durationFieldIndex(tracker);
    const hours = di !== -1 ? inHours(fields[di].unit) : true;
    if (c.step === 'length') {
      if (answer === '' || answer === undefined) return done('');
      const minutes = Number(answer) * (hours ? 60 : 1);
      if (!(minutes > 0)) return done(`${tracker.name}: that isn't a length of time.`);
      c.when = { start: shiftStamp(q.now, -minutes), end: q.now };
    } else if (answer === undefined) {
      c.step = 'when';
      return { type: 'choose', prompt: tracker.name, options: (usual ? [usualLabel] : []).concat(['Just finished'], skip) };
    } else if (answer.startsWith('Usual') && usual) {
      c.when = usual;
    } else {
      c.step = 'length';
      return { type: 'number', prompt: `${tracker.name}: how long? (${hours ? 'hours' : 'minutes'})`, options: [] };
    }
    c.step = '';
    // Fill in the duration value from the times.
    if (di !== -1 && c.vals[di] === undefined) {
      const minutes = (stampToMs(c.when.end) - stampToMs(c.when.start)) / 60000;
      c.vals[di] = inHours(fields[di].unit) ? Math.round((minutes / 60) * 100) / 100 : Math.round(minutes);
    }
    return stepValues(q, st, c, tracker, undefined, done, skip);
  }

  // The answer to the value that was just asked for.
  if (c.asking !== undefined && answer !== undefined) {
    const f = fields[c.asking];
    if (answer === OTHER) {
      return { type: 'number', prompt: `${tracker.name}${fields.length > 1 && f.name ? `: ${f.name}` : ''}${f.unit ? ` (${f.unit})` : ''}`, options: [] };
    }
    if (answer === '') return done('');
    const value = parseFloat(answer);
    if (!isFinite(value)) return done(`${tracker.name}: "${answer}" isn't a number.`);
    c.vals[c.asking] = value;
    delete c.asking;
  }

  // Ask for the next value that's still missing.
  const missing = fields.findIndex((f, i) => c.vals[i] === undefined);
  if (missing !== -1) {
    const f = fields[missing];
    c.asking = missing;
    const what = `${tracker.name}${fields.length > 1 && f.name ? `: ${f.name}` : ''}`;
    const scale = scaleEnds(f.unit);
    if (scale && scale[1] - scale[0] <= 10) {
      const options = [];
      for (let n = scale[0]; n <= scale[1]; n++) options.push(String(n));
      return { type: 'choose', prompt: what, options: options.concat(skip) };
    }
    const common = commonValues(q, tracker, missing);
    const prompt = `${what}${f.unit ? ` (${f.unit})` : ''}`;
    if (common.length) return { type: 'choose', prompt, options: common.map(numberText).concat([OTHER], skip) };
    return { type: 'number', prompt, options: [] };
  }

  // Everything's known: log it.
  const values = fields.map((f, i) => ({ field: f.name, unit: f.unit, value: c.vals[i] }));
  const when = c.when;
  queueWrite(q, 'addEntry', {
    entry: {
      date: when ? when.end.slice(0, 10) : q.today,
      start: when ? when.start : q.now,
      end: when ? when.end : '',
      tracker: tracker.name,
      values,
    },
  });
  const logged = values.map(v => (values.length > 1 && v.field ? `${v.field} ` : '') + valueText(v.value, v.unit)).join(' \u00b7 ');
  if (tracker.tally) {
    const totals = dayTotalsOf(q, tracker, q.today).map((t, i) => t + (values[i] ? values[i].value : 0));
    return done(`${tracker.name} +${logged} \u2192 ${totalsText(tracker, totals)} today`);
  }
  return done(`${tracker.name}: ${logged}${when ? ` (${clockText(when.start)} \u2013 ${clockText(when.end)})` : ''}`);
}

const api = {
  makeBackend,
  makeMemoryDb,
  localStamp,
  SAMPLE_PREFIX,
  rowToEntry,
  rowToTracker,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.TrackerBackend = api;
})(typeof window !== 'undefined' ? window : globalThis);
// ---- end of js/backend.js ----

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
    if (!key) return fail('This shortcut has no key. Make one in the app under Manage \u2192 Shortcuts and widget.');
    const { data: found, error } = await admin.from('quick_keys').select('id, user_id, time_zone').eq('key_hash', await sha256Hex(key)).maybeSingle();
    if (error) throw new Error(error.message);
    if (!found) return fail('That key was removed or mistyped. Make a new one in the app under Manage \u2192 Shortcuts and widget.');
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
