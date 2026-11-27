# Tracker

A personal dashboard for tracking habits, health metrics and time. Your data is stored in your own free Supabase database, so the app is quick and stays in sync between your phone and computer.

- **Overview**: tap a tracker to log it, often with a single tap (a mood score, "+1 glass", your usual sleep times). It shows what you still usually log each day, today's entries (tap one to fix or remove it), and every save can be undone.
- **Timeline**: a scrollable hour-by-hour view with a colored lane per category (plus a day-by-day list). Trackers can be moments (a coffee) or time spans with a start and end (sleep, work).
- **Insights**: find what goes along with something (like headaches), weekly patterns, how two trackers relate, and trends over time.
- **Manage**: create and edit trackers (each can record several values, e.g. distance and duration) and categories.

Trackers have a timing: a **moment** (a coffee), a **time span** with start and end times (sleep, work), or **days** for things that last whole days (a cold, a trip). Day trackers can **repeat as a cycle** (a period): every day then has a cycle day, and Insights shows what tends to happen when in the cycle. Any tracker can also **add up into a daily total** (water, coffee), with quick +1 buttons and a way to set a whole day's total if you forgot to log.

You can **mark stretches of time** yourself on the timeline ("Exam week", "Big argument"): turn on **Mark time** and drag across the hours and categories it's about. Each label can then be analyzed in Insights like any tracker.

A **feelings check-in** lets you pick any number of positive and negative feelings, each with its intensity (1 mild to 5 strong). Each feeling can be analyzed on its own, as can your overall positive and negative feelings.

Insights are built to cope with forgetting to log: each tracker says what a day without an entry means ("it didn't happen", like a headache, or "I just didn't log it", like mood), and comparisons only use days where both things are known. Findings are marked **clear** when they hold up after correcting for comparing many things at once, or **possible** when they might still be chance.

## Phone: widget, Siri and reminders

The `shortcuts/` page explains how to set up a home-screen widget, one-tap widget buttons, Siri and Action-button logging, and an evening reminder, using the free Scriptable app and `shortcuts/Tracker.js`. They talk to the `quick` edge function with a key you make under **Manage → Shortcuts and widget**.

## Try it

Open `index.html?demo` to explore the app with sample data. Nothing is saved.

To try the app with realistic made-up data in your own database, use **Manage → Sample data → Add sample data**. It adds about 4 months of entries with patterns worth finding (for example, headaches after low-water days, short nights or drinks the evening before). **Remove sample data** takes them all out again without touching your own entries.

## Set up

See [SETUP.md](SETUP.md): create a free Supabase project, run `supabase/schema.sql`, make your account, put the project's URL and public key in `js/config.js`, and add the `quick` edge function. Data from the earlier Google Sheets version can be copied over from **Manage → Copy from Google Sheets**.

## Project layout

```
index.html                 Page structure
css/styles.css             Styles (light and dark mode)
js/config.js               Your Supabase project's URL and public key
js/backend.js              The data rules (saving, renames, sample data, import, quick logging), shared by the app, demo, tests and edge function
js/db.js                   Reads and writes to Supabase for backend.js
js/sample-data.js          Made-up data for demo mode and "Add sample data"
js/utils.js                Dates, formatting, storage helpers
js/api.js                  Calls into the backend, loading states, messages (with Undo)
js/app.js                  App state, sign-in, live updates, Overview and the log sheet
js/timeline.js             Timeline tab (hour-by-hour view and list) and entry editing
js/episodes.js             Day episodes and cycles (periods, colds, trips)
js/insights.js             Insights charts and analysis
js/manage.js               Trackers, categories, Google Sheets import, shortcut keys
supabase/schema.sql        Database tables and privacy rules
supabase/functions/quick/  Edge function for the widget and shortcuts (built from js/backend.js)
shortcuts/                 Setup page and the Scriptable script for the widget and shortcuts
dev/backend.test.js        Tests
dev/build-function.js      Builds the edge function (npm run build:function)
dev/serve.py               Local server with caching off: python3 dev/serve.py, then open localhost:8000/?demo
```

The scripts are plain `<script>` files rather than modules, so the app works when you open `index.html` straight from disk.

## Tests

```bash
npm test
```
