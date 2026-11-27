// Manage tab: creating, editing and deleting trackers and categories.

// ---- Trackers ----

function openTrackerDialog(name) {
    if (!categories.length) {
        showError('Add a category first');
        return;
    }
    const tracker = trackers.find(t => t.name === name);
    editingTracker = tracker ? tracker.name : null;

    document.getElementById('tracker-dialog-title').textContent = tracker ? `Edit ${tracker.name}` : 'New Tracker';
    document.getElementById('tracker-name').value = tracker ? tracker.name : '';

    const select = document.getElementById('tracker-category');
    select.innerHTML = categories.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
    if (tracker && categories.some(c => c.name === tracker.category)) select.value = tracker.category;
    document.getElementById('tracker-timing').value = tracker ? tracker.timing : 'moment';
    document.getElementById('tracker-tally').checked = Boolean(tracker && tracker.tally);
    document.getElementById('tracker-cycle').checked = Boolean(tracker && tracker.cycle);
    document.getElementById('tracker-feelings').checked = Boolean(tracker && tracker.feelings);
    document.getElementById('tracker-missing').value = tracker ? tracker.missing || 'auto' : 'auto';
    document.getElementById('tracker-colors').value = tracker ? tracker.colors || 'amount' : 'amount';

    document.getElementById('tracker-fields').innerHTML = '';
    const editable = tracker ? tracker.fields.filter(f => !(tracker.feelings && f.name === COPING_FIELD)) : [];
    (editable.length ? editable : [{ name: '', unit: '' }]).forEach(f => addFieldRow(f));
    updateTrackerDialog();

    const dialog = document.getElementById('tracker-dialog');
    dialog.querySelector('.dialog-message').innerHTML = '';
    dialog.showModal();
}

// Day trackers can't be daily totals, and their values are optional.
function updateTrackerDialog() {
    const days = document.getElementById('tracker-timing').value === 'days';
    document.getElementById('tracker-tally-row').hidden = days;
    document.getElementById('tracker-cycle-row').hidden = !days;
    document.getElementById('tracker-feelings-row').hidden = days;
    // Day trackers and check-ins already know what a missing day means.
    document.getElementById('tracker-missing-row').hidden = days || document.getElementById('tracker-feelings').checked;
    // Check-ins are always colored by positive/negative feelings; day trackers by their category.
    document.getElementById('tracker-colors-row').hidden = days || document.getElementById('tracker-feelings').checked;
    document.getElementById('tracker-fields-hint').textContent = days
        ? 'Optional for day trackers: leave these empty to just track the days. You could add something like Intensity (1-5) to record for each episode.'
        : 'E.g. a run could record Distance (km) and Duration (mins). Leave the name blank if the tracker records a single value.';
}

const DEFAULT_FEELINGS = [
    ['Happy', 'positive'], ['Calm', 'positive'], ['Content', 'positive'], ['Grateful', 'positive'], ['Excited', 'positive'],
    ['Anxious', 'negative'], ['Stressed', 'negative'], ['Overwhelmed', 'negative'], ['Sad', 'negative'], ['Lonely', 'negative'],
    ['Irritable', 'negative'], ['Angry', 'negative']
];

function isFeelingsDialog() {
    return document.getElementById('tracker-feelings').checked && document.getElementById('tracker-timing').value !== 'days';
}

// Reads the value rows in the tracker dialog. For check-ins each row is a feeling and whether
// it's positive or negative; otherwise a name and a unit.
function readFieldRows() {
    const feelings = isFeelingsDialog();
    return [...document.querySelectorAll('#tracker-fields .field-row')]
        .map(row => (feelings
            ? { name: row.querySelector('.field-name').value.trim(), unit: '1-5', valence: row.querySelector('.field-valence').value }
            : { name: row.querySelector('.field-name').value.trim(), unit: row.querySelector('.field-unit').value.trim() }))
        .filter(f => f.name || (!feelings && f.unit));
}

