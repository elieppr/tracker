// Timeline tab: a scrollable hour-by-hour view with one lane per category, plus the
// day-by-day list view.

const HOUR_MS = 3600000;
const HOUR_WIDTHS = [6, 12, 24, 48, 96];   // px per hour at each zoom level
const MOMENT_MINUTES = 30;                  // how long a moment (no end time) is drawn
const HEADER_HEIGHT = 46;
const ROW_HEIGHT = 30;
const LANE_PADDING = 6;
const MIN_BLOCK_WIDTH = 6;

// Per-viewer preferences, remembered in this browser only.
let timelineView = storageGet('tracker_timelineView') === 'list' ? 'list' : 'hourly';
// Phones start one level further out so most of a day fits on screen.
const isNarrowScreen = window.matchMedia('(max-width: 600px)').matches;
const isTouchScreen = window.matchMedia('(hover: none)').matches;
let zoomLevel = clampZoom(Number(storageGet('tracker_timelineZoom') || (isNarrowScreen ? 1 : 2)));
let hiddenCategories = new Set(readJson(storageGet('tracker_hiddenCategories'), []));

let hourly = null;          // current layout, see buildHourlyLayout
let drawnRange = null;      // [left, right] px of the canvas currently drawn
let scrolledOnce = false;
let dragState = null;

function clampZoom(level) {
    return Number.isInteger(level) ? Math.min(HOUR_WIDTHS.length - 1, Math.max(0, level)) : 2;
}

function readJson(text, fallback) {
    try {
        return text ? JSON.parse(text) : fallback;
    } catch {
        return fallback;
    }
}

function setTimelineView(view) {
    timelineView = view;
    storageSet('tracker_timelineView', view);
    renderTimeline();
}

function renderTimeline() {
    document.querySelectorAll('#timeline .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.view === timelineView));
    document.getElementById('timeline-hourly').hidden = timelineView !== 'hourly';
    document.getElementById('timeline-list').hidden = timelineView !== 'list';
    document.getElementById('timeline-sub').textContent = timelineView === 'hourly'
        ? `Your days hour by hour. ${isTouchScreen ? 'Swipe sideways' : 'Drag or scroll sideways'} to move through time.`
        : "Everything you've logged, newest first.";
    if (timelineView === 'list') {
        renderTimelineFilters();
        renderTimelineList();
    } else {
        renderHourly();
    }
}

// ---- Entry times and colors ----

// Where an entry sits in time. Entries saved before times existed are placed at the time
// they were logged (if logged that day), otherwise at noon.
function entryTimes(e) {
    let start;
    let approximate = false;
    if (e.start) {
        start = parseLocalDateTime(e.start);
    } else {
        approximate = true;
        const created = e.created ? new Date(e.created) : null;
        start = created && !isNaN(created) && localDateString(created) === e.date
            ? created
            : new Date(parseLocalDate(e.date).getTime() + 12 * HOUR_MS);
    }
    // Ongoing day episodes run up to now.
    const episode = isEpisode(e);
    const end = e.end
        ? parseLocalDateTime(e.end)
        : episode
            ? new Date(Math.max(Date.now(), start.getTime() + MOMENT_MINUTES * 60000))
            : new Date(start.getTime() + MOMENT_MINUTES * 60000);
    return { start, end, moment: !e.end && !episode, approximate, episode };
}

function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a, b, amount) {
    const ca = hexToRgb(a);
    const cb = hexToRgb(b);
    return '#' + ca.map((c, i) => Math.round(c + (cb[i] - c) * amount).toString(16).padStart(2, '0')).join('');
}

