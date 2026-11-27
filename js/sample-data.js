// Realistic made-up data for trying the app: about 4 months of entries with patterns worth
// finding (headaches after low-water days, short nights or drinks the evening before, and so
// on). Used by "Add sample data" and by demo mode.
(function (root) {
function sameName(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

const SAMPLE_CATEGORIES = [
  { name: 'Health', color: '#10b981' },
  { name: 'Habit', color: '#8b5cf6' },
  { name: 'Time', color: '#f59e0b' },
  { name: 'Work', color: '#06b6d4' },
  { name: 'Cycle', color: '#ec4899' },
  { name: 'Mind', color: '#3b82f6' },
];

const SAMPLE_FEELINGS = ['Happy', 'Calm', 'Content', 'Grateful', 'Excited', 'Anxious', 'Stressed', 'Overwhelmed', 'Sad', 'Lonely', 'Irritable', 'Angry'];
const SAMPLE_NEGATIVE = ['Anxious', 'Stressed', 'Overwhelmed', 'Sad', 'Lonely', 'Irritable', 'Angry'];

const SAMPLE_TRACKERS = [
  { name: 'Sleep', category: 'Health', timing: 'span', missing: 'unknown', fields: [{ name: '', unit: 'hours' }] },
  { name: 'Water Intake', category: 'Health', timing: 'moment', tally: true, missing: 'unknown', fields: [{ name: '', unit: 'glasses' }] },
  { name: 'Headache', category: 'Health', timing: 'span', missing: 'zero', fields: [{ name: 'Severity', unit: '1-10' }, { name: 'Duration', unit: 'hours' }] },
  { name: 'Morning Run', category: 'Health', timing: 'span', missing: 'zero', fields: [{ name: 'Distance', unit: 'km' }, { name: 'Duration', unit: 'mins' }] },
  { name: 'Coffee', category: 'Habit', timing: 'moment', tally: true, missing: 'unknown', fields: [{ name: '', unit: 'cups' }] },
  { name: 'Alcohol', category: 'Habit', timing: 'moment', tally: true, missing: 'zero', fields: [{ name: '', unit: 'drinks' }] },
  { name: 'Meditation', category: 'Habit', timing: 'span', missing: 'zero', fields: [{ name: '', unit: 'mins' }] },
  { name: 'Reading', category: 'Habit', timing: 'span', missing: 'zero', fields: [{ name: '', unit: 'mins' }] },
  { name: 'Screen Time', category: 'Time', timing: 'moment', missing: 'unknown', fields: [{ name: '', unit: 'hours' }] },
  { name: 'Work Done', category: 'Work', timing: 'span', missing: 'unknown', fields: [{ name: '', unit: 'hours' }] },
  { name: 'Period', category: 'Cycle', timing: 'days', cycle: true, fields: [] },
  { name: 'Cramps', category: 'Cycle', timing: 'moment', missing: 'zero', fields: [{ name: 'Severity', unit: '1-5' }] },
  { name: 'Bloating', category: 'Cycle', timing: 'moment', missing: 'zero', fields: [{ name: 'Severity', unit: '1-5' }] },
  { name: 'Mood', category: 'Mind', timing: 'moment', missing: 'unknown', colors: 'higher-better', fields: [{ name: '', unit: '1-5' }] },
  {
    name: 'Feelings',
    category: 'Mind',
    timing: 'moment',
    feelings: true,
    fields: SAMPLE_FEELINGS.map(name => ({ name, unit: '1-5', valence: SAMPLE_NEGATIVE.includes(name) ? 'negative' : 'positive' })),
  },
  { name: 'Vacation', category: 'Time', timing: 'days', fields: [] },
];

// A few example marks: a busy work stretch, a move, and an evening out.
function buildSampleMarks(today) {
  const pad = n => String(n).padStart(2, '0');
  const day = (daysAgo, hour, minute = 0) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, hour, minute);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  return [
    { label: 'Deadline crunch', start: day(18, 8), end: day(13, 20), color: '#f59e0b', lanes: [], notes: 'Big project due Friday' },
    { label: 'Moving apartments', start: day(40, 9), end: day(38, 18), color: '#8b5cf6', lanes: [], notes: '' },
    { label: 'Deadline crunch', start: day(75, 8), end: day(71, 20), color: '#f59e0b', lanes: [], notes: 'Quarterly report' },
    { label: 'Late night out', start: day(9, 19), end: day(8, 1), color: '#ec4899', lanes: ['Habit', 'Mind'], notes: '' },
  ];
}

// Matches generated values to a tracker's own fields: by position for single-value
// trackers, otherwise by field name. Values with no matching field are dropped.
function fitSampleValues(fields, values) {
  if (fields.length === 1 && values.length === 1) {
    return [{ field: fields[0].name, unit: fields[0].unit || values[0].unit, value: values[0].value }];
  }
  return values
    .map(v => ({ v, f: fields.find(f => sameName(f.name, v.field)) }))
    .filter(x => x.f)
    .map(x => ({ field: x.f.name, unit: x.f.unit, value: x.v.value }));
}

// ~4 months of entries up to now (`today` is the current time), with patterns worth finding: headaches follow low
// water, short sleep, drinking the night before and long screen days; weekends differ
// from weekdays; coffee rises after short nights; water intake improves over time;
// plus a vacation week and a few forgotten days. Seeded, so it's the same every run.
function buildSampleEntries(today) {
  const makeRandom = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rand = makeRandom(20260924);
  // Headaches and times of day use their own streams so tuning them doesn't reshuffle everything else.
  const headacheRand = makeRandom(4242);
  const timeRand = makeRandom(777);
  const noise = sd => (rand() + rand() + rand() + rand() - 2) * sd * 1.73;
  const pick = list => list[Math.floor(rand() * list.length)];
  const roundTo = (v, step) => Math.round(v / step) * step;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const pad = n => String(n).padStart(2, '0');

  const DAYS = 120;
  const dateOf = i => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  // Periods: 4-6 days, starting every 26-30 days. Headaches are likelier on the first two days.
  const periodRand = makeRandom(1234);
  const periodDay = new Map(); // days-ago -> day number within the period
  const periods = [];
  for (let startI = DAYS - 1 - Math.floor(periodRand() * 20); startI >= 0; startI -= 26 + Math.floor(periodRand() * 5)) {
    const length = 4 + Math.floor(periodRand() * 3);
    periods.push({ startI, length });
    for (let day = 1; day <= length && startI - day + 1 >= 0; day++) periodDay.set(startI - day + 1, day);
  }
  // Cycle day for each day (1 = first day of a period), once the first period has started.
  const cycleDayOf = new Map();
  periods.forEach(({ startI }, n) => {
    const nextStartI = n + 1 < periods.length ? periods[n + 1].startI : -1;
    for (let i = startI; i > nextStartI; i--) cycleDayOf.set(i, startI - i + 1);
  });
  // Symptoms use their own random stream so they don't reshuffle everything else.
  const symptomRand = makeRandom(555);
  // Feelings check-ins, and the "lazy" stretches where most logging gets forgotten, too.
  const feelRand = makeRandom(9001);
  const lazyDays = i => (i >= 30 && i <= 37) || (i >= 85 && i <= 90);
  const headacheNotes = ['Behind the eyes', 'Took ibuprofen', 'Woke up with it', 'Tension, neck and shoulders', 'Light sensitive'];
  const entries = [];
  let prevAlcohol = 0;

  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const dow = d.getDay(); // 0 = Sunday
    const weekend = dow === 0 || dow === 6;
    const vacation = i >= 58 && i <= 64;
    const progress = (DAYS - 1 - i) / (DAYS - 1); // 0 at the start, 1 today
    // A time on this day, give or take up to `jitter` minutes, rounded to 5 minutes.
    const at = (hour, minute, jitter = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour,
      minute + roundTo((timeRand() - 0.5) * 2 * jitter, 5));
    const stamp = t => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
    // Moments have just a start; pass `minutes` for time spans.
    const add = (tracker, values, time, notes, minutes) => {
      const end = minutes ? new Date(time.getTime() + minutes * 60000) : null;
      if ((end || time) > today) return; // nothing later than right now
      if (lazyDays(i) && tracker !== 'Sleep' && feelRand() < 0.7) return; // forgot to log
      entries.push({
        date,
        tracker,
        values,
        notes: notes || '',
        start: stamp(time),
        end: end ? stamp(end) : '',
        created: (end || time).toISOString(),
      });
    };
    const one = (unit, value) => [{ field: '', unit, value }];

    // The day's underlying values, generated even when not logged so patterns stay consistent.
    const sleep = clamp(roundTo((weekend || vacation ? 7.9 : 6.9) - (prevAlcohol >= 3 ? 0.8 : 0) + noise(0.8), 0.25), 4.5, 9.5);
    const water = clamp(Math.round(4.8 + 2.5 * progress - (weekend ? 1 : 0) - (vacation ? 1 : 0) + noise(1.3)), 1, 12);
    const coffee = clamp(Math.round(1.4 + (7 - sleep) * 0.9 - (weekend ? 0.5 : 0) + noise(0.6)), 0, 5);
    const drinkChance = vacation ? 0.7 : dow === 5 || dow === 6 ? 0.6 : 0.1;
    const alcohol = rand() < drinkChance ? clamp(Math.round((dow === 5 || dow === 6 || vacation ? 2.3 : 1.2) + noise(0.9)), 1, 5) : 0;
    const working = !weekend && !vacation;
    const work = working ? clamp(roundTo(5.5 + rand() * 3.5 + (coffee >= 2 ? 0.5 : 0), 0.5), 2, 11) : 0;
    const screen = clamp(roundTo(working ? work + 1.5 + rand() * 3 : vacation ? 1 + rand() * 2 : 3 + rand() * 3, 0.5), 0.5, 14);

    const earlyPeriod = (periodDay.get(i) || 99) <= 3;
    const triggers = Math.min(4, (water <= 4 ? 2 : water <= 5 ? 1 : 0) + (sleep < 6.5 ? 1 : 0) + (prevAlcohol >= 2 ? 2 : 0) +
      (screen >= 10 ? 1 : 0) + (earlyPeriod ? 3 : 0));
    const headacheRisk = [0.01, 0.05, 0.4, 0.8, 0.9][triggers]; // triggers add up
    const headache = headacheRand() < headacheRisk;

    prevAlcohol = alcohol;

    // Forgotten days: nothing logged. On vacation, only sleep and sometimes water.
    if (i > 0 && rand() < 0.05) continue;

    // Sleep ends on this morning and started the evening before.
    const wake = weekend || vacation ? at(8, 45, 45) : at(7, 0, 25);
    const bedtime = new Date(wake.getTime() - sleep * 3600000);
    add('Sleep', one('hours', sleep), bedtime, sleep < 6 && rand() < 0.4 ? pick(['Woke up at 3am', 'Restless night', 'Late night']) : '', sleep * 60);

    // Cycle symptoms: cramps early in a period (and a little mid-cycle), bloating in the days
    // before one, and mood dipping before a period and lifting mid-cycle.
    const cycleDay = cycleDayOf.get(i);
    const severity = (lo, hi) => lo + Math.floor(symptomRand() * (hi - lo + 1));
    if (cycleDay) {
      const crampChance = cycleDay === 1 ? 0.8 : cycleDay === 2 ? 0.55 : cycleDay === 3 ? 0.2 : cycleDay === 14 ? 0.15 : 0.02;
      if (symptomRand() < crampChance) {
        add('Cramps', [{ field: 'Severity', unit: '1-5', value: cycleDay <= 2 ? severity(3, 5) : severity(1, 3) }], at(11, 0, 180));
      }
      const bloatChance = cycleDay >= 23 ? 0.45 : cycleDay <= 2 ? 0.3 : 0.04;
      if (symptomRand() < bloatChance) {
        add('Bloating', [{ field: 'Severity', unit: '1-5', value: severity(2, 4) }], at(18, 0, 120));
      }
    }
    let ran = false;
    let meditated = false;
    // An evening feelings check-in (on about half of days), shaped by how the day went.
    const checkIn = () => {
      if (feelRand() > (lazyDays(i) ? 0.1 : 0.55)) return;
      const premenstrual = Boolean(cycleDay && (cycleDay >= 24 || cycleDay === 1));
      const offDay = weekend || vacation;
      const stress = (working ? work / 9 : 0.1) + (sleep < 6.5 ? 0.3 : 0) + (coffee >= 3 ? 0.15 : 0) + (headache ? 0.3 : 0) + (premenstrual ? 0.2 : 0);
      const chance = {
        Anxious: 0.08 + stress * 0.35,
        Stressed: working ? 0.15 + work / 14 + (sleep < 6.5 ? 0.2 : 0) : 0.06,
        Overwhelmed: (work >= 9 ? 0.35 : 0.04) + (headache ? 0.15 : 0),
        Irritable: premenstrual ? 0.5 : sleep < 6.5 ? 0.22 : 0.06,
        Sad: premenstrual ? 0.3 : headache ? 0.15 : 0.05,
        Lonely: weekend && !vacation ? 0.12 : 0.03,
        Angry: 0.04,
        Calm: (offDay ? 0.45 : 0.14) + (meditated ? 0.25 : 0),
        Happy: (offDay ? 0.45 : 0.18) + (ran ? 0.2 : 0),
        Content: 0.25,
        Grateful: 0.12,
        Excited: vacation ? 0.4 : 0.05,
      };
      const unpleasant = SAMPLE_NEGATIVE;
      let felt = SAMPLE_FEELINGS.filter(f => feelRand() < chance[f]);
      if (!felt.length) felt = [stress > 0.8 ? 'Stressed' : 'Content'];
      const values = felt.map(f => ({
        field: f,
        unit: '1-5',
        value: clamp(Math.round(3 + (feelRand() - 0.5) * 2 + (unpleasant.includes(f) ? (stress - 0.6) * 1.5 : 0)), 1, 5),
      }));
      const notes = felt.includes('Overwhelmed') && feelRand() < 0.4 ? pick(['Too many deadlines', 'Long meetings', 'Took a walk, helped a bit'])
        : felt.includes('Calm') && meditated && feelRand() < 0.3 ? 'Meditation helped' : '';
      add('Feelings', values, at(21, 0, 50), notes);
    };
    if (symptomRand() < 0.7) {
      const premenstrual = cycleDay && (cycleDay >= 24 || cycleDay === 1);
      const midCycle = cycleDay && cycleDay >= 8 && cycleDay <= 14;
      const mood = clamp(Math.round(3.6 + (symptomRand() - 0.5) * 1.6 - (premenstrual ? 1 : 0) + (midCycle ? 0.5 : 0) - (headache ? 0.8 : 0)), 1, 5);
      add('Mood', one('1-5', mood), at(21, 30, 30));
    }
    // Water is logged glass by glass through the day (in 1-3 glass sips), coffee cup by cup.
    const logWater = () => {
      let left = water;
      let hour = 8.5 + timeRand() * 1.5;
      while (left > 0) {
        const glasses = Math.min(left, 1 + Math.floor(timeRand() * 3));
        add('Water Intake', one('glasses', glasses), at(Math.floor(hour), Math.round((hour % 1) * 60)));
        left -= glasses;
        hour = Math.min(21.5, hour + 1.5 + timeRand() * 3);
      }
    };
    if (vacation) {
      if (rand() < 0.5) logWater();
      if (alcohol) add('Alcohol', one('drinks', alcohol), at(20, 0, 60), rand() < 0.3 ? 'Vacation dinner' : '');
      if (rand() < 0.5) {
        const mins = 30 + Math.round(rand() * 60);
        add('Reading', one('mins', mins), at(15, 0, 60), rand() < 0.2 ? 'Beach read' : '', mins);
      }
      checkIn();
      continue;
    }

    if (rand() < 0.9) logWater();
    for (let cup = 0; cup < coffee; cup++) {
      const time = cup === 0
        ? new Date(wake.getTime() + (30 + roundTo(timeRand() * 30, 5)) * 60000)
        : at(10 + cup * 2, 0, 50);
      add('Coffee', one('cups', 1), time);
    }

    const runChance = (dow === 6 ? 0.6 : dow === 0 ? 0.4 : 0.3) * (sleep < 6.25 ? 0.4 : 1);
    if (rand() < runChance) {
      ran = true;
      const km = Math.round((weekend ? 5.5 + rand() * 4 : 3.5 + rand() * 3) * 10) / 10;
      const pace = 5.4 + rand();
      const mins = Math.round(km * pace);
      add('Morning Run', [
        { field: 'Distance', unit: 'km', value: km },
        { field: 'Duration', unit: 'mins', value: mins },
      ], weekend ? at(9, 30, 40) : new Date(wake.getTime() - 60 * 60000 + roundTo(timeRand() * 20, 5) * 60000),
      rand() < 0.2 ? pick(['Easy pace', 'Hill route', 'Felt great', 'Tired legs']) : '', mins);
    }

    const meditateChance = 0.65 - 0.3 * Math.sin(Math.PI * progress); // dips mid-period, then recovers
    if (rand() < meditateChance) {
      meditated = true;
      const mins = pick([5, 10, 10, 15, 20]);
      add('Meditation', one('mins', mins), new Date(wake.getTime() + 15 * 60000), '', mins);
    }

    if (working && rand() < 0.9) {
      const hours = headache ? Math.max(2, work - 1.5) : work;
      add('Work Done', one('hours', hours), at(9, 0, 40), rand() < 0.1 ? pick(['Deadline day', 'Lots of meetings', 'Deep work']) : '', hours * 60);
    }
    if (rand() < 0.75) add('Screen Time', one('hours', screen), at(22, 30, 20));
    if (alcohol) add('Alcohol', one('drinks', alcohol), at(19, 30, 60), rand() < 0.25 ? pick(['Dinner with friends', 'Birthday party', 'Wine with dinner']) : '');
    if (rand() < (weekend ? 0.6 : 0.35)) {
      const mins = 10 + Math.round(rand() * 50);
      add('Reading', one('mins', mins), weekend && timeRand() < 0.4 ? at(15, 0, 90) : at(22, 0, 30), rand() < 0.08 ? 'Finished a book' : '', mins);
    }

    if (headache) {
      const severity = clamp(Math.round(3 + triggers * 1.3 + (headacheRand() - 0.5) * 3), 1, 10);
      const hours = clamp(roundTo(1 + severity * 0.4 + (headacheRand() - 0.5) * 2, 0.5), 0.5, 10);
      add('Headache', [
        { field: 'Severity', unit: '1-10', value: severity },
        { field: 'Duration', unit: 'hours', value: hours },
      ], at(13, 0, 150), headacheRand() < 0.4 ? headacheNotes[Math.floor(headacheRand() * headacheNotes.length)] : '', hours * 60);
    }
    checkIn();
  }
  // Whole-day episodes: dates only, ending at the midnight after the last day (blank while ongoing).
  const episode = (tracker, startI, lastI, notes) => {
    const start = dateOf(startI);
    entries.push({
      date: start,
      tracker,
      values: [],
      notes: notes || '',
      start: `${start}T00:00`,
      end: lastI > 0 ? `${dateOf(lastI - 1)}T00:00` : '',
      created: new Date(today.getFullYear(), today.getMonth(), today.getDate() - startI, 8, 0).toISOString(),
    });
  };
  periods.forEach(({ startI, length }, n) => episode('Period', startI, startI - length + 1, n % 3 === 1 ? 'Cramps on day 1' : ''));
  episode('Vacation', 64, 58, 'Beach trip');
  return entries;
}

const api = { SAMPLE_CATEGORIES, SAMPLE_TRACKERS, buildSampleEntries, buildSampleMarks, fitSampleValues };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.TrackerSample = api;
})(typeof window !== 'undefined' ? window : globalThis);