// Switching a tracker to or from a check-in redraws its value rows in the matching style, and
// a new check-in starts with a list of common feelings.
function toggleFeelingsTracker() {
    updateTrackerDialog();
    const wasFeelings = Boolean(document.querySelector('#tracker-fields .field-valence'));
    const current = [...document.querySelectorAll('#tracker-fields .field-row')]
        .map(row => ({
            name: row.querySelector('.field-name').value.trim(),
            unit: wasFeelings ? '1-5' : row.querySelector('.field-unit').value.trim(),
            valence: wasFeelings ? row.querySelector('.field-valence').value : undefined
        }))
        .filter(f => f.name || f.unit);
    document.getElementById('tracker-fields').innerHTML = '';
    if (isFeelingsDialog() && !current.length) {
        DEFAULT_FEELINGS.forEach(([name, valence]) => addFieldRow({ name, unit: '1-5', valence }));
    } else {
        (current.length ? current : [{ name: '', unit: '' }]).forEach(f => addFieldRow(f));
    }
}

function addFieldRow(field = { name: '', unit: '' }) {
    const feelings = isFeelingsDialog();
    const row = document.createElement('div');
    row.className = 'field-row';
    row.innerHTML = feelings ? `
        <input class="field-name" type="text" placeholder="Feeling (e.g. Hopeful)">
        <select class="field-valence" aria-label="Positive or negative">
            <option value="positive">Positive</option>
            <option value="negative">Negative</option>
        </select>
        <button type="button" class="icon-btn" title="Remove">×</button>
    ` : `
        <input class="field-name" type="text" placeholder="Name (e.g. Distance)">
        <input class="field-unit" type="text" placeholder="Unit (e.g. km)">
        <button type="button" class="icon-btn" title="Remove">×</button>
    `;
    row.querySelector('.field-name').value = field.name;
    if (feelings) {
        row.querySelector('.field-valence').value = field.valence || (UNPLEASANT_FEELINGS.includes(field.name.toLowerCase()) ? 'negative' : 'positive');
    } else {
        row.querySelector('.field-unit').value = field.unit;
    }
    row.querySelector('button').onclick = () => {
        row.remove();
        if (!document.querySelector('#tracker-fields .field-row')) addFieldRow();
    };
    document.getElementById('tracker-fields').appendChild(row);
}

function handleSaveTracker(event) {
    event.preventDefault();
    const name = document.getElementById('tracker-name').value.trim();
    const category = document.getElementById('tracker-category').value;
    const timing = document.getElementById('tracker-timing').value;
    const tally = timing !== 'days' && document.getElementById('tracker-tally').checked;
    const cycle = timing === 'days' && document.getElementById('tracker-cycle').checked;
    const feelings = timing !== 'days' && document.getElementById('tracker-feelings').checked;
    const missing = document.getElementById('tracker-missing').value;
    const colors = document.getElementById('tracker-colors').value;
    const fields = readFieldRows();

    if (!name) return showError('Please enter a tracker name');
    if (!fields.length && timing !== 'days') return showError('Add at least one value to record');
    if (fields.length > 1 && fields.some(f => !f.name)) {
        return showError('Give each value a name when a tracker records more than one');
    }

    const originalName = editingTracker;
    runAction(submitButton(event), 'Saving…', async () => {
        const saved = await api('saveTracker', { originalName, tracker: { name, category, timing, tally, cycle, feelings, missing, colors, fields } });
        if (originalName) {
            trackers = trackers.map(t => t.name === originalName ? saved : t);
            entries.forEach(e => {
                if (e.tracker === originalName) {
                    e.tracker = saved.name;
                    e.category = saved.category;
                }
            });
        } else {
            trackers.push(saved);
        }
        closeDialog('tracker-dialog');
        renderAll();
        showSuccess(originalName ? `✓ Updated ${saved.name}` : `✓ Added ${saved.name}`);
    });
}