function readableTextOn(hex) {
    const [r, g, b] = hexToRgb(hex).map(c => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1c1c1a' : '#ffffff';
}

// A block's color shows its value. Within a category it's one color from light (low) to dark
// (high), measured against that tracker's own range, so hours of sleep and glasses of water
// each use the full scale. Feelings check-ins, and trackers set to "positive vs negative" (like
// mood), use two colors instead: teal for positive, orange for negative, gray for mixed or
// neutral, deeper the stronger. Tracker names stay on the blocks, so color never has to say
// which tracker it is.
const POSITIVE_COLOR = '#0d9488';
const NEGATIVE_COLOR = '#e8590c';
const NEUTRAL_COLOR = '#a8a29e';

// [low, high] for scale units like "1-10".
function scaleBounds(unit) {
    const m = /^\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*$/.exec(unit || '');
    return m ? [Number(m[1]), Number(m[2])] : null;
}

// The value a block is colored by: the tracker's first value.
function primaryValue(tracker, e) {
    if (!tracker.fields.length) return null;
    const v = tracker.fields.length > 1 ? e.values.find(x => x.field === tracker.fields[0].name) : e.values[0];
    return v ? v.value : null;
}

// Per tracker, the range its values span (or the ends of its scale, like 1 to 10).
function valueRanges() {
    const ranges = new Map();
    trackers.forEach(t => {
        if (t.feelings || !t.fields.length) return;
        const bounds = scaleBounds(t.fields[0].unit);
        if (bounds) {
            ranges.set(t.name, bounds);
            return;
        }
        const values = entries.filter(e => e.tracker === t.name).map(e => primaryValue(t, e)).filter(v => v !== null);
        if (values.length) ranges.set(t.name, [Math.min(...values), Math.max(...values)]);
    });
    return ranges;
}

// -1 (strongly negative) to 1 (strongly positive).
function divergingColor(score) {
    const s = Math.max(-1, Math.min(1, score));
    return s >= 0 ? mixHex(NEUTRAL_COLOR, POSITIVE_COLOR, s) : mixHex(NEUTRAL_COLOR, NEGATIVE_COLOR, -s);
}

// A check-in's overall tone: pleasant feelings count up and unpleasant ones down, weighted by
// how strong they were, so "Anxious 4" is quite negative and "Anxious 3 + Calm 3" is neutral.
function checkInScore(e) {
    const tracker = trackers.find(t => t.name === e.tracker);
    const feelings = e.values.filter(v => v.field !== COPING_FIELD);
    if (!feelings.length) return 0;
    const net = feelings.reduce((sum, v) => sum + (isNegativeFeeling(tracker, v.field) ? -v.value : v.value), 0);
    return net / (5 * feelings.length);
}

function blockColor(e) {
    const tracker = trackers.find(t => t.name === e.tracker);
    const base = categoryColor(e.category);
    let fill = base;
    if (tracker && tracker.feelings) {
        fill = divergingColor(checkInScore(e));
    } else if (tracker && !isEpisode(e)) {
        const value = primaryValue(tracker, e);
        const range = hourly && hourly.ranges.get(tracker.name);
        if (value !== null && range) {
            const [low, high] = range;
            const share = Math.max(0, Math.min(1, high > low ? (value - low) / (high - low) : 0.5));
            if (tracker.colors === 'higher-better' || tracker.colors === 'lower-better') {
                fill = divergingColor((share - 0.5) * 2 * (tracker.colors === 'lower-better' ? -1 : 1));
            } else {
                fill = mixHex(mixHex(base, '#ffffff', 0.6), mixHex(base, '#000000', 0.35), share);
            }
        }
    }
    return { fill, text: readableTextOn(fill) };
}

// ---- Hourly view: layout ----

function laneNames() {
    const names = categories.map(c => c.name);
    entries.forEach(e => {
        if (e.category && !names.includes(e.category)) names.push(e.category);
    });
    return names;
}

// Positions every entry once per data/filter change: lanes are categories, and entries that
// overlap in time within a lane go on separate rows.
function buildHourlyLayout(viewWidth) {
    const hourWidth = HOUR_WIDTHS[zoomLevel];
    const visibleLanes = laneNames().filter(n => !hiddenCategories.has(n));
    const items = entries
        .filter(e => visibleLanes.includes(e.category))
        .map(e => ({ entry: e, ...entryTimes(e) }))
        .sort((a, b) => a.start - b.start);

    const now = new Date();
    const firstDay = parseLocalDate(localDateString(items.length ? new Date(Math.min(items[0].start, now - 6 * 24 * HOUR_MS)) : new Date(now - 6 * 24 * HOUR_MS)));
    // Leave room after now (or the latest entry) so "now" can sit well inside the view.
    const futureHours = Math.max(24, (viewWidth / hourWidth) * 0.5);
    const latest = Math.max(now.getTime() + futureHours * HOUR_MS, ...items.map(i => i.end.getTime()));
    const lastDay = parseLocalDate(addDays(localDateString(new Date(latest)), 1));
    const origin = firstDay.getTime();
    const hours = (lastDay.getTime() - origin) / HOUR_MS;

    let y = HEADER_HEIGHT;
    const lanes = visibleLanes.map(name => {
        const rowEnds = [];
        items.filter(i => i.entry.category === name && !i.episode).forEach(item => {
            let row = rowEnds.findIndex(end => end <= item.start.getTime());
            if (row === -1) {
                row = rowEnds.length;
                rowEnds.push(0);
            }
            rowEnds[row] = item.end.getTime();
            item.row = row;
        });
        const rows = Math.max(1, rowEnds.length);
        const lane = { name, color: categoryColor(name), y, height: rows * ROW_HEIGHT + LANE_PADDING * 2 };
        y += lane.height;
        return lane;
    });
    const laneByName = new Map(lanes.map(l => [l.name, l]));
    items.forEach(item => { item.lane = laneByName.get(item.entry.category); });

    const cycle = mainCycleTracker();
    return {
        cycle: cycle ? cycleCalendar(cycle.name) : null,
        hourWidth,
        origin,
        width: hours * hourWidth,
        height: y,
        lanes,
        items,
        ranges: valueRanges(),
        x: t => ((t instanceof Date ? t.getTime() : t) - origin) / HOUR_MS * hourWidth,
        timeAt: px => origin + (px / hourWidth) * HOUR_MS
    };
}

function renderHourly() {
    const tab = document.getElementById('timeline');
    if (!tab.classList.contains('active') || timelineView !== 'hourly') return;

    const scroller = document.getElementById('hourly-scroller');
    // Keep the same moment in the middle of the screen across re-layouts and zoom changes.
    const centerTime = hourly && scrolledOnce ? hourly.timeAt(scroller.scrollLeft + scroller.clientWidth / 2) : null;

    renderCategoryChips();
    hourly = buildHourlyLayout(scroller.clientWidth || 800);
    renderHourlyLegend();

    const canvas = document.getElementById('hourly-canvas');
    canvas.style.width = hourly.width + 'px';
    canvas.style.height = hourly.height + 'px';
    canvas.style.setProperty('--hour-width', hourly.hourWidth + 'px');
    canvas.classList.toggle('zoomed-out', hourly.hourWidth < 12);

    document.getElementById('hourly-labels').innerHTML = `<div class="lane-label-head" style="height: ${HEADER_HEIGHT}px"></div>` +
        hourly.lanes.map(l => `
            <div class="lane-label" style="height: ${l.height}px; --cat: ${l.color}">
                <span class="swatch" style="background: ${l.color}"></span>
                <span>${escapeHtml(l.name)}</span>
            </div>
        `).join('');

    document.getElementById('hourly-empty').hidden = hourly.items.length > 0;
    document.getElementById('hourly-zoom-out').disabled = zoomLevel === 0;
    document.getElementById('hourly-zoom-in').disabled = zoomLevel === HOUR_WIDTHS.length - 1;

    drawnRange = null;
    if (centerTime !== null) {
        scroller.scrollLeft = hourly.x(centerTime) - scroller.clientWidth / 2;
    } else {
        scroller.scrollLeft = hourly.x(Date.now()) - scroller.clientWidth * 0.7;
        scrolledOnce = true;
    }
    drawHourly(true);
}

// ---- Hourly view: drawing ----

function dayHeaderLabel(day) {
    const today = localDateString(new Date());
    const dateStr = localDateString(day);
    const text = day.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    if (dateStr === today) return `Today · ${text}`;
    if (dateStr === addDays(today, -1)) return `Yesterday · ${text}`;
    return text;
}

function hourLabelStep(hourWidth) {
    if (hourWidth >= 40) return 1;
    if (hourWidth >= 20) return 3;
    if (hourWidth >= 10) return 6;
    return 12;
}

// Only the part of the canvas near the screen is drawn, and redrawn as you scroll, so
// months of history stay fast.
function drawHourly(force) {
    if (!hourly) return;
    const scroller = document.getElementById('hourly-scroller');
    const view = scroller.clientWidth || 800;
    const left = scroller.scrollLeft;
    if (!force && drawnRange && left - view / 2 >= drawnRange[0] && left + view * 1.5 <= drawnRange[1]) return;

    const x0 = Math.max(0, left - view);
    const x1 = Math.min(hourly.width, left + view * 2);
    drawnRange = [x0, x1];
    const t0 = hourly.timeAt(x0);
    const t1 = hourly.timeAt(x1);
    const { x, hourWidth } = hourly;

    const parts = [];

    // Lane tints across the drawn range.
    hourly.lanes.forEach(l => {
        parts.push(`<div class="lane-bg" style="left: ${x0}px; width: ${x1 - x0}px; top: ${l.y}px; height: ${l.height}px; --cat: ${l.color}"></div>`);
    });

    // Days: weekend shading, midnight lines, day labels that stick to the left edge, hour labels.
    const step = hourLabelStep(hourWidth);
    for (let day = parseLocalDate(localDateString(new Date(t0))); day.getTime() < t1; day = parseLocalDate(addDays(localDateString(day), 1))) {
        const dx = x(day);
        const next = parseLocalDate(addDays(localDateString(day), 1));
        const dayWidth = x(next) - dx;
        const weekend = day.getDay() === 0 || day.getDay() === 6;
        const dateStr = localDateString(day);
        // Cycle days for today and earlier only; future ones would just be a guess.
        const cycleDay = hourly.cycle && dateStr <= localDateString(new Date()) ? hourly.cycle.dayOf(dateStr) : null;
        const cycleHint = cycleDay
            ? `<span class="tl-cycle${hourly.cycle.inPeriod(dateStr) ? ' period' : ''}" title="${escapeHtml(hourly.cycle.name)} cycle day ${cycleDay}">C${cycleDay}</span>`
            : '';
        parts.push(`
            <div class="tl-day${weekend ? ' weekend' : ''}" style="left: ${dx}px; width: ${dayWidth}px">
                <span class="tl-day-label">${dayHeaderLabel(day)}${cycleHint}</span>
            </div>
        `);
        for (let h = step; h < 24; h += step) {
            const hx = x(day.getTime() + h * HOUR_MS);
            const label = new Date(day.getTime() + h * HOUR_MS).toLocaleTimeString('en-US', { hour: 'numeric' }).replace(' ', '').toLowerCase();
            parts.push(`<span class="tl-hour-label" style="left: ${hx}px">${label}</span>`);
        }
    }

    // Entries.
    hourly.items.forEach((item, index) => {
        if (item.end.getTime() < t0 || item.start.getTime() > t1) return;
        const e = item.entry;
        const color = blockColor(e);
        if (item.episode) {
            // Day episodes are a quiet backdrop: a faint tint across the lane with a thin line
            // along the bottom, so the day's other entries stay in front. Each day is its own
            // section, labeled with its day number ("Period · Day 1", "Day 2", ...).
            episodeDates(e).forEach((date, i) => {
                const dayStart = parseLocalDate(date).getTime();
                const from = Math.max(dayStart, item.start.getTime());
                const to = Math.min(dayStart + 24 * HOUR_MS, item.end.getTime());
                if (to <= from || to < t0 || from > t1) return;
                const dx = x(from);
                const label = i === 0 ? `${e.tracker} · Day 1` : `Day ${i + 1}`;
                parts.push(`
                    <div class="tl-episode" data-item="${index}" data-day="${i + 1}" data-date="${date}" role="button" tabindex="0"
                        style="left: ${dx}px; width: ${Math.max(MIN_BLOCK_WIDTH, x(to) - dx)}px; top: ${item.lane.y}px; height: ${item.lane.height}px; --ep: ${color.fill}"
                        aria-label="${escapeHtml(`${e.tracker} day ${i + 1}, ${shortDate(date)}`)}">
                        <span class="tl-episode-label">${escapeHtml(label)}</span>
                    </div>
                `);
            });
            return;
        }
        const bx = x(item.start);
        const width = Math.max(MIN_BLOCK_WIDTH, x(item.end) - bx - 2);
        const top = item.lane.y + LANE_PADDING + item.row * ROW_HEIGHT;
        const valueText = isCheckIn(e)
            ? e.values.filter(v => v.field !== COPING_FIELD).map(v => `${v.field} ${formatNumber(v.value)}`).join(' · ')
            : formatValues(e.values);
        // The label sticks to the left edge of the view, so long spans that started off-screen
        // stay readable.
        const label = width > 46
            ? `<span class="blk-label"><span class="blk-name">${escapeHtml(e.tracker)}</span>${width > 110 ? `<span class="blk-value">${escapeHtml(valueText)}</span>` : ''}</span>`
            : '';
        parts.push(`
            <button type="button" class="tl-block${item.moment ? ' moment' : ''}${item.approximate ? ' approximate' : ''}"
                style="left: ${bx}px; top: ${top}px; width: ${width}px; height: ${ROW_HEIGHT - 4}px; background-color: ${color.fill}; color: ${color.text}"
                data-item="${index}" aria-label="${escapeHtml(`${e.tracker}, ${valueText}`)}">${label}</button>
        `);
    });

    // Marks you've drawn: translucent rectangles behind the entries, with a clickable label.
    marks.forEach(mark => {
        const box = markBox(mark);
        if (!box || box.right < x0 || box.left > x1) return;
        parts.push(markHtml(mark, box));
    });
    if (markDraft) parts.push(markPreviewHtml());

    // Now line.
    const nowX = x(Date.now());
    if (nowX >= x0 && nowX <= x1) {
        parts.push(`<div class="tl-now" style="left: ${nowX}px; height: ${hourly.height - 30}px"><span>now</span></div>`);
    }

    document.getElementById('hourly-canvas').innerHTML = parts.join('');
}

function renderCategoryChips() {
    document.getElementById('hourly-chips').innerHTML = laneNames().map(name => {
        const on = !hiddenCategories.has(name);
        return `
            <button type="button" class="cat-chip${on ? ' on' : ''}" style="--cat: ${categoryColor(name)}"
                data-name="${escapeHtml(name)}" aria-pressed="${on}" onclick="toggleTimelineCategory(this.dataset.name)">
                <span class="cat-chip-dot"></span>${escapeHtml(name)}
            </button>
        `;
    }).join('');
}

// Explains the color scales: light to dark per category, and negative to positive for
// feelings and mood-like trackers.
function renderHourlyLegend() {
    const shown = new Set(hourly.lanes.map(l => l.name));
    const byAmount = t => !t.feelings && t.timing !== 'days' && t.fields.length && (t.colors || 'amount') === 'amount';
    const byTone = t => t.feelings || (t.timing !== 'days' && ['higher-better', 'lower-better'].includes(t.colors));
    const ramps = hourly.lanes
        .filter(lane => trackers.some(t => t.category === lane.name && byAmount(t)))
        .map(lane => {
            const base = lane.color;
            return `<span class="legend-key"><span class="key-ramp" style="background: linear-gradient(90deg, ${mixHex(base, '#ffffff', 0.6)}, ${mixHex(base, '#000000', 0.35)})"></span>${escapeHtml(lane.name)}</span>`;
        });
    const tone = trackers.some(t => shown.has(t.category) && byTone(t))
        ? `<span class="legend-key"><span class="key-ramp" style="background: linear-gradient(90deg, ${NEGATIVE_COLOR}, ${NEUTRAL_COLOR}, ${POSITIVE_COLOR})"></span>Negative → positive (feelings, mood)</span>`
        : '';
    document.getElementById('hourly-legend').innerHTML = ramps.length || tone
        ? `${ramps.length ? `<div class="legend-group"><span class="legend-caption">Less → more:</span>${ramps.join('')}</div>` : ''}${tone ? `<div class="legend-group">${tone}</div>` : ''}`
        : '';
}

function toggleTimelineCategory(name) {
    if (hiddenCategories.has(name)) hiddenCategories.delete(name);
    else hiddenCategories.add(name);
    storageSet('tracker_hiddenCategories', JSON.stringify([...hiddenCategories]));
    renderHourly();
}

function zoomTimeline(delta) {
    const level = clampZoom(zoomLevel + delta);
    if (level === zoomLevel) return;
    zoomLevel = level;
    storageSet('tracker_timelineZoom', String(zoomLevel));
    renderHourly();
}

function shiftTimeline(days) {
    const scroller = document.getElementById('hourly-scroller');
    scroller.scrollBy({ left: days * 24 * HOUR_WIDTHS[zoomLevel], behavior: 'smooth' });
}

function scrollTimelineToNow() {
    const scroller = document.getElementById('hourly-scroller');
    scroller.scrollTo({ left: hourly.x(Date.now()) - scroller.clientWidth * 0.7, behavior: 'smooth' });
}

// ---- Hourly view: hover, click and drag ----

// `day` is set for one day of an episode: { number, date }.
function entryTip(item, day) {
    const e = item.entry;
    if (item.episode && day) {
        return {
            title: `${e.tracker} · Day ${day.number}`,
            rows: [
                { color: blockColor(e).fill, value: parseLocalDate(day.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }), label: '' },
                { value: '', label: e.end ? `${formatEntryTime(e)}` : `Started ${shortDate(episodeFirstDay(e))}, still going` },
                ...(e.notes ? [{ value: '', label: e.notes }] : [])
            ]
        };
    }
    const color = blockColor(e);
    const when = e.start
        ? formatEntryTime(e)
        : `${formatTime(item.start)} (time not recorded)`;
    return {
        title: `${e.tracker} · ${e.category}`,
        rows: [
            { color: color.fill, value: when, label: '' },
            ...e.values.map(v => ({ value: formatValue(v.value, v.unit), label: v.field })),
            ...(e.notes ? [{ value: '', label: e.notes }] : []),
            ...(cycleDayLabel(e) ? [{ value: '', label: cycleDayLabel(e) }] : [])
        ]
    };
}

