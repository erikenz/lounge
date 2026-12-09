# Privacy

Short version: Lounge is a client-side shell around a website you are already signed into. It has no accounts of its own, no analytics, no server, and no telemetry. Everything it stores is on your device, created by you, and yours to delete.

## The arc

| Stage                 | What is stored                                                        | Where                  |
| --------------------- | --------------------------------------------------------------------- | ---------------------- |
| v0.1                  | Settings and local storage only                                       | Your device            |
| v1.0                  | Zero server-side storage. Same local data as v0.1, plus plugin config | Your device            |
| Later (not scheduled) | A supervised lightweight service, per user, potentially               | Your device, your data |

There has never been a version of this app that sends user data to us, and v1.0.0 is the version that makes that explicit.

## Do we collect data?

**No.**

- No user accounts. There is nothing to sign up for, and no account is collected, created or transmitted.
- No analytics collection. There is no analytics SDK, no event pipeline, no crash reporter, no usage counters.
- No analytics data collection. Nothing is measured about you and nothing about your usage leaves the machine.
- No third-party data on any server, because there is no server of ours that data could reach.
- No advertising identifiers, no fingerprinting, no "anonymous usage statistics".

The only network traffic the app causes is the traffic the embedded YouTube Music page makes, exactly as it would in a browser. That traffic goes to Google, not to us.

## Does the app use its own server?

**No.**

- The app is client-only. It is an Electron shell that loads `https://music.youtube.com` and reads what that page already fetches.
- There is no Lounge backend, no API, no sync service, no cloud storage. No user data is stored or processed server-side by us, because there is no such server.
- The integration layer works by intercepting the page's own network traffic over the Chrome DevTools Protocol inside the app's own main process. That is local, in-process observation: the requests already happen, and we read the responses on the same machine. Nothing is forwarded, replayed or uploaded.

## What data can a user store?

**Only user-created local data.** Nothing is shared and nothing is stored on any server.

- **Playback state**: window geometry, last output volume.
- **Plugin configuration**: per-plugin settings under `plugins.<id>`.
- **Plugin storage** (when a plugin asks for it): a per-plugin key/value file.
- **The YouTube session**: your sign-in cookies live in the app's standard Chromium profile directory, exactly as they would in a browser. They are managed by Electron/Chromium and are never read or transmitted by Lounge code.

There are no accounts in the app, and no third-party data is sent anywhere by the app.

**Opt-in exceptions** (each one is a feature you explicitly enable, and none of
them involve accounts):

- **Lyrics lookups** (synced-lyrics plugin): when a track starts, the app sends
  the track's artist, title and duration to `lrclib.net` (a public lyrics
  database) to fetch timed lyrics. No identifiers, no cookies, no account.
- **Lyrics translations** (synced-lyrics plugin, off by default): when enabled,
  the lyrics text is sent to Google Translate's public endpoint to display a
  translation. This is the only feature that sends arbitrary content anywhere.

Concretely, under the app's user data directory:

```
<userData>/config.json                   app settings + plugins.<id> config
<userData>/plugin-storage/<plugin-id>.json   per-plugin key/value data
<userData>/...                            the normal Chromium profile (cookies, cache)
```

Each file is written atomically and validated on load. A corrupt or invalid file is copied aside as a `.corrupt-<timestamp>.bak` before defaults are written, so a bad file is never silently destroyed.

## Server and compute plans

Nothing is scheduled. If a supervisory service ever ships, the shape is already decided:

- It runs **per user, on the user's own device, over the user's own data**. A lightweight local service supervised by the app, not a shared backend.
- It does not aggregate, does not phone home, and does not move data off the device. Anything else would be a different product with a different promise.
- The YouTube Music integration stays a feature of the app. Google's and YouTube's own privacy policy governs everything on their side: what the site records about a signed-in listener is their data practice, not ours, and the app does not add to it.

## Local persistence and deletion

Everything the app writes is user-owned and removable.

- Delete `config.json` to reset app settings and all plugin config.
- Delete `plugin-storage/` to remove per-plugin data.
- Delete the whole `<userData>` directory to start from zero (this also signs you out of YouTube Music by discarding the Chromium profile).
- Uninstalling the app does not have to be the only path: any of the above can be done by hand at any time, and the app starts from defaults.

The fixture recorder is opt-in and local: setting `LOUNGE_RECORD_FIXTURES=<dir>` makes the app write redacted network fixtures into that directory while it runs. It is off by default, writes only where you point it, redacts credential headers and long URL/body tokens before writing, and its output directory is gitignored in this repository because it is personal session data.

## Summary

| Question                                   | Answer                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------- |
| Do you collect data?                       | No. No accounts, no analytics, no analytics data.                             |
| Do you run a server that stores user data? | No. Client-only.                                                              |
| What can be stored?                        | Only local, user-created data: playback state, plugin config, plugin storage. |
| Is any of it shared?                       | No.                                                                           |
| Is there telemetry in your code?           | No. CDP interception is local and in-process.                                 |
| Can I delete it?                           | Yes: `config.json`, `plugin-storage/`, or the whole user data directory.      |
| Who governs the YouTube side?              | Google/YouTube's own privacy policy.                                          |