function deleteTracker(name, button) {
    if (!confirm(`Delete the "${name}" tracker? Its past entries will be kept.`)) return;

    runAction(button, 'Deleting…', async () => {
        await api('deleteTracker', { name });
        trackers = trackers.filter(t => t.name !== name);
        renderAll();
        showSuccess(`✓ Deleted ${name}`);
    });
}

// ---- Categories ----

function openCategoryDialog(name) {
    const category = categories.find(c => c.name === name);
    editingCategory = category ? category.name : null;

    document.getElementById('category-dialog-title').textContent = category ? `Edit ${category.name}` : 'New Category';
    document.getElementById('category-name').value = category ? category.name : '';
    document.getElementById('category-color').value = category
        ? category.color
        : CATEGORY_PALETTE.find(c => !categories.some(x => x.color === c)) || CATEGORY_PALETTE[0];

    const dialog = document.getElementById('category-dialog');
    dialog.querySelector('.dialog-message').innerHTML = '';
    dialog.showModal();
}

function handleSaveCategory(event) {
    event.preventDefault();
    const name = document.getElementById('category-name').value.trim();
    const color = document.getElementById('category-color').value;
    if (!name) return showError('Please enter a category name');

    const originalName = editingCategory;
    runAction(submitButton(event), 'Saving…', async () => {
        const saved = await api('saveCategory', { originalName, category: { name, color } });
        if (originalName) {
            categories = categories.map(c => c.name === originalName ? saved : c);
            trackers.forEach(t => { if (t.category === originalName) t.category = saved.name; });
            entries.forEach(e => { if (e.category === originalName) e.category = saved.name; });
        } else {
            categories.push(saved);
        }
        closeDialog('category-dialog');
        renderAll();
        showSuccess(originalName ? `✓ Updated ${saved.name}` : `✓ Added ${saved.name}`);
    });
}

function deleteCategory(name, button) {
    const count = trackers.filter(t => t.category === name).length;
    if (count) {
        showError(`Move or delete the ${plural(count, 'tracker')} in "${name}" first`);
        return;
    }
    if (!confirm(`Delete the "${name}" category?`)) return;

    runAction(button, 'Deleting…', async () => {
        await api('deleteCategory', { name });
        categories = categories.filter(c => c.name !== name);
        renderAll();
        showSuccess(`✓ Deleted ${name}`);
    });
}

// ---- Sample data ----

function handleAddSampleData(button) {
    if (!confirm('Add about 4 months of made-up entries to your sheet? You can remove them later with "Remove sample data".')) return;
    runAction(button, 'Adding…', async () => {
        const result = await api('addSampleData');
        await loadData();
        showSuccess(`✓ Added ${result.rows} sample rows`);
    });
}

function handleRemoveSampleData(button) {
    if (!confirm('Remove all sample entries? Your own entries are not affected.')) return;
    runAction(button, 'Removing…', async () => {
        const result = await api('removeSampleData');
        await loadData();
        showSuccess(result.rows ? `✓ Removed ${result.rows} sample rows` : 'There was no sample data to remove');
    });
}

// ---- Copying from the Google Sheets version ----

// Uses the old connection saved on this device if there is one; otherwise asks for it.
function importFromSheets(button) {
    let url = storageGet('tracker_apiUrl');
    let password = storageGet('tracker_secret');
    const fields = document.getElementById('import-fields');
    if (!url || !password) {
        if (fields.hidden) {
            fields.hidden = false;
            showMessage('Enter the web app URL and password you used to connect before.', 'success');
            return;
        }
        url = document.getElementById('import-url').value.trim();
        password = document.getElementById('import-secret').value;
        if (!url || !password) return showError('Enter the old web app URL and password');
    }
    runAction(button, 'Copying…', async () => {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'list', secret: password })
        });
        const result = await response.json().catch(() => ({ ok: false, error: 'That URL didn\'t answer like the tracker script' }));
        if (!result.ok) throw new Error('Google Sheets said: ' + result.error);
        const counts = await api('importData', { data: result.data });
        // Saved again only if they worked, so the next try doesn't ask.
        storageSet('tracker_apiUrl', url);
        storageSet('tracker_secret', password);
        document.getElementById('import-secret').value = '';
        fields.hidden = true;
        await loadData();
        showSuccess(`✓ Copied ${plural(counts.entries, 'entry', 'entries')}, ${plural(counts.trackers, 'tracker')}, ${plural(counts.categories, 'category', 'categories')} and ${plural(counts.marks, 'mark')}`);
    });
}