// "Cycle day 14" for entries logged while a cycle is being tracked (not for the cycle itself).
function cycleDayLabel(e) {
    const cycle = mainCycleTracker();
    if (!cycle || e.tracker === cycle.name) return '';
    const day = cycleCalendar(cycle.name).dayOf(e.date);
    return day ? `${cycle.name} cycle day ${day}` : '';
}

function openEntryDialog(item) {
    const e = item.entry;
    const color = blockColor(e);
    const day = parseLocalDate(e.date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    document.getElementById('entry-dialog-body').innerHTML = `
        <div class="entry-detail-head">
            <span class="entry-detail-swatch" style="background: ${color.fill}"></span>
            <h2>${escapeHtml(e.tracker)}</h2>
            ${categoryBadge(e.category)}
        </div>
        <p class="entry-detail-when">${item.episode ? escapeHtml(formatEntryTime(e)) : `${escapeHtml(day)}${e.start ? ` · ${escapeHtml(formatEntryTime(e))}` : ' · time not recorded'}`}</p>
        <div class="tl-values">${e.values.map(v => `
            <span class="value-chip">${v.field ? `<span class="value-label">${escapeHtml(v.field)}</span> ` : ''}${escapeHtml(formatValue(v.value, v.unit))}</span>
        `).join('')}</div>
        ${e.notes ? `<p class="tl-notes">${escapeHtml(e.notes)}</p>` : ''}
        ${cycleDayLabel(e) ? `<p class="entry-detail-cycle">${escapeHtml(cycleDayLabel(e))}</p>` : ''}
    `;
    const dialog = document.getElementById('entry-dialog');
    dialog.querySelector('.dialog-message').innerHTML = '';
    editingEntry = e.id;
    showEntryEdit(false);
    document.getElementById('entry-dialog-edit').onclick = () => showEntryEdit(true);
    document.getElementById('entry-dialog-delete').onclick = event =>
        deleteEntry(e.id, event.currentTarget, 'Deleting…', () => closeDialog('entry-dialog'));
    // Ongoing day episodes can be ended from here.
    const endButton = document.getElementById('entry-dialog-end');
    endButton.hidden = !(item.episode && !e.end);
    endButton.onclick = event => endEpisode(e.id, localDateString(new Date()), event.currentTarget, () => closeDialog('entry-dialog'));
    if (!dialog.open) dialog.showModal();
}

// ---- Editing an entry ----

let editingEntry = null; // id of the entry open in the entry dialog

// The values to show when editing: one per value the tracker records (filled in where the
// entry has it), plus any the entry has that the tracker no longer does.
function entryEditRows(e, tracker) {
    const rows = [];
    const used = new Set();
    (tracker ? tracker.fields : []).forEach(f => {
        if (tracker.feelings && f.name === COPING_FIELD) return;
        const v = tracker.fields.length === 1 ? e.values[0] : e.values.find(x => x.field === f.name);
        if (v) used.add(v);
        rows.push({ field: f.name, unit: f.unit, value: v ? v.value : '' });
    });
    e.values.forEach(v => {
        if (!used.has(v) && v.field !== COPING_FIELD) rows.push({ field: v.field, unit: v.unit, value: v.value });
    });
    return rows;
}

// Switches the entry dialog between showing the entry and editing it.
function showEntryEdit(on) {
    const e = entries.find(x => x.id === editingEntry);
    on = Boolean(on && e);
    document.getElementById('entry-dialog-body').hidden = on;
    document.getElementById('entry-dialog-actions').hidden = on;
    document.getElementById('entry-edit-form').hidden = !on;
    if (!on) return;

    const tracker = trackers.find(t => t.name === e.tracker);
    const checkIn = Boolean(tracker && tracker.feelings);
    const rows = entryEditRows(e, tracker);
    const valueInputs = rows.map(r => `
        <div class="form-group">
            <label>${escapeHtml(checkIn ? r.field : capitalize(fieldLabel({ name: r.field, unit: r.unit }) || 'Value'))}</label>
            <input type="number" step="any" inputmode="decimal" class="edit-value" data-field="${escapeHtml(r.field)}" data-unit="${escapeHtml(r.unit)}"
                value="${r.value}" ${checkIn ? 'min="1" max="5" placeholder="–"' : ''}>
        </div>`).join('');

    let when;
    if (isEpisode(e)) {
        when = `
            <div class="form-row">
                <div class="form-group"><label for="edit-first">First day</label><input id="edit-first" type="date" value="${episodeFirstDay(e)}"></div>
                <div class="form-group"><label for="edit-last">Last day</label><input id="edit-last" type="date" value="${episodeLastDay(e) || ''}"></div>
            </div>
            <p class="hint episode-hint">Leave the last day empty if it's still going.</p>`;
    } else if (e.end) {
        when = `
            <div class="form-row">
                <div class="form-group"><label for="edit-start">Start</label><input id="edit-start" type="datetime-local" value="${escapeHtml(e.start)}"></div>
                <div class="form-group"><label for="edit-end">End</label><input id="edit-end" type="datetime-local" value="${escapeHtml(e.end)}"></div>
            </div>`;
    } else {
        when = `
            <div class="form-row">
                <div class="form-group"><label for="edit-date">Date</label><input id="edit-date" type="date" value="${escapeHtml(e.date)}"></div>
                <div class="form-group"><label for="edit-time">Time</label><input id="edit-time" type="time" value="${e.start ? escapeHtml(e.start.slice(11, 16)) : ''}"></div>
            </div>`;
    }

    document.getElementById('entry-edit-body').innerHTML = `
        <h2>Edit ${escapeHtml(e.tracker)}</h2>
        ${checkIn ? '<p class="hint edit-hint">How strong each feeling was, 1 (mild) to 5 (strong). Empty the ones you didn\'t feel.</p>' : ''}
        <div class="form-row${checkIn ? ' edit-feelings' : ''}">${valueInputs}</div>
        ${when}
        <div class="form-group">
            <label for="edit-notes">Notes</label>
            <input id="edit-notes" type="text" value="${escapeHtml(e.notes)}" placeholder="Optional">
        </div>`;
}

function handleSaveEntryEdit(event) {
    event.preventDefault();
    const e = entries.find(x => x.id === editingEntry);
    if (!e) return;
    const value = id => document.getElementById(id).value;

    const values = [...document.querySelectorAll('#entry-edit-body .edit-value')]
        .filter(input => input.value.trim() !== '')
        .map(input => ({ field: input.dataset.field, unit: input.dataset.unit, value: Number(input.value) }));
    const changes = { values, notes: value('edit-notes').trim() };

    if (isEpisode(e)) {
        const first = value('edit-first');
        const last = value('edit-last');
        if (!first) return showError('Please pick the first day');
        if (last && last < first) return showError("The last day can't be before the first");
        Object.assign(changes, { date: first, start: `${first}T00:00`, end: last ? `${addDays(last, 1)}T00:00` : '' });
    } else if (e.end) {
        const start = value('edit-start');
        const end = value('edit-end');
        if (!start || !end) return showError('Enter a start and an end time');
        if (end <= start) return showError('The end has to be after the start');
        Object.assign(changes, { date: end.slice(0, 10), start: start.slice(0, 16), end: end.slice(0, 16) });
        if (!values.length) return showError('Please enter a value');
    } else {
        const date = value('edit-date');
        const time = value('edit-time');
        if (!date) return showError('Please pick a date');
        if (!values.length) return showError('Please enter a value');
        Object.assign(changes, { date, start: time ? `${date}T${time.slice(0, 5)}` : '' });
    }

    runAction(submitButton(event), 'Saving…', async () => {
        const updated = await api('updateEntry', { id: e.id, changes });
        entries = entries.map(x => (x.id === e.id ? updated : x));
        sortEntries();
        closeDialog('entry-dialog');
        renderAll();
        showSuccess(`✓ Updated ${updated.tracker}`);
    });
}

(function setUpHourlyInteractions() {
    const scroller = document.getElementById('hourly-scroller');
    const canvas = document.getElementById('hourly-canvas');
    const itemFor = target => {
        const el = target.closest('[data-item]');
        return el && hourly ? hourly.items[el.dataset.item] : null;
    };

    scroller.addEventListener('scroll', () => requestAnimationFrame(() => drawHourly(false)), { passive: true });

    // For one day of an episode, which day it is.
    const dayFor = target => {
        const el = target.closest('[data-day]');
        return el ? { number: Number(el.dataset.day), date: el.dataset.date } : null;
    };
    canvas.addEventListener('pointermove', event => {
        if (dragState && dragState.moved) return;
        const markEl = event.target.closest('.tl-mark-label');
        if (markEl && !markDraft) {
            const mark = marks.find(m => m.id === markEl.dataset.mark);
            if (mark) showTipAt(markTip(mark), event.clientX, event.clientY);
            return;
        }
        const item = itemFor(event.target);
        if (item) showTipAt(entryTip(item, dayFor(event.target)), event.clientX, event.clientY);
        else hideTip();
    });
    canvas.addEventListener('pointerleave', hideTip);
    canvas.addEventListener('focusin', event => {
        const item = itemFor(event.target);
        if (!item) return;
        const rect = event.target.getBoundingClientRect();
        showTipAt(entryTip(item, dayFor(event.target)), rect.left, rect.bottom);
    });
    canvas.addEventListener('focusout', hideTip);
    canvas.addEventListener('keydown', event => {
        // Episode bands aren't buttons, so open them with Enter/Space here.
        if ((event.key === 'Enter' || event.key === ' ') && event.target.classList.contains('tl-episode')) {
            event.preventDefault();
            const item = itemFor(event.target);
            if (item) openEntryDialog(item);
        }
    });
    canvas.addEventListener('click', event => {
        if (dragState && dragState.moved) return; // the click ended a drag
        const markEl = event.target.closest('.tl-mark-label');
        if (markEl) {
            const mark = marks.find(m => m.id === markEl.dataset.mark);
            hideTip();
            if (mark) openMarkDialog(mark);
            return;
        }
        if (markMode) return;
        const item = itemFor(event.target);
        if (item) {
            hideTip();
            openEntryDialog(item);
        }
    });

    // Drag with the mouse to move through time (touch and trackpads scroll natively).
    scroller.addEventListener('pointerdown', event => {
        if (markMode || event.pointerType !== 'mouse' || event.button !== 0) return;
        dragState = { x: event.clientX, left: scroller.scrollLeft, moved: false };
    });
    window.addEventListener('pointermove', event => {
        if (!dragState) return;
        const dx = event.clientX - dragState.x;
        if (Math.abs(dx) > 4) {
            dragState.moved = true;
            scroller.classList.add('dragging');
            hideTip();
        }
        if (dragState.moved) scroller.scrollLeft = dragState.left - dx;
    });
    window.addEventListener('pointerup', () => {
        if (!dragState) return;
        scroller.classList.remove('dragging');
        // Let the click handler see that this was a drag, then reset.
        setTimeout(() => { dragState = null; }, 0);
    });

    // While marking: drag to draw a rectangle (mouse, pen or finger).
    const canvasPoint = event => {
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    canvas.addEventListener('pointerdown', event => {
        if (!markMode || event.button > 0 || event.target.closest('.tl-mark-label')) return;
        event.preventDefault();
        canvas.setPointerCapture(event.pointerId);
        const p = canvasPoint(event);
        markDraft = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        hideTip();
        updateMarkPreview();
    });
    canvas.addEventListener('pointermove', event => {
        if (!markDraft || markDraft.done) return;
        const p = canvasPoint(event);
        markDraft.x1 = p.x;
        markDraft.y1 = p.y;
        updateMarkPreview();
    });
    const finishDraft = () => {
        if (!markDraft || markDraft.done) return;
        if (Math.abs(markDraft.x1 - markDraft.x0) < 6) {
            markDraft = null;
            updateMarkPreview();
            return;
        }
        markDraft.done = true;
        const range = draftRange();
        openMarkDialog({ start: toLocalDateTime(range.start), end: toLocalDateTime(range.end), lanes: range.lanes });
    };
    canvas.addEventListener('pointerup', finishDraft);
    canvas.addEventListener('pointercancel', () => {
        markDraft = null;
        updateMarkPreview();
    });
    document.getElementById('mark-dialog').addEventListener('close', () => {
        markDraft = null;
        updateMarkPreview();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && markMode && !document.querySelector('dialog[open]')) toggleMarkMode(false);
    });

    let resizeTimer;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => drawHourly(true), 150);
    });
})();

