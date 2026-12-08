# Calendar sign-in: one-time setup for the owner

Lights Out can sign in to Google Calendar and Outlook / Microsoft 365 so it
reads a person's own calendar, private events included, and stays signed in.
The code is done (`electron/calendarSignIn.js`). It needs two free app
registrations that only the owner can make, because they belong to the
owner's Google and Microsoft accounts. Until then the app shows
"sign-in is not set up in this build yet" and the old fields keep working.

Nothing here costs money. No secret is ever pasted into Lights Out by a user.

## How it works (so the settings below make sense)

- The person clicks **Sign in with Google** or **Sign in with Microsoft** on the
  Schedule page. Lights Out opens their normal browser at the provider's own
  sign-in page. Lights Out never sees the password.
- OAuth 2.0 authorization code flow with PKCE (S256) and a random state, the
  method Google and Microsoft document for desktop apps (RFC 8252).
- The browser comes back to a one-time listener on this PC:
  `http://127.0.0.1:<random port>/` for Google, `http://localhost:<random port>/`
  for Microsoft. It accepts one answer with the right state, for 5 minutes.
- Read-only access: Google `calendar.events.readonly`, Microsoft `Calendars.Read`,
  plus `openid email` to show which account is signed in.
- The refresh token is kept only in this PC's protected storage (Windows DPAPI
  through Electron `safeStorage`), in `calendar-sign-in.json` in the app's data
  folder. It is never in `settings.json`, an export, a log or a receipt.
  Access tokens stay in memory and are refreshed automatically.
- Sign out deletes the stored sign-in (and revokes it at Google).

## 1. Google Calendar (about 10 minutes)

1. Open <https://console.cloud.google.com/> signed in with the Proof Foundry
   Google account. Create a project, for example **Lights Out**.
2. **APIs & Services › Library**: search **Google Calendar API** and click
   **Enable**.
3. **Google Auth Platform** (older consoles: **OAuth consent screen**):
   - **Branding**: app name **Lights Out**, support email, the Proof Foundry
     logo, home page `https://theprooffoundry.com/lights-out/`, privacy policy
     URL (the site's privacy page), and the authorized domain
     `theprooffoundry.com`.
   - **Audience**: **External**. While the app is in **Testing**, add each
     tester's Gmail under **Test users** (up to 100).
   - **Data Access**: **Add or remove scopes**, add
     `https://www.googleapis.com/auth/calendar.events.readonly`, `openid` and
     `.../auth/userinfo.email`.
4. **Clients › Create client**: application type **Desktop app**, name
   **Lights Out for Windows**. Create.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). Google also
   shows a client secret. For a Desktop app it is optional and Google says it
   is not confidential; you may include it or leave it empty.
6. Put them in `electron/oauth-clients.json` (this file ships with the app):

   ```json
   "google": { "clientId": "1234-abc.apps.googleusercontent.com", "clientSecret": "" }
   ```

   No redirect URI is entered anywhere: Desktop app clients accept any
   `http://127.0.0.1:<port>` loopback address.

**Before real users (not just testers):** an app in **Testing** gets refresh
tokens that Google expires after 7 days, so testers must sign in again weekly.
`calendar.events.readonly` is a *sensitive* scope, so moving to **In
production** needs Google's (free) verification: the branding above, a privacy
policy that says Lights Out only reads event times on the person's PC and sends
them nowhere, and a short screen recording of the sign-in. Allow a few days to
a few weeks. Under 100 users can stay in Testing with the weekly sign-in.

## 2. Outlook / Microsoft 365 (about 5 minutes)

1. Open <https://entra.microsoft.com/> (or the Azure portal) signed in with a
   Microsoft account. **Identity › Applications › App registrations › New
   registration**.
2. Name **Lights Out**. Supported account types: **Accounts in any
   organizational directory and personal Microsoft accounts** (so both
   Outlook.com and work accounts can sign in).
3. Redirect URI: platform **Public client/native (mobile & desktop)**, value
   `http://localhost`. Register. (Microsoft ignores the port for `localhost`,
   so the app's random port is accepted.)
4. **API permissions › Add a permission › Microsoft Graph › Delegated**: add
   `Calendars.Read`, `offline_access`, `openid` and `email`. No admin consent
   is needed for these for personal accounts; a work tenant's admin may
   require it.
5. **Authentication**: leave **Allow public client flows** as it is (not needed
   for this flow). Do not create a client secret: Lights Out is a public client.
6. Copy the **Application (client) ID** from **Overview** into
   `electron/oauth-clients.json`:

   ```json
   "outlook": { "clientId": "00000000-0000-0000-0000-000000000000" }
   ```

Optional, for the "unverified" label on the consent page: **Branding &
properties › Publisher domain** = `theprooffoundry.com` and, later, publisher
verification through a Microsoft Partner Network ID (free).

## 3. Check it

1. Run the app, open **Schedule › Calendars**, choose Google Calendar.
   The box should say "Sign in to read your own Google Calendar".
2. Click **Sign in with Google**, pick the account, allow read access. The tab
   says "Signed in" and the app says "Signed in as you@gmail.com".
3. Click **Check calendar**: it should say "Reached · N events".
4. Repeat for Outlook.
5. Click **Sign out**: the box goes back to "Sign in".

A tester who wants to use their own registration can put an
`oauth-clients.json` in the app's data folder (the folder that holds
`settings.json`); it is read after the shipped one.

## Where the code is

- `electron/calendarSignIn.js`: PKCE, loopback listener, token exchange and
  refresh, protected storage, sign out.
- `electron/calendarProviders.js`: a sign-in is used before an API key or a
  pasted Graph token.
- `electron/main.js`: IPC `calendar-sign-in*`, QA launches never open a sign-in.
- `electron/test/calendar-sign-in.test.js`: the whole flow against a fake
  provider.
