// Tracker for Scriptable (free on the App Store): log from your home screen, lock screen,
// Siri or the Action button, and see today at a glance in a widget.
//
// Set up: in the Tracker app, open Manage → Shortcuts and widget → New key and copy the setup
// code. Then in Scriptable tap +, paste this whole script, name it "Tracker", and run it once to
// paste in the setup code.
//
// What it does when run:
//   - with nothing: a menu of your trackers, plus Check in, Today so far and Undo
//   - with a command: "Water Intake +1", "Mood", "Period start", "check-in", "undo", "today"
//     (from a shortcut's "Run Script" action, or a widget's Parameter)
//   - as a widget: today's progress. Give the widget a Parameter like "Water Intake +1" to make
//     tapping it log that straight away.
// It also reminds you in the evening if something you log every day is still missing.

const REMINDER_HOUR = 21;          // 9 PM; change to any hour from 0 to 23, or null for no reminder
const REMINDER_ID = 'tracker-reminder';
const STORE = { url: 'tracker_url', key: 'tracker_key', apikey: 'tracker_apikey' };

// ---- Connection ----

function savedSettings() {
  if (![STORE.url, STORE.key, STORE.apikey].every(k => Keychain.contains(k))) return null;
  return { url: Keychain.get(STORE.url), key: Keychain.get(STORE.key), apikey: Keychain.get(STORE.apikey) };
}