// ---- List view ----

function renderTimelineFilters() {
    const catSelect = document.getElementById('filter-category');
    const trkSelect = document.getElementById('filter-tracker');
    const selectedCat = catSelect.value;
    const selectedTrk = trkSelect.value;

    // Include names only found on old entries (e.g. deleted trackers) so they stay filterable.
    const catNames = [...new Set([...categories.map(c => c.name), ...entries.map(e => e.category)])].filter(Boolean);
    const trkNames = [...new Set([...trackers.map(t => t.name), ...entries.map(e => e.tracker)])].filter(Boolean);

    catSelect.innerHTML = '<option value="">All categories</option>' +
        catNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
    trkSelect.innerHTML = '<option value="">All trackers</option>' +
        trkNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');

    if (catNames.includes(selectedCat)) catSelect.value = selectedCat;
    if (trkNames.includes(selectedTrk)) trkSelect.value = selectedTrk;
}

function dayLabel(dateStr) {
    const date = parseLocalDate(dateStr);
    const today = new Date();
    const options = { weekday: 'short', month: 'short', day: 'numeric' };
    if (date.getFullYear() !== today.getFullYear()) options.year = 'numeric';
    const full = date.toLocaleDateString('en-US', options);

    const todayStr = localDateString(today);
    if (dateStr === todayStr) return { title: 'Today', sub: full };
    if (dateStr === addDays(todayStr, -1)) return { title: 'Yesterday', sub: full };
    return { title: full, sub: '' };
}

