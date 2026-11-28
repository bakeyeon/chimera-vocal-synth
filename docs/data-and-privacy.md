# What the web app does with data (read from the code)

What this fork's web app (the site on GitHub Pages) sends, stores and reads, as the code does it,
checked on 2026-11-29. It describes code, not law: it is not legal advice, and it covers the app
only, not the host (below). If the code changes, this page has to be checked again.

## Summary

- Nothing a person types, loads or records is sent anywhere. The app requests files only from its
  own site, and no request carries what a person entered.
- No analytics, no tracking, no ads, no third-party scripts, fonts or CDNs.
- No cookies. Four keys in the browser's `localStorage`, all for features the person uses.
- No microphone, camera, location or contacts.

## Network: every request the app makes

All are `fetch` calls to the app's own origin (relative to `BASE`, `src/base.ts`):

| What | Where in the code | When |
|---|---|---|
| The engine (`chimera-*.wasm`) and the app's scripts, styles and fonts | `src/wasm/chimera.ts` (`fetch(url)`), `index.html`, `src/ui/styles.css` (`@font-face`, files in `public/fonts/`) | on load |
| The English pronouncing dictionary `data/cmudict.txt.gz` | `src/wasm/engine.ts`, `EnglishG2P.load` → `fetchGzText` | the first time English is spoken or sung |
| The Mandarin lexicon `data/mandarin.txt.gz` | `src/wasm/engine.ts`, the lexicon's `load` | when lyrics contain Han characters |
| The example rules `data/rules/fefe-ngangoum2015.csv` | `src/ui/components/RulesEditor.tsx`, `example()` | on the Fe'fe' example button |
| A language preset `data/rules/presets/*.csv` | `src/ui/components/SpeakPanel.tsx`, `loadPreset` | on Load … rules, after a language name that has one |
| A duet's files (`?show=<id>`) | `src/ui/components/DuetPage.tsx` | only with `?show=` in the address; this site ships no shows |

Two more requests exist only inside the plugin (a DAW plugin that shows the same page from the
person's own computer): `src/ui/pluginState.ts` (`request`) and `src/ui/speech.ts`
(`followSpoken`, `/speech/…`). They go to the plugin on that computer, not to the internet.

The page links to GitHub (top bar, README), the plugin page to chimera.audio, and Rules to a
Wikipedia search for the typed language's phonology (`SpeakPanel.tsx`, `say-lang-link`). A link
loads nothing until it is clicked; the Wikipedia one puts the language name in its address, so
that name reaches Wikipedia only when the person opens it.

## Browser storage

`localStorage` only; no cookies (`document.cookie` is not used), no `sessionStorage`, no
IndexedDB. The host sent no `Set-Cookie` header when checked.

| Key | What | Where |
|---|---|---|
| `chimera.theme` | `light` or `dark` | `src/ui/App.tsx` (`ThemeToggle`), read in `index.html` before the page draws |
| `chimera.speakRules` | the reading rules, as CSV text | `src/ui/components/SpeakPanel.tsx` (`saveRules`) |
| `chimera-sing` | Sing's lyrics, language, tune, tempo and key | `src/ui/singing.ts` (`KEPT`) |
| `chimera-rig-playground` | the body-rig playground's view settings | `src/rig/playground.ts`, on the developer page `rig.html` only |

Each stays in that browser on that device, and the person can clear it with the site's data.
Every read and write is wrapped so a browser that refuses storage (a private window) still works.

## Files a person opens or saves

- **Load CSV** (`RulesEditor.tsx`, `load`): the file is read in the page with `File.text()`, turned
  into rules in `src/ui/rules.ts`, and kept in `chimera.speakRules`. It is not uploaded.
- **Save CSV** (`RulesEditor.tsx`, `save`): the page builds the file in memory (`Blob`) and the
  browser saves it to the person's device.
- **Record video** (Sing; `src/song/record.ts`): the browser's `MediaRecorder` records the drawn
  face (`canvas.captureStream`) and the synthesizer's own audio, not a microphone. The clip is
  offered to save, or to the device's share sheet (`navigator.share`) when the person presses
  Share (`SingPanel.tsx`).

## Devices and permissions

- No `getUserMedia`, `mediaDevices`, geolocation or contacts in the code. Beatbox's **Mic** button
  (`setMic`, `src/audio/AudioEngine.ts`) is a sound effect (a close microphone's bass and
  squash) applied to the synthesizer, not a microphone.
- **MIDI** (`src/ui/midi.ts`): `navigator.requestMIDIAccess({ sysex: false })`, only when the person
  turns MIDI on; notes from a keyboard play the voice and are not stored or sent.

## The host (outside the code)

GitHub Pages serves the site. GitHub, not this app, receives each visitor's request as any web
server does, IP address included, and handles it under GitHub's own privacy statement. The app's
owner does not see those logs.

## How it was checked

Searched the code for requests (`fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`,
`EventSource`), storage (`localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`),
devices (`getUserMedia`, `mediaDevices`, `geolocation`, `MediaRecorder`, `requestMIDIAccess`,
`clipboard`, `share`), analytics (`analytics`, `gtag`, `sentry`, `posthog`, `plausible`, Vercel
insights) and external URLs, then read each hit. On the live site: every request in the browser's
network log went to the site itself, and the response had no `Set-Cookie`.
