# Setting up sync

Sync is optional. It needs a free [Supabase](https://supabase.com) project, which holds the sign-ins and a copy of each person's notes.

## 1. Create the project

1. Sign up at supabase.com and create a new project. Any name and region will do; keep the database password somewhere safe.
2. Open **SQL Editor**, choose **New query**, paste everything from [`supabase/schema.sql`](../supabase/schema.sql) and press **Run**. It creates one table, `records`, and the rules that let each person see only their own rows. It is safe to run again.

## 2. Set up the sign-in email

NoteDown signs people in with a code sent by email.

1. Open **Authentication → URL Configuration**. Set **Site URL** to where your copy runs (for example `https://your-site.vercel.app`), and add `http://localhost:5173` to **Redirect URLs** if you also run it locally.
2. Open **Authentication → Emails → Magic Link** and make sure the message includes the code, for example:

   ```html
   <h2>Your NoteDown sign-in code</h2>
   <p>Enter this code in NoteDown: <strong>{{ .Token }}</strong></p>
   <p>Or <a href="{{ .ConfirmationURL }}">sign in with this link</a>, in the same browser you asked from.</p>
   ```

   Use the same text for the **Confirm signup** email, which is what a person gets the first time.
3. Supabase's built-in email sender is for testing: it sends only a few emails an hour. Before other people use your copy, add your own sender under **Authentication → Emails → SMTP Settings** (Resend, Brevo and similar services have free plans).

## 3. Give NoteDown the project's address and key

Find them under **Project Settings → API**: the **Project URL** and the **anon public** key. The anon key is meant to be public; the table's rules are what protect the notes. Never use the `service_role` key here.

- **Locally:** copy `.env.example` to `.env.local` and fill in both values, then restart `npm run dev`.
- **On Vercel:** add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Project → Settings → Environment Variables**, then redeploy.

**Settings → Sync** now appears in the app.

## How it behaves

- Notes are saved in the browser first, exactly as without sync, so the app still works offline. Changes are sent a few seconds after you stop typing, and other devices' changes arrive when the app is opened, focused, or once a minute.
- Notebooks, sections, pages, page text and images, drawings, sticky notes, quick notes, their labels and the Home order sync. Theme, backdrop, font and zoom belong to each device.
- If two devices change the same page while apart, the later edit replaces the earlier one for that page.
- The first time an account is used in a browser that already has notes, those notes are added to the account. A browser that has only the untouched starter page takes the account's notes instead.
- Signing out leaves the notes in that browser and stops syncing.
- Notes are stored in your Supabase project as they are written, not encrypted on the device first. Whoever runs the project can read them.