function renderTimelineList() {
    const container = document.getElementById('timeline-container');
    const cat = document.getElementById('filter-category').value;
    const trk = document.getElementById('filter-tracker').value;
    const visible = entries
        .filter(e => (!cat || e.category === cat) && (!trk || e.tracker === trk))
        .map(e => ({ e, t: entryTimes(e).start.getTime() }))
        .sort((a, b) => b.e.date.localeCompare(a.e.date) || b.t - a.t)
        .map(x => x.e);

    if (visible.length === 0) {
        container.innerHTML = `<div class="empty-state">${entries.length ? 'No entries match these filters.' : 'No entries yet. Add one in the Overview tab!'}</div>`;
        return;
    }

    const days = [];
    visible.forEach(e => {
        const last = days[days.length - 1];
        if (last && last.date === e.date) last.entries.push(e);
        else days.push({ date: e.date, entries: [e] });
    });

    container.innerHTML = days.map(day => {
        const label = dayLabel(day.date);
        return `
            <section class="day">
                <div class="day-header">
                    <span class="day-title">${label.title}</span>
                    <span class="day-date">${label.sub}</span>
                    <span class="day-count">${plural(day.entries.length, 'entry', 'entries')}</span>
                </div>
                <div class="day-entries">
                    ${day.entries.map(renderTimelineEntry).join('')}
                </div>
            </section>
        `;
    }).join('');
}