// The setup code is "tracker:" followed by base64 JSON: { url, apikey, key }.
function readSetupCode(text) {
  const code = String(text || '').trim().replace(/^tracker:/, '');
  try {
    const data = Data.fromBase64String(code);
    const settings = JSON.parse(data.toRawString());
    if (/^https:\/\//.test(settings.url) && settings.key && settings.apikey) return settings;
  } catch (err) {
    // not a setup code
  }
  return null;
}

async function askForSettings() {
  const alert = new Alert();
  alert.title = 'Connect to your tracker';
  alert.message = 'In the Tracker app, open Manage → Shortcuts and widget → New key, copy the setup code and paste it here.';
  alert.addTextField('Setup code (tracker:…)', '');
  alert.addAction('Save');
  alert.addCancelAction('Cancel');
  if ((await alert.present()) === -1) return null;
  const settings = readSetupCode(alert.textFieldValue(0));
  if (!settings) {
    await say('That doesn\'t look like a whole setup code. Copy it again from the app and run the script again.');
    return null;
  }
  Keychain.set(STORE.url, settings.url);
  Keychain.set(STORE.key, settings.key);
  Keychain.set(STORE.apikey, settings.apikey);
  return settings;
}

async function call(settings, body) {
  const request = new Request(settings.url);
  request.method = 'POST';
  // Supabase's gateway wants the project's public key; the tracker key identifies you.
  request.headers = { 'Content-Type': 'application/json', apikey: settings.apikey };
  request.body = JSON.stringify({ key: settings.key, ...body });
  request.timeoutInterval = 20;
  return request.loadJSON();
}

// ---- Asking questions ----

async function chooseOne(prompt, options) {
  const alert = new Alert();
  alert.title = prompt;
  options.forEach(o => alert.addAction(o));
  alert.addCancelAction('Cancel');
  const index = await alert.presentSheet();
  return index === -1 ? null : options[index];
}

// Pick several: tap options to tick them, then Done.
async function chooseMany(prompt, options) {
  const picked = new Set();
  for (;;) {
    const alert = new Alert();
    alert.title = prompt;
    alert.message = picked.size ? `Picked: ${[...picked].join(', ')}` : 'Tap each one that fits, then Done.';
    const rows = options.map(o => (picked.has(o) ? `✓ ${o}` : o));
    rows.forEach(r => alert.addAction(r));
    alert.addAction(picked.size ? `Done (${picked.size})` : 'Done');
    alert.addCancelAction('Cancel');
    const index = await alert.presentSheet();
    if (index === -1) return null;
    if (index === options.length) return [...picked];
    const option = options[index];
    if (option === 'Skip') return ['Skip'];
    if (picked.has(option)) picked.delete(option);
    else picked.add(option);
  }
}

async function askNumber(prompt) {
  const alert = new Alert();
  alert.title = prompt;
  alert.addTextField('Amount', '').setDecimalPadKeyboard();
  alert.addAction('Save');
  alert.addCancelAction('Skip');
  if ((await alert.present()) === -1) return '';
  return alert.textFieldValue(0).trim();
}

async function say(message) {
  if (config.runsWithSiri) {
    Speech.speak(message);
    Script.setShortcutOutput(message);
    return;
  }
  if (config.runsInApp || config.runsFromHomeScreen) {
    const alert = new Alert();
    alert.title = message;
    alert.addAction('OK');
    await alert.present();
    return;
  }
  const n = new Notification();
  n.title = 'Tracker';
  n.body = message;
  await n.schedule();
  Script.setShortcutOutput(message);
}

// ---- Logging ----

async function converse(settings, command) {
  let reply = await call(settings, { action: 'ask', command });
  for (let step = 0; step < 60 && reply.type !== 'done'; step++) {
    let answer;
    if (reply.type === 'choose') answer = await chooseOne(reply.prompt, reply.options);
    else if (reply.type === 'multi') answer = await chooseMany(reply.prompt, reply.options);
    else answer = await askNumber(reply.prompt);
    if (answer === null) return; // cancelled
    reply = await call(settings, { action: 'ask', state: reply.state, answer });
  }
  if (reply.message) await say(reply.message);
}

// ---- Reminder ----

// One evening reminder, only while something you log every day is still missing today.
async function updateReminder(today) {
  if (REMINDER_HOUR === null || !today || !Array.isArray(today.pending)) return;
  await Notification.removePending([REMINDER_ID]);
  const now = new Date();
  const todayAt = new Date();
  todayAt.setHours(REMINDER_HOUR, 0, 0, 0);
  // Tonight's reminder only if something's still missing; otherwise tomorrow's.
  const tonight = now < todayAt && today.pending.length > 0;
  const at = new Date(todayAt);
  if (!tonight) at.setDate(at.getDate() + 1);
  const n = new Notification();
  n.identifier = REMINDER_ID;
  n.title = 'Time to check in';
  n.body = tonight ? `Still to log today: ${today.pending.join(', ')}` : 'Tap to log what you haven\'t yet today.';
  n.scriptName = Script.name();
  n.userInfo = { command: 'check-in' };
  n.setTriggerDate(at);
  await n.schedule();
}

// ---- Widget ----

const INK = Color.dynamic(new Color('#1b1a24'), new Color('#f4f3f8'));
const MUTED = Color.dynamic(new Color('#6b6977'), new Color('#9c9aa8'));
const BACKGROUND = Color.dynamic(new Color('#f6f5f2'), new Color('#16161c'));
const ACCENT = new Color('#5b5bd6');

function runUrl(command) {
  return `scriptable:///run/${encodeURIComponent(Script.name())}?command=${encodeURIComponent(command)}`;
}

function buildWidget(today, parameter) {
  const family = config.widgetFamily || 'medium';
  const w = new ListWidget();
  w.url = runUrl(parameter || 'check-in');

  if (!today || today.ok === false) {
    w.backgroundColor = BACKGROUND;
    const t = w.addText(today && today.error ? today.error : 'Tap to connect your tracker');
    t.font = Font.mediumSystemFont(13);
    t.textColor = INK;
    w.url = runUrl('');
    return w;
  }

  const pending = today.pending || [];
  const done = (today.trackers || []).filter(t => t.done && t.text);

  // Lock screen widgets: just what's left.
  if (family === 'accessoryCircular') {
    const t = w.addText(pending.length ? String(pending.length) : '✓');
    t.font = Font.boldSystemFont(22);
    t.centerAlignText();
    const s = w.addText(pending.length ? 'to log' : 'done');
    s.font = Font.systemFont(10);
    s.centerAlignText();
    return w;
  }
  if (family === 'accessoryRectangular' || family === 'accessoryInline') {
    const t = w.addText(pending.length ? `To log: ${pending.join(', ')}` : '✓ All logged today');
    t.font = Font.semiboldSystemFont(13);
    t.minimumScaleFactor = 0.7;
    if (today.cycle && family === 'accessoryRectangular') {
      const c = w.addText(`${today.cycle.name} cycle day ${today.cycle.day}`);
      c.font = Font.systemFont(12);
    }
    return w;
  }

  w.backgroundColor = BACKGROUND;
  w.setPadding(14, 14, 14, 14);

  // A widget with a command (like "Water Intake +1") shows that tracker and logs it on tap.
  if (parameter) {
    const name = (today.trackers || []).map(t => t.name).filter(n => parameter.toLowerCase().startsWith(n.toLowerCase()))
      .sort((a, b) => b.length - a.length)[0];
    const tracker = (today.trackers || []).find(t => t.name === name);
    const title = w.addText(name || parameter);
    title.font = Font.semiboldSystemFont(13);
    title.textColor = tracker ? new Color(tracker.color) : ACCENT;
    w.addSpacer(4);
    const value = w.addText(tracker && tracker.text ? tracker.text : 'Not yet today');
    value.font = Font.boldSystemFont(family === 'small' ? 20 : 24);
    value.textColor = INK;
    value.minimumScaleFactor = 0.6;
    w.addSpacer();
    const hint = w.addText(`Tap: ${parameter}`);
    hint.font = Font.mediumSystemFont(11);
    hint.textColor = MUTED;
    return w;
  }

  const head = w.addStack();
  head.centerAlignContent();
  const title = head.addText('Today');
  title.font = Font.boldSystemFont(15);
  title.textColor = INK;
  head.addSpacer();
  if (today.cycle) {
    const c = head.addText(`Cycle day ${today.cycle.day}`);
    c.font = Font.mediumSystemFont(11);
    c.textColor = new Color('#ec4899');
  } else if (today.streak) {
    const s = head.addText(`${today.streak}-day streak`);
    s.font = Font.mediumSystemFont(11);
    s.textColor = MUTED;
  }
  w.addSpacer(8);

  const status = w.addText(pending.length ? `Still to log: ${pending.join(', ')}` : '✓ All caught up');
  status.font = Font.semiboldSystemFont(12);
  status.textColor = pending.length ? ACCENT : new Color('#059669');
  status.lineLimit = family === 'small' ? 3 : 2;
  w.addSpacer(8);

  const rows = family === 'large' ? 8 : family === 'small' ? 2 : 3;
  done.slice(0, rows).forEach(t => {
    const row = w.addStack();
    row.centerAlignContent();
    const dot = row.addText('● ');
    dot.font = Font.systemFont(9);
    dot.textColor = new Color(t.color);
    const name = row.addText(`${t.name}  `);
    name.font = Font.mediumSystemFont(12);
    name.textColor = MUTED;
    name.lineLimit = 1;
    row.addSpacer();
    const value = row.addText(t.text);
    value.font = Font.semiboldSystemFont(12);
    value.textColor = INK;
    value.lineLimit = 1;
    w.addSpacer(3);
  });
  w.addSpacer();
  // Refresh roughly every half hour (iOS decides exactly when).
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  return w;
}

// ---- Start ----

async function main() {
  const parameter = (args.widgetParameter || '').trim();
  const command = (args.queryParameters && args.queryParameters.command)
    || (args.notification && args.notification.userInfo && args.notification.userInfo.command)
    || args.shortcutParameter
    || (args.plainTexts && args.plainTexts[0])
    || '';

  if (config.runsInWidget) {
    const settings = savedSettings();
    let today = null;
    if (settings) {
      try {
        today = await call(settings, { action: 'today' });
        await updateReminder(today);
      } catch (err) {
        today = { ok: false, error: 'Can\'t reach your tracker right now' };
      }
    }
    Script.setWidget(buildWidget(today, parameter));
    return;
  }

  let settings = savedSettings();
  if (!settings || command === 'settings') {
    settings = await askForSettings();
    if (!settings) return;
  }
  try {
    await converse(settings, String(command));
    updateReminder(await call(settings, { action: 'today' })).catch(() => {});
  } catch (err) {
    await say('Couldn\'t reach your tracker: ' + err.message);
  }
}

await main();
Script.complete();
