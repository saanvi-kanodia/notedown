# Setting up sync

Sync is optional. It needs a free [Supabase](https://supabase.com) project, which holds the sign-ins and a copy of each person's notes.

## 1. Create the project

1. Sign up at supabase.com and create a new project. Any name and region will do; keep the database password somewhere safe.
2. Open **SQL Editor**, choose **New query**, paste everything from [`supabase/schema.sql`](../supabase/schema.sql) and press **Run**. It creates one table, `records`, and the rules that let each person see only their own rows. It is safe to run again.

## 2. Choose how people sign in

NoteDown offers an email and password, with an emailed sign-in link as the alternative.

1. Open **Authentication → URL Configuration**. Set **Site URL** to where your copy runs (for example `https://your-site.vercel.app`), and add that address and `http://localhost:5173` to **Redirect URLs**.
2. Decide about email confirmation, under **Authentication → Sign In / Providers → Email → Confirm email**:
   - **Off:** people create an account and are signed in at once. No email is sent, so Supabase's email limits never get in the way. Addresses are not checked, and a forgotten password cannot be reset.
   - **On:** a new account must open a confirmation link first. This needs working email (next step).
3. Supabase's built-in email sender is for testing: it sends only a few emails an hour, and its templates cannot be edited. For confirmation emails, sign-in links or codes that reach other people reliably, add your own sender under **Authentication → Emails → SMTP Settings** (Resend, Brevo and similar services have free plans). A sign-in link works once, for an hour, and only in the browser that asked for it.

### Sign in with Google (optional)

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and fill in **Google Auth Platform** (app name, your email, audience **External**), then **Publish** it so anyone can sign in.
2. Under **Clients**, create an OAuth client of type **Web application**. Add your site's address under **Authorized JavaScript origins**, and `https://YOUR-PROJECT.supabase.co/auth/v1/callback` under **Authorized redirect URIs**.
3. In Supabase, open **Authentication → Sign In / Providers → Google**, switch it on, and paste in the client ID and client secret. The secret goes only there, never in NoteDown's code or settings.

The **Continue with Google** button then appears in NoteDown by itself.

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