function renderTimelineEntry(e) {
    const chips = e.values.map(v => `
        <span class="value-chip">${v.field ? `<span class="value-label">${escapeHtml(v.field)}</span> ` : ''}${escapeHtml(formatValue(v.value, v.unit))}</span>
    `).join('');

    return `
        <div class="tl-entry">
            <span class="tl-dot" style="background: ${categoryColor(e.category)}"></span>
            <div class="tl-body" role="button" tabindex="0" title="Open this entry" data-id="${escapeHtml(e.id)}" onclick="openEntry(this.dataset.id)"
                onkeydown="if (event.key === 'Enter') openEntry(this.dataset.id)">
                <div class="tl-top">
                    ${e.start ? `<span class="tl-time">${escapeHtml(formatEntryTime(e))}</span>` : ''}
                    <span class="tl-name">${escapeHtml(e.tracker)}</span>
                    ${categoryBadge(e.category)}
                </div>
                <div class="tl-values">${chips}</div>
                ${e.notes ? `<div class="tl-notes">${escapeHtml(e.notes)}</div>` : ''}
            </div>
            <button type="button" class="icon-btn" title="Delete entry" data-id="${escapeHtml(e.id)}" onclick="deleteEntry(this.dataset.id, this)">×</button>
        </div>
    `;
}

