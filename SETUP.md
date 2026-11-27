# Setup guide

This moves the tracker onto **Supabase**, the same free service your couple app uses. It takes about 15 minutes, once.
Saving is much quicker than with Google Sheets, and your phone and computer stay in sync live.

## 1. Create the Supabase project

1. Go to **supabase.com** and sign in (same account as the couple app is fine; the free plan allows two projects).
2. Click **New project**.
   - Name: e.g. `tracker`
   - Database password: click **Generate** and save it in your password manager. You'll rarely need it.
   - Region: the one closest to you.
   - Plan: **Free**
3. Wait about 2 minutes while it sets up.

## 2. Create the tables and privacy rules

1. In the left sidebar, open **SQL Editor**, then **New query**.
2. Open `supabase/schema.sql` from this folder, copy all of it, paste it in, and click **Run**.
3. You should see "Success. No rows returned."

## 3. Make your account (and nobody else's)

1. Go to **Authentication → Sign In / Providers** and turn **off** "Allow new users to sign up".
2. Go to **Authentication → Users → Add user → Create new user**: your email and a password, with **Auto Confirm User** ticked.

## 4. Connect the app to the database

1. Go to **Project Settings → API Keys** (or **API**).
2. Copy the **Project URL** and the **anon / publishable** key.
3. Paste them into `js/config.js`, or give them to Claude to do it.
   These two values are meant to be public. Your data is protected by the rules from step 2 and by signing in.

## 5. Add the function for shortcuts and the widget

1. Go to **Edge Functions → Deploy a new function → Via Editor**.
2. Click into the editor, press **⌘A** to select all of the sample code, then paste everything in `supabase/functions/quick/index.ts` so the sample is completely replaced. The first line should read `// @ts-nocheck`.
3. Name it exactly `quick` and click **Deploy function**.
4. In the function's **Details**, turn **off** "Verify JWT" (the shortcuts use their own keys, made in the app), then save.

To update it later: open the `quick` function → **Code**, select all, paste the new `index.ts`, and deploy again.
When `js/backend.js` changes, run `npm run build:function` first.

## 6. Bring over your data

1. Open the app (once the new version is published), and sign in with the email and password from step 3.
2. Go to **Manage → Copy from Google Sheets → Copy my data**.
   On a device you used with the Google Sheets version, it already knows the old address and password. Otherwise it asks for them.
3. You can run it again safely: it never makes duplicates.

## 7. Phone extras

Open **Manage → Shortcuts and widget**, make a key, and follow the link there (or open `shortcuts/` in the app's address) for the widget, Siri and Action button setup.

---

## Good to know

- **Free plan pause:** Supabase pauses free projects after 7 days with nobody using them. If that happens, open the dashboard and click **Restore**. Nothing is lost.
- **Trying things out:** add `?demo` to the address for a version with sample data where nothing is saved.
- **Your Google Sheet** stays as it was. Once your data is copied over, you can leave it or delete it.