// ---- Keys for the shortcuts and widget ----

function quickFunctionUrl() {
    return `${SUPABASE_URL}/functions/v1/quick`;
}

async function sha256Hex(text) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function renderQuickKeys() {
    const list = document.getElementById('quick-key-list');
    if (isDemo || !supabaseReady()) {
        document.getElementById('shortcuts-card').hidden = true;
        document.getElementById('import-card').hidden = isDemo;
        return;
    }
    const { data, error } = await getSupabase().from('quick_keys').select('id, label, created_at, last_used_at').order('created_at');
    if (error) {
        list.innerHTML = `<div class="empty-state">Couldn't load your keys: ${escapeHtml(error.message)}</div>`;
        return;
    }
    list.innerHTML = data.length ? data.map(k => `
        <div class="list-item">
            <div class="item-info">
                <div class="item-name">${escapeHtml(k.label || 'Key')}</div>
                <div class="item-meta">Made ${escapeHtml(shortDate(k.created_at.slice(0, 10)))} · ${k.last_used_at ? `last used ${escapeHtml(relativeDay(localDateString(new Date(k.last_used_at))))}` : 'not used yet'}</div>
            </div>
            <div class="item-actions">
                <button type="button" class="btn btn-small btn-danger-outline" data-id="${k.id}" onclick="deleteQuickKey(this.dataset.id, this)">Remove</button>
            </div>
        </div>`).join('') : '<div class="empty-state">No keys yet. Make one for each phone or computer you want to log from.</div>';
}

// Makes a random key, saves only its hash, and shows the key once so it can be pasted into
// the shortcut.
function createQuickKey(button) {
    const label = (prompt('What is this key for?', 'iPhone') || '').trim();
    if (!label) return;
    runAction(button, 'Making…', async () => {
        const bytes = crypto.getRandomValues(new Uint8Array(24));
        const key = 'tk_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const { error } = await getSupabase().from('quick_keys').insert({
            label,
            key_hash: await sha256Hex(key),
            time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        });
        if (error) throw new Error(error.message);
        // Everything the phone needs in one thing to paste: where to send requests, the
        // project's public key (Supabase's gateway asks for it), and this device's own key.
        const code = 'tracker:' + btoa(JSON.stringify({ url: quickFunctionUrl(), apikey: SUPABASE_ANON_KEY, key }));
        const box = document.getElementById('quick-key-new');
        box.hidden = false;
        box.innerHTML = `
            <p><strong>Setup code for ${escapeHtml(label)}.</strong> Copy it now: it's only shown once. The Tracker script in Scriptable asks for it the first time it runs.</p>
            <div class="copy-row"><input type="text" readonly value="${escapeHtml(code)}"><button type="button" class="btn btn-small btn-secondary" onclick="copyField(this)">Copy</button></div>
            <p class="hint">Setting up the widget and shortcuts: see <a href="shortcuts/" target="_blank" rel="noopener">the shortcuts page</a>.</p>`;
        await renderQuickKeys();
    });
}

function copyField(button) {
    const input = button.parentElement.querySelector('input');
    input.select();
    (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject())
        .catch(() => document.execCommand('copy'))
        .finally(() => showSuccess('✓ Copied'));
}

function deleteQuickKey(id, button) {
    if (!confirm('Remove this key? Shortcuts and widgets using it will stop working until you give them a new one.')) return;
    runAction(button, 'Removing…', async () => {
        const { error } = await getSupabase().from('quick_keys').delete().eq('id', id);
        if (error) throw new Error(error.message);
        document.getElementById('quick-key-new').hidden = true;
        await renderQuickKeys();
    });
}