// ---- Marks: stretches of time you mark yourself ----

const MARK_COLORS = ['#64748b', '#f59e0b', '#ef4444', '#8b5cf6', '#3b82f6', '#10b981', '#ec4899'];
let markMode = false;
let markDraft = null;       // the rectangle being drawn: { x0, y0, x1, y1 } in canvas pixels
let editingMark = null;     // id of the mark open in the dialog, null for a new one
let markLanes = new Set();  // categories the mark covers; empty means all
let markColor = MARK_COLORS[1];

function toggleMarkMode(on = !markMode) {
    markMode = on;
    const button = document.getElementById('mark-toggle');
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
    document.getElementById('mark-hint').hidden = !on;
    document.getElementById('hourly-canvas').classList.toggle('marking', on);
    document.getElementById('hourly-scroller').classList.toggle('marking', on);
    if (!on) {
        markDraft = null;
        updateMarkPreview();
    }
}

// Marks snap to steps that suit the zoom: 15 minutes when zoomed in, up to 3 hours zoomed out.
function markStepMinutes() {
    const hw = hourly.hourWidth;
    return hw >= 48 ? 15 : hw >= 24 ? 30 : hw >= 12 ? 60 : 180;
}

function snapTime(ms) {
    const step = markStepMinutes() * 60000;
    return hourly.origin + Math.round((ms - hourly.origin) / step) * step;
}

// The lanes a drag crossed; starting in the date row means all of them.
function lanesAcross(y0, y1) {
    if (Math.min(y0, y1) < HEADER_HEIGHT) return [];
    const top = Math.min(y0, y1);
    const bottom = Math.max(y0, y1);
    return hourly.lanes.filter(l => l.y + l.height > top && l.y < bottom).map(l => l.name);
}

function draftRange() {
    const d = markDraft;
    let start = snapTime(hourly.timeAt(Math.min(d.x0, d.x1)));
    let end = snapTime(hourly.timeAt(Math.max(d.x0, d.x1)));
    if (end <= start) end = start + markStepMinutes() * 60000;
    return { start: new Date(start), end: new Date(end), lanes: lanesAcross(d.y0, d.y1) };
}

