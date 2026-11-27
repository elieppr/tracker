// Backend tests: the shared rules in js/backend.js, run on the in-memory db.
// Run with: npm test
const B = require('../js/backend.js');
const S = require('../js/sample-data.js');

let db = B.makeMemoryDb();
let nowValue = '';
let backend;
function reset() {
  db = B.makeMemoryDb();
  backend = B.makeBackend(db, { sample: S, now: () => nowValue || B.localStamp(new Date()) });
}
reset();
async function call(action, extra = {}) {
  try {
    return { ok: true, data: await backend[action](extra) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
const assert = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const stampToMs = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13) || 0, +s.slice(14, 16) || 0);

(async () => {
let r = (await call('list'));
assert(r.ok, 'list ok ' + (r.error || ''));
assert(r.data.trackers.map(t => t.name).join() === 'Water Intake,Sleep,Mood,Reading' && r.data.entries.length === 0, 'a new account starts with example trackers');
assert(r.data.categories.map(c => c.name).join() === 'Habit,Health,Time', 'categories seeded');
assert((await call('list')).data.trackers.length === 4, 'examples are only added once');

r = (await call('saveTracker', { tracker: { name: 'Run', category: 'Health', fields: [{ name: 'Distance', unit: 'km' }, { name: 'Duration', unit: 'mins' }] } }));
assert(r.ok, 'create multi-field tracker ' + (r.error || ''));
assert(!(await call('saveTracker', { tracker: { name: 'run', category: 'Health', fields: [{ name: '', unit: 'x' }] } })).ok, 'duplicate name rejected');
assert(!(await call('saveTracker', { tracker: { name: 'X', category: 'Health', fields: [{ name: '', unit: 'a' }, { name: 'B', unit: 'b' }] } })).ok, 'unnamed field in multi rejected');

r = (await call('addEntry', { entry: { date: '2026-09-22', tracker: 'Run', notes: 'nice', values: [{ field: 'Distance', unit: 'km', value: 5 }, { field: 'Duration', unit: 'mins', value: 30 }] } }));
assert(r.ok && r.data.values.length === 2 && r.data.category === 'Health', 'multi-value entry added');
const runId = r.data.id;
r = (await call('list'));
const run = r.data.entries.find(e => e.id === runId);
assert(run && run.values.length === 2 && run.date === '2026-09-22', 'multi-value entry grouped on read, date intact');

// Rename + recategorize cascades to entries
r = (await call('saveTracker', { originalName: 'Run', tracker: { name: 'Morning Run', category: 'Habit', fields: [{ name: 'Distance', unit: 'km' }, { name: 'Duration', unit: 'mins' }] } }));
assert(r.ok, 'rename tracker');
r = (await call('list'));
assert(r.data.entries.find(e => e.id === runId).tracker === 'Morning Run' && r.data.entries.find(e => e.id === runId).category === 'Habit', 'rename cascaded to entries');

// Categories
assert((await call('saveCategory', { category: { name: 'Work', color: '#123456' } })).ok, 'add category');
assert((await call('saveCategory', { originalName: 'Habit', category: { name: 'Habits', color: '#8b5cf6' } })).ok, 'rename category');
r = (await call('list'));
assert(r.data.trackers.find(t => t.name === 'Reading').category === 'Habits' && r.data.entries.every(e => e.category !== 'Habit'), 'category rename cascaded');
assert(!(await call('deleteCategory', { name: 'Habits' })).ok, 'delete in-use category blocked');
assert((await call('deleteCategory', { name: 'Work' })).ok, 'delete unused category');

// Delete entry removes all its rows
assert((await call('deleteEntry', { id: runId })).ok, 'delete entry');
r = (await call('list'));
assert(!r.data.entries.some(e => e.id === runId), 'entry removed');
assert((await call('deleteTracker', { name: 'Mood' })).ok && (await call('list')).data.trackers.length === 4, 'delete tracker');

// Fresh spreadsheet
reset();
r = (await call('list'));
assert(r.ok && r.data.trackers.length === 4 && r.data.trackers[0].tally, 'fresh account seeded with defaults');
r = (await call('addEntry', { entry: { date: '2026-09-23', tracker: 'Water Intake', values: [{ field: '', unit: 'glasses', value: 6 }] } }));
assert(r.ok && (await call('list')).data.entries[0].date === '2026-09-23', 'fresh sheet entry date stays text');

// Sample data: fresh sheet with one user entry, then add and remove samples
reset();
(await call('list'));
(await call('addEntry', { entry: { date: '2026-09-01', tracker: 'Reading', values: [{ field: '', unit: 'mins', value: 20 }] } }));
r = (await call('addSampleData'));
assert(r.ok && r.data.rows > 400, 'sample data added (' + (r.data && r.data.rows) + ' rows)');
assert(!(await call('addSampleData')).ok, 'sample data cannot be added twice');
r = (await call('list'));
const names = r.data.trackers.map(t => t.name);
assert(['Sleep', 'Headache', 'Alcohol', 'Screen Time', 'Work Done'].every(n => names.includes(n)), 'sample trackers created');
assert(r.data.categories.some(c => c.name === 'Work'), 'sample category created');
const headaches = r.data.entries.filter(e => e.tracker === 'Headache');
assert(headaches.length >= 10 && headaches.every(e => e.values.length === 2), `headache entries with severity + duration (${headaches.length})`);
const runs = r.data.entries.filter(e => e.tracker === 'Morning Run');
assert(runs.length > 10 && runs.every(e => e.values.map(v => v.field).join() === 'Distance,Duration'), 'run entries fit existing tracker fields');
// Pattern check: less water on headache days
const waterOn = d => (r.data.entries.find(e => e.date === d && e.tracker === 'Water Intake') || {}).values;
const dayBefore = d => new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
const hDays = new Set(headaches.map(e => e.date));
const avg = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
// Water is logged in several sips a day, so compare daily totals.
const waterByDay = new Map();
r.data.entries.filter(e => e.tracker === 'Water Intake').forEach(e => waterByDay.set(e.date, (waterByDay.get(e.date) || 0) + e.values[0].value));
const wH = avg([...waterByDay].filter(([d]) => hDays.has(d)).map(([, v]) => v));
const wO = avg([...waterByDay].filter(([d]) => !hDays.has(d)).map(([, v]) => v));
assert([...waterByDay.keys()].some(d => r.data.entries.filter(e => e.tracker === 'Water Intake' && e.date === d).length > 1), 'sample water logged several times a day');
assert(r.data.trackers.find(t => t.name === 'Water Intake').tally && r.data.trackers.find(t => t.name === 'Coffee').tally, 'water and coffee are tallies');
assert(!r.data.trackers.find(t => t.name === 'Sleep').tally, 'sleep is not a tally');
assert(wH < wO - 0.4, `less water on headache days (${wH.toFixed(1)} vs ${wO.toFixed(1)})`);
r = (await call('removeSampleData'));
assert(r.ok, 'remove sample data');
r = (await call('list'));
assert(r.data.entries.length === 1 && r.data.entries[0].tracker === 'Reading', 'only the user entry remains');
assert(!r.data.trackers.some(t => t.name === 'Headache') && r.data.trackers.some(t => t.name === 'Reading'), 'sample-only trackers removed, existing kept');
assert(!r.data.categories.some(c => c.name === 'Work'), 'sample-only category removed');

// Times: tracker timing and entry start/end
r = (await call('saveTracker', { tracker: { name: 'Nap', category: 'Health', timing: 'span', fields: [{ name: '', unit: 'mins' }] } }));
assert(r.ok && r.data.timing === 'span', 'tracker timing saved');
assert((await call('list')).data.trackers.find(t => t.name === 'Nap').timing === 'span', 'tracker timing read back');
assert((await call('list')).data.trackers.find(t => t.name === 'Reading').timing === 'span', 'default Reading tracker is a span');
r = (await call('addEntry', { entry: { date: '2026-09-24', tracker: 'Nap', start: '2026-09-24T13:00', end: '2026-09-24T13:40', values: [{ field: '', unit: 'mins', value: 40 }] } }));
assert(r.ok && r.data.start === '2026-09-24T13:00' && r.data.end === '2026-09-24T13:40', 'span entry saved');
const nap = (await call('list')).data.entries.find(e => e.tracker === 'Nap');
assert(nap.start === '2026-09-24T13:00' && nap.end === '2026-09-24T13:40', 'span entry read back as text');
assert(!(await call('addEntry', { entry: { date: '2026-09-24', tracker: 'Nap', start: '2026-09-24T14:00', end: '2026-09-24T13:00', values: [{ field: '', unit: 'mins', value: 1 }] } })).ok, 'end before start rejected');
assert(!(await call('addEntry', { entry: { date: '2026-09-24', tracker: 'Nap', start: '1pm', values: [{ field: '', unit: 'mins', value: 1 }] } })).ok, 'bad time rejected');
r = (await call('addEntry', { entry: { date: '2026-09-24', tracker: 'Water Intake', start: '2026-09-24T09:15', values: [{ field: '', unit: 'glasses', value: 2 }] } }));
assert(r.ok && r.data.start === '2026-09-24T09:15' && r.data.end === '', 'moment entry has start only');
(await call('addSampleData'));
const sample = (await call('list')).data.entries.filter(e => e.id.startsWith('sample-'));
assert(sample.every(e => e.start), 'every sample entry has a time');
const sleeps = sample.filter(e => e.tracker === 'Sleep');
assert(sleeps.every(e => e.end && e.end.slice(0, 10) === e.date && e.start < e.end), 'sample sleep ends on its entry date');
assert(sleeps.every(e => [stampToMs(e.end) - stampToMs(e.start), new Date(e.end) - new Date(e.start)].some(ms => Math.abs(ms / 3600000 - e.values[0].value) < 0.01)), 'sample sleep span matches its hours');
(await call('removeSampleData'));
(await call('addSampleData'));
assert((await call('list')).data.entries.every(e => !e.id.startsWith('sample-') || new Date(e.end || e.start) <= new Date()), 'no sample entries in the future');
(await call('removeSampleData'));

// Tally setting round-trips
r = (await call('saveTracker', { tracker: { name: 'Steps', category: 'Health', tally: true, fields: [{ name: '', unit: 'steps' }] } }));
assert(r.ok && r.data.tally === true, 'tally tracker saved');
assert((await call('list')).data.trackers.find(t => t.name === 'Steps').tally === true, 'tally read back');
(await call('saveTracker', { originalName: 'Steps', tracker: { name: 'Steps', category: 'Health', tally: false, fields: [{ name: '', unit: 'steps' }] } }));
assert((await call('list')).data.trackers.find(t => t.name === 'Steps').tally === false, 'tally can be turned off');
assert((await call('list')).data.trackers.find(t => t.name === 'Water Intake').tally === true, 'default Water Intake is a tally');

// Day episodes (e.g. a period): no values needed, ongoing until ended with updateEntry
r = (await call('saveTracker', { tracker: { name: 'Cold', category: 'Health', timing: 'days', fields: [] } }));
assert(r.ok && r.data.timing === 'days' && r.data.fields.length === 0, 'days tracker saved without values');
assert((await call('list')).data.trackers.find(t => t.name === 'Cold').fields.length === 0, 'days tracker read back with no values');
assert(!(await call('saveTracker', { tracker: { name: 'Nothing', category: 'Health', timing: 'moment', fields: [] } })).ok, 'other trackers still need a value');
r = (await call('addEntry', { entry: { date: '2026-09-20', tracker: 'Cold', start: '2026-09-20T00:00', end: '', values: [] } }));
assert(r.ok && r.data.values.length === 0 && r.data.end === '', 'ongoing episode added without values');
const coldId = r.data.id;
let cold = (await call('list')).data.entries.find(e => e.id === coldId);
assert(cold && cold.values.length === 0 && cold.start === '2026-09-20T00:00' && cold.end === '', 'episode read back as ongoing');
r = (await call('updateEntry', { id: coldId, changes: { end: '2026-09-24T00:00' } }));
assert(r.ok && r.data.end === '2026-09-24T00:00', 'episode ended with updateEntry');
assert((await call('list')).data.entries.find(e => e.id === coldId).end === '2026-09-24T00:00', 'end saved');
assert(!(await call('updateEntry', { id: coldId, changes: { end: '2026-09-19T00:00' } })).ok, 'end before start rejected');
assert(!(await call('updateEntry', { id: 'nope', changes: { end: '2026-09-24T00:00' } })).ok, 'unknown entry rejected');
assert(!(await call('addEntry', { entry: { date: '2026-09-20', tracker: 'Water Intake', values: [] } })).ok, 'moments still need a value');
(await call('addSampleData'));
const sampleList = (await call('list')).data;
assert(sampleList.trackers.find(t => t.name === 'Period').timing === 'days', 'sample Period tracker is a days tracker');
const periodsLogged = sampleList.entries.filter(e => e.tracker === 'Period');
assert(periodsLogged.length >= 3 && periodsLogged.every(e => e.values.length === 0 && e.start.endsWith('T00:00')), `sample periods logged (${periodsLogged.length})`);
assert(sampleList.entries.some(e => e.tracker === 'Vacation'), 'sample vacation episode');
(await call('removeSampleData'));
assert(!(await call('list')).data.trackers.some(t => t.name === 'Period'), 'sample Period tracker removed');

// Cycle setting (only for day trackers)
r = (await call('saveTracker', { tracker: { name: 'Cycle Test', category: 'Health', timing: 'days', cycle: true, fields: [] } }));
assert(r.ok && r.data.cycle === true, 'cycle tracker saved');
assert((await call('list')).data.trackers.find(t => t.name === 'Cycle Test').cycle === true, 'cycle read back');
r = (await call('saveTracker', { tracker: { name: 'Not A Cycle', category: 'Health', timing: 'moment', cycle: true, fields: [{ name: '', unit: 'x' }] } }));
assert(r.ok && r.data.cycle === false, 'cycle ignored for non-day trackers');
(await call('addSampleData'));
const cycleList = (await call('list')).data;
assert(cycleList.trackers.find(t => t.name === 'Period').cycle === true, 'sample Period is a cycle');
assert(['Cramps', 'Bloating', 'Mood'].every(n => cycleList.entries.some(e => e.tracker === n)), 'sample symptoms logged');
assert(cycleList.categories.some(c => c.name === 'Cycle'), 'sample Cycle category');
(await call('removeSampleData'));

// Feelings check-ins: several feelings (with intensity) in one entry
r = (await call('saveTracker', { tracker: { name: 'Check-in', category: 'Health', timing: 'moment', feelings: true, fields: [{ name: 'Calm', unit: '1-5' }, { name: 'Anxious', unit: '1-5' }, { name: 'Coping', unit: '1-5' }] } }));
assert(r.ok && r.data.feelings === true, 'feelings tracker saved');
assert((await call('list')).data.trackers.find(t => t.name === 'Check-in').feelings === true, 'feelings read back');
r = (await call('addEntry', { entry: { date: '2026-09-24', tracker: 'Check-in', start: '2026-09-24T21:00', values: [{ field: 'Anxious', unit: '1-5', value: 4 }, { field: 'Coping', unit: '1-5', value: 2 }] } }));
assert(r.ok && r.data.values.length === 2, 'check-in with two values saved');
const checkin = (await call('list')).data.entries.find(e => e.id === r.data.id);
assert(checkin.values.map(v => `${v.field}:${v.value}`).join() === 'Anxious:4,Coping:2', 'check-in read back');
assert((await call('saveTracker', { tracker: { name: 'Days Feelings', category: 'Health', timing: 'days', feelings: true, fields: [] } })).data.feelings === false, 'day trackers cannot be check-ins');
(await call('addSampleData'));
const feelList = (await call('list')).data;
assert(feelList.trackers.find(t => t.name === 'Feelings').feelings, 'sample Feelings check-in tracker');
const sampleCheckins = feelList.entries.filter(e => e.tracker === 'Feelings');
assert(sampleCheckins.length > 30 && sampleCheckins.every(e => e.values.length >= 1), `sample check-ins (${sampleCheckins.length})`);
assert(sampleCheckins.some(e => e.values.length >= 3), 'some check-ins have several feelings');
(await call('removeSampleData'));

// What a missing day means
r = (await call('saveTracker', { tracker: { name: 'Migraine', category: 'Health', missing: 'zero', fields: [{ name: '', unit: '1-10' }] } }));
assert(r.ok && r.data.missing === 'zero', 'missing setting saved');
assert((await call('list')).data.trackers.find(t => t.name === 'Migraine').missing === 'zero', 'missing setting read back');
assert((await call('saveTracker', { tracker: { name: 'Bogus', category: 'Health', missing: 'maybe', fields: [{ name: '', unit: 'x' }] } })).data.missing === 'auto', 'unknown missing values fall back to auto');
(await call('addSampleData'));
const missingList = (await call('list')).data.trackers;
assert(missingList.find(t => t.name === 'Mood').missing === 'unknown' && missingList.find(t => t.name === 'Headache').missing === 'zero', 'sample trackers say what a missing day means');
(await call('removeSampleData'));

// Timeline color setting
r = (await call('saveTracker', { tracker: { name: 'Energy', category: 'Health', colors: 'higher-better', fields: [{ name: '', unit: '1-5' }] } }));
assert(r.ok && r.data.colors === 'higher-better', 'colors setting saved');
assert((await call('list')).data.trackers.find(t => t.name === 'Energy').colors === 'higher-better', 'colors setting read back');
assert((await call('saveTracker', { tracker: { name: 'Plain', category: 'Health', colors: 'rainbow', fields: [{ name: '', unit: 'x' }] } })).data.colors === 'amount', 'unknown colors fall back to amount');
(await call('addSampleData'));
assert((await call('list')).data.trackers.find(t => t.name === 'Mood').colors === 'higher-better', 'sample Mood colored as positive/negative');
(await call('removeSampleData'));

// Marks: user-drawn stretches of time
r = (await call('saveMark', { mark: { label: 'Exam week', start: '2026-09-20T08:00', end: '2026-09-24T18:00', color: '#f59e0b', lanes: [], notes: 'Finals' } }));
assert(r.ok && r.data.id && r.data.label === 'Exam week', 'mark saved');
const markId = r.data.id;
let markList = (await call('list')).data.marks;
assert(markList.some(m => m.id === markId && m.start === '2026-09-20T08:00' && m.end === '2026-09-24T18:00' && m.lanes.length === 0), 'mark read back');
r = (await call('saveMark', { mark: { id: markId, label: 'Exams', start: '2026-09-20T08:00', end: '2026-09-25T18:00', color: '#8b5cf6', lanes: ['Health'], notes: '' } }));
assert(r.ok, 'mark updated');
markList = (await call('list')).data.marks;
assert(markList.find(m => m.id === markId).label === 'Exams' && markList.find(m => m.id === markId).lanes.join() === 'Health', 'mark update read back');
assert(!(await call('saveMark', { mark: { label: '', start: '2026-09-20T08:00', end: '2026-09-21T08:00' } })).ok, 'mark needs a label');
assert(!(await call('saveMark', { mark: { label: 'x', start: '2026-09-21T08:00', end: '2026-09-20T08:00' } })).ok, 'mark end before start rejected');
assert((await call('deleteMark', { id: markId })).ok && !(await call('list')).data.marks.some(m => m.id === markId), 'mark deleted');
(await call('addSampleData'));
assert((await call('list')).data.marks.filter(m => m.label === 'Deadline crunch').length === 2, 'sample marks added');
(await call('removeSampleData'));
assert((await call('list')).data.marks.length === 0, 'sample marks removed');

// Feelings keep whether they're positive or negative
r = (await call('saveTracker', { tracker: { name: 'Check-in 2', category: 'Health', feelings: true, fields: [{ name: 'Hopeful', unit: '1-5', valence: 'positive' }, { name: 'Drained', unit: '1-5', valence: 'negative' }, { name: 'Odd', unit: '1-5', valence: 'sideways' }] } }));
assert(r.ok, 'check-in with valences saved');
const valenced = (await call('list')).data.trackers.find(t => t.name === 'Check-in 2').fields;
assert(valenced[0].valence === 'positive' && valenced[1].valence === 'negative' && !('valence' in valenced[2]), 'valences read back, invalid ones dropped');
(await call('addSampleData'));
const sampleFeelings = (await call('list')).data.trackers.find(t => t.name === 'Feelings');
assert(sampleFeelings.fields.find(f => f.name === 'Anxious').valence === 'negative' && sampleFeelings.fields.find(f => f.name === 'Calm').valence === 'positive', 'sample feelings have valences');
assert(!sampleFeelings.fields.some(f => f.name === 'Coping'), 'sample check-in has no coping rating');
(await call('removeSampleData'));

// ---- Editing an entry's values ----
(await call('saveTracker', { tracker: { name: 'Morning Run', category: 'Health', timing: 'span', fields: [{ name: 'Distance', unit: 'km' }, { name: 'Duration', unit: 'mins' }] } }));
r = (await call('addEntry', { entry: { date: '2026-09-22', tracker: 'Morning Run', start: '2026-09-22T07:00', end: '2026-09-22T07:30', notes: 'slow', values: [{ field: 'Distance', unit: 'km', value: 4 }, { field: 'Duration', unit: 'mins', value: 30 }] } }));
const editId = r.data.id;
const editCreated = r.data.created;
r = (await call('updateEntry', { id: editId, changes: { values: [{ field: 'Distance', unit: 'km', value: 6 }], notes: 'fast', date: '2026-09-23', start: '2026-09-23T07:00', end: '2026-09-23T07:40' } }));
assert(r.ok && r.data.id === editId && r.data.values.length === 1 && r.data.values[0].value === 6, 'entry values edited ' + (r.error || ''));
let edited = (await call('list')).data.entries.filter(e => e.id === editId);
assert(edited.length === 1 && edited[0].notes === 'fast' && edited[0].date === '2026-09-23' && edited[0].end === '2026-09-23T07:40' && edited[0].created === editCreated && edited[0].tracker === 'Morning Run', 'edited entry keeps its id, tracker and created time');
assert(!(await call('updateEntry', { id: editId, changes: { values: [] } })).ok, 'an entry needs at least one value');
assert(!(await call('updateEntry', { id: editId, changes: { values: [{ field: 'Distance', value: 'abc' }] } })).ok, 'edited values must be numbers');
assert((await call('list')).data.entries.filter(e => e.id === editId)[0].values[0].value === 6, 'a failed edit changes nothing');
(await call('deleteEntry', { id: editId }));

// ---- Quick logging (shortcuts and the widget) ----
nowValue = '2026-11-10T15:30';
const ask = async extra => { const r = await call('ask', extra); return r.ok ? { ok: true, ...r.data } : { ok: false, type: 'done', message: r.error }; };
const reply = (prev, answer) => ask({ state: prev.state, answer });
const entriesFor = async name => (await call('list')).data.entries.filter(e => e.tracker === name);
for (const t of (await call('list')).data.trackers) await call('deleteTracker', { name: t.name });
for (const t of [
  { name: 'Q Water', category: 'Health', timing: 'moment', tally: true, missing: 'unknown', fields: [{ name: '', unit: 'glasses' }] },
  { name: 'Q Sleep', category: 'Health', timing: 'span', missing: 'unknown', fields: [{ name: '', unit: 'hours' }] },
  { name: 'Q Mood', category: 'Health', timing: 'moment', missing: 'unknown', fields: [{ name: '', unit: '1-5' }] },
  { name: 'Q Feel', category: 'Health', timing: 'moment', feelings: true, fields: [{ name: 'Calm', unit: '1-5', valence: 'positive' }, { name: 'Anxious', unit: '1-5', valence: 'negative' }, { name: 'Sad', unit: '1-5', valence: 'negative' }] },
  { name: 'Q Period', category: 'Health', timing: 'days', cycle: true, fields: [] },
  { name: 'Q Run', category: 'Health', timing: 'span', missing: 'zero', fields: [{ name: 'Distance', unit: 'km' }, { name: 'Duration', unit: 'mins' }] },
]) assert((await call('saveTracker', { tracker: t })).ok, 'quick tracker saved: ' + t.name);

r = (await ask({ command: 'Nope +1' }));
assert(r.type === 'done' && /No tracker called/.test(r.message), 'unknown tracker explained');

// One-tap add to a daily total
r = (await ask({ command: 'Q Water +2' }));
assert(r.ok && r.type === 'done' && r.message === 'Q Water +2 glasses → 2 glasses today', 'tally command logs straight away: ' + r.message);
r = (await ask({ command: 'q water 1' }));
assert(r.message === 'Q Water +1 glass → 3 glasses today', 'tally adds up, name matched loosely: ' + r.message);
assert((await entriesFor('Q Water')).length === 2 && (await entriesFor('Q Water'))[1].start === '2026-11-10T15:30' && (await entriesFor('Q Water'))[1].date === '2026-11-10', 'tally entries stamped now');
r = (await ask({ command: 'Q Water' }));
assert(r.type === 'choose' && r.options.join() === '1,2,Other…', 'tally with no amount offers the usual amounts: ' + r.options.join());
r = (await reply(r, 'Other…'));
assert(r.type === 'number', 'other asks for a number');
r = (await reply(r, '4'));
assert(r.type === 'done' && /7 glasses today/.test(r.message), 'typed amount logged: ' + r.message);

// Undo
r = (await ask({ command: 'undo' }));
assert(r.type === 'choose' && r.options[0] === 'Remove: Q Water 4 glasses', 'undo names the last entry: ' + r.options[0]);
assert((await reply(r, 'Keep it')).message === 'Kept.' && (await entriesFor('Q Water')).length === 3, 'undo can be declined');
r = (await reply((await ask({ command: 'undo' })), 'Remove: Q Water 4 glasses'));
assert(r.message === 'Removed.' && (await entriesFor('Q Water')).length === 2, 'undo removes the last entry');

// Scales are one tap
r = (await ask({ command: 'Q Mood' }));
assert(r.type === 'choose' && r.options.join() === '1,2,3,4,5', 'scale offered as choices');
r = (await reply(r, '4'));
assert(r.message === 'Q Mood: 4 / 5' && (await entriesFor('Q Mood'))[0].values[0].value === 4, 'scale answer logged: ' + r.message);

// Feelings: pick several, then how strong each is
r = (await ask({ command: 'Q Feel' }));
assert(r.type === 'multi' && r.options.join() === '+ Calm,− Anxious,− Sad', 'feelings offered positive first: ' + r.options.join());
r = (await reply(r, '+ Calm\n− Anxious'));
assert(r.type === 'choose' && r.prompt === 'How strong: Calm?', 'asks the first intensity');
r = (await reply(r, '2'));
assert(r.prompt === 'How strong: Anxious?', 'asks the second intensity');
r = (await reply(r, '5 · strong'));
assert(r.type === 'done' && r.message === 'Checked in: Calm 2, Anxious 5', 'feelings logged: ' + r.message);
const feel = (await entriesFor('Q Feel'))[0];
assert(feel.values.length === 2 && feel.values[1].field === 'Anxious' && feel.values[1].value === 5 && feel.values[1].unit === '1-5', 'feelings entry has one value per feeling');
r = (await reply((await ask({ command: 'Q Feel' })), ['− Sad']));
assert(r.prompt === 'How strong: Sad?', 'a list answer works too');

// Time spans: the usual times, or "just finished" plus a length
(await call('addEntry', { entry: { date: '2026-11-09', tracker: 'Q Sleep', start: '2026-11-08T23:30', end: '2026-11-09T07:00', values: [{ field: '', unit: 'hours', value: 7.5 }] } }));
r = (await ask({ command: 'Q Sleep' }));
assert(r.type === 'choose' && r.options[0] === 'Usual: 11:30 PM – 7:00 AM (7h 30m)' && r.options[1] === 'Just finished', 'span offers the usual times: ' + r.options.join(' / '));
r = (await reply(r, r.options[0]));
let slept = (await entriesFor('Q Sleep')).find(e => e.date === '2026-11-10');
assert(r.type === 'done' && slept && slept.start === '2026-11-09T23:30' && slept.end === '2026-11-10T07:00' && slept.values[0].value === 7.5, 'usual span logged with its length: ' + r.message);
r = (await reply((await ask({ command: 'Q Run' })), 'Just finished'));
assert(r.type === 'number' && /how long\? \(minutes\)/.test(r.prompt), 'just finished asks how long: ' + r.prompt);
r = (await reply(r, '45'));
assert(r.type === 'number' && r.prompt === 'Q Run: Distance (km)', 'then asks for the value it cannot work out: ' + r.prompt);
r = (await reply(r, '6.5'));
const ran = (await entriesFor('Q Run'))[0];
assert(r.type === 'done' && ran.start === '2026-11-10T14:45' && ran.end === '2026-11-10T15:30' && ran.values.find(v => v.field === 'Duration').value === 45 && ran.values.find(v => v.field === 'Distance').value === 6.5, 'run logged with times and both values: ' + r.message);

// Day trackers
r = (await ask({ command: 'Q Period' }));
assert(r.type === 'choose' && r.options.join() === 'Started today,Started yesterday,Not now', 'day tracker offers to start');
r = (await reply(r, 'Started yesterday'));
assert(r.message === 'Q Period started yesterday.' && (await entriesFor('Q Period'))[0].start === '2026-11-09T00:00' && (await entriesFor('Q Period'))[0].end === '', 'episode started yesterday');
r = (await ask({ command: 'Q Period' }));
assert(r.prompt === 'Q Period: day 2' && r.options[0] === 'Ended today', 'ongoing episode shows its day');
assert((await ask({ command: 'Q Period start' })).message === 'Q Period is already going (day 2).', 'cannot start twice');
r = (await ask({ command: 'Q Period end' }));
assert(r.message === 'Q Period ended after 2 days.' && (await entriesFor('Q Period'))[0].end === '2026-11-11T00:00', 'episode ended today: ' + r.message);

// Today, for the widget
r = (await call('today'));
assert(r.ok && r.data.date === '2026-11-10' && r.data.time === '15:30', 'today has the date and time');
const todayOf = name => r.data.trackers.find(t => t.name === name);
assert(todayOf('Q Water').done && todayOf('Q Water').text === '3 glasses', 'today shows the daily total: ' + todayOf('Q Water').text);
assert(todayOf('Q Mood').text === '4 / 5' && todayOf('Q Feel').text === 'Calm 2, Anxious 5', 'today shows the latest values');
assert(r.data.pending.length === 0 && r.data.streak >= 1, 'nothing pending once everything is logged');
assert(r.data.cycle && r.data.cycle.name === 'Q Period' && r.data.cycle.day === 2, 'today has the cycle day');
assert(/Q Water: 3 glasses/.test((await ask({ command: 'today' })).message), 'today as text');

// The next day: a guided check-in through what's left
nowValue = '2026-11-11T21:00';
r = (await call('today'));
assert(r.data.pending.join() === 'Q Water,Q Sleep,Q Mood,Q Feel', 'everyday trackers are pending on a new day: ' + r.data.pending.join());
r = (await ask({ command: '' }));
assert(r.type === 'choose' && r.options[0] === 'Check in (4 left today)' && r.options.includes('Q Run') && r.options.includes('Undo last entry'), 'menu lists check-in, trackers and undo');
r = (await reply(r, r.options[0]));
assert(r.type === 'choose' && r.prompt === 'Q Water (glasses)' && r.options.includes('Skip'), 'check-in starts with the first pending tracker: ' + r.prompt);
r = (await reply(r, '2'));
assert(r.prompt === 'Q Sleep' && r.options.includes('Skip'), 'then the next: ' + r.prompt);
r = (await reply(r, 'Skip'));
assert(r.prompt === 'Q Mood', 'skipping moves on');
r = (await reply(r, '3'));
assert(r.type === 'multi' && r.options.includes('Skip'), 'then feelings');
r = (await reply(r, '+ Calm'));
r = (await reply(r, '4'));
assert(r.type === 'done' && r.message === 'Q Water +2 glasses → 2 glasses today\nQ Mood: 3 / 5\nChecked in: Calm 4', 'check-in ends with a summary: ' + JSON.stringify(r.message));
assert((await call('today')).data.pending.join() === 'Q Sleep', 'only the skipped tracker is still pending');
assert((await ask({ command: 'check-in' })).prompt === 'Q Sleep', 'check-in picks up what is left');
r = (await reply((await ask({ command: 'check-in' })), 'Skip'));
assert(r.type === 'done' && r.message === 'Nothing logged. Skipped for now.', 'skipping everything says so: ' + r.message);
r = (await reply((await ask({ command: 'menu' })), 'Today so far'));
assert(r.type === 'done' && /Still to log: Q Sleep/.test(r.message), 'menu can show today');

})().catch(err => { console.log('FAIL crashed:', err); process.exitCode = 1; });