// Where a mark sits on the canvas: its time span across the lanes it covers (all if none of
// its lanes are showing).
function markBox(mark, lanes = mark.lanes) {
    if (!hourly) return null;
    const left = hourly.x(parseLocalDateTime(mark.start));
    const right = hourly.x(parseLocalDateTime(mark.end));
    const covered = hourly.lanes.filter(l => lanes.includes(l.name));
    const top = covered.length ? Math.min(...covered.map(l => l.y)) : HEADER_HEIGHT;
    const bottom = covered.length ? Math.max(...covered.map(l => l.y + l.height)) : hourly.height;
    return { left, right, top, height: bottom - top };
}

function markHtml(mark, box) {
    return `
        <div class="tl-mark" style="left: ${box.left}px; width: ${Math.max(4, box.right - box.left)}px; top: ${box.top}px; height: ${box.height}px; --mk: ${mark.color}">
            <button type="button" class="tl-mark-label" data-mark="${escapeHtml(mark.id)}">${escapeHtml(mark.label)}</button>
        </div>
    `;
}

function markPreviewHtml() {
    const range = draftRange();
    const box = markBox({ start: toLocalDateTime(range.start), end: toLocalDateTime(range.end) }, range.lanes);
    const minutes = (range.end - range.start) / 60000;
    return `
        <div class="tl-mark preview" id="mark-preview" style="left: ${box.left}px; width: ${Math.max(4, box.right - box.left)}px; top: ${box.top}px; height: ${box.height}px; --mk: ${markColor}">
            <span class="tl-mark-label">${formatTime(range.start)} – ${formatTime(range.end)} · ${formatDuration(minutes)}</span>
        </div>
    `;
}

function updateMarkPreview() {
    const canvas = document.getElementById('hourly-canvas');
    const old = document.getElementById('mark-preview');
    if (old) old.remove();
    if (markDraft && hourly) canvas.insertAdjacentHTML('beforeend', markPreviewHtml());
}

function markTip(mark) {
    const start = parseLocalDateTime(mark.start);
    const end = parseLocalDateTime(mark.end);
    const sameDay = localDateString(start) === localDateString(end);
    const when = sameDay
        ? `${shortDate(localDateString(start))}, ${formatTime(start)} – ${formatTime(end)}`
        : `${shortDate(localDateString(start))} ${formatTime(start)} – ${shortDate(localDateString(end))} ${formatTime(end)}`;
    return {
        title: mark.label,
        rows: [
            { color: mark.color, value: when, label: '' },
            { value: '', label: mark.lanes.length ? mark.lanes.join(', ') : 'All categories' },
            ...(mark.notes ? [{ value: '', label: mark.notes }] : []),
            { value: '', label: 'Click to edit' }
        ]
    };
}

function openMarkDialog(mark) {
    editingMark = mark.id || null;
    document.getElementById('mark-dialog-title').textContent = mark.id ? 'Edit mark' : 'Mark this time';
    document.getElementById('mark-label').value = mark.label || '';
    document.getElementById('mark-labels').innerHTML = [...new Set(marks.map(m => m.label))]
        .map(l => `<option value="${escapeHtml(l)}"></option>`).join('');
    document.getElementById('mark-start').value = mark.start;
    document.getElementById('mark-end').value = mark.end;
    document.getElementById('mark-notes').value = mark.notes || '';
    markLanes = new Set(mark.lanes || []);
    markColor = mark.color || (marks.length ? marks[marks.length - 1].color : MARK_COLORS[1]);
    renderMarkChoices();
    document.getElementById('mark-delete').hidden = !mark.id;
    const dialog = document.getElementById('mark-dialog');
    dialog.querySelector('.dialog-message').innerHTML = '';
    dialog.showModal();
    if (!mark.id) document.getElementById('mark-label').focus();
}

function renderMarkChoices() {
    const lanes = laneNames();
    document.getElementById('mark-lanes').innerHTML = `
        <button type="button" class="chip-btn${markLanes.size ? '' : ' selected'}" style="--cat: var(--accent)" onclick="toggleMarkLane('')">All categories</button>
        ${lanes.map(name => `<button type="button" class="chip-btn${markLanes.has(name) ? ' selected' : ''}" style="--cat: ${categoryColor(name)}" data-name="${escapeHtml(name)}" onclick="toggleMarkLane(this.dataset.name)">${escapeHtml(name)}</button>`).join('')}
    `;
    document.getElementById('mark-colors').innerHTML = MARK_COLORS.map(c => `
        <button type="button" class="color-dot${c === markColor ? ' selected' : ''}" style="--dot: ${c}" aria-label="Color ${c}" aria-pressed="${c === markColor}" onclick="pickMarkColor('${c}')"></button>
    `).join('');
}

function toggleMarkLane(name) {
    if (!name) markLanes.clear();
    else if (markLanes.has(name)) markLanes.delete(name);
    else markLanes.add(name);
    renderMarkChoices();
}

function pickMarkColor(color) {
    markColor = color;
    renderMarkChoices();
}

function handleSaveMark(event) {
    event.preventDefault();
    const label = document.getElementById('mark-label').value.trim();
    const start = document.getElementById('mark-start').value;
    const end = document.getElementById('mark-end').value;
    if (!label) return showError('Give the mark a label');
    if (!start || !end) return showError('Pick when it starts and ends');
    if (end <= start) return showError('The end has to be after the start');
    const mark = { id: editingMark, label, start, end, color: markColor, lanes: [...markLanes], notes: document.getElementById('mark-notes').value.trim() };
    runAction(submitButton(event), 'Saving…', async () => {
        const saved = await api('saveMark', { mark });
        marks = editingMark ? marks.map(m => (m.id === editingMark ? saved : m)) : [...marks, saved];
        closeDialog('mark-dialog');
        renderAll();
        showSuccess(`✓ Marked "${label}"`);
    });
}

function deleteMark(button) {
    const mark = marks.find(m => m.id === editingMark);
    if (!mark || !confirm(`Delete the mark "${mark.label}"?`)) return;
    runAction(button, 'Deleting…', async () => {
        await api('deleteMark', { id: mark.id });
        marks = marks.filter(m => m.id !== mark.id);
        closeDialog('mark-dialog');
        renderAll();
        showSuccess('✓ Mark deleted');
    });
}
