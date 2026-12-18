# RemoVoice

**Speak freely. We write it down.** RemoVoice is a browser-based voice transcription app from the Remostart product suite. Speak into your microphone and watch your words turn into clean, editable text in real time.

The interface mirrors the Remostart visual identity — dark navy surfaces, the signature `#0088FF` brand blue, Inter typography, glowing accents, rounded cards and the Remostart logo.

## Features

- **Live transcription** with the Web Speech API — final text plus a live "interim" preview while you speak
- **Editable transcript** — fix anything directly in the editor before exporting
- **Copy & download** — one click to copy, or export a timestamped `.txt` file
- **Multiple languages** — English (US/UK/India/Nigeria), Hindi, Spanish, French, German, Portuguese, Arabic, Chinese, Japanese
- **Live waveform & session timer** driven by the Web Audio API
- **Auto-saved transcript** — stored only in your browser's `localStorage`; clear it any time with **Clear**
- **Responsive** layout for desktop, tablet and mobile
- **No build step, no dependencies** — plain HTML, CSS and JavaScript

## Browser support

Voice recognition relies on the browser's built-in speech engine:

| Browser | Support |
| --- | --- |
| Google Chrome (desktop) | ✅ Full support |
| Microsoft Edge (desktop) | ✅ Full support |
| Safari (macOS / iOS) | ✅ Works (some languages vary) |
| Firefox | ❌ No `SpeechRecognition` — the app shows a friendly notice |

Microphone access requires **HTTPS** or **localhost**. Opening `index.html` directly via `file://` works in most desktop browsers, but serving it over `http://localhost` is recommended.

## Run locally

No dependencies to install. Pick whichever you prefer:

```powershell
# Option 1 — Python (already on most machines)
cd RemoVoice
python -m http.server 5500
# then open http://localhost:5500

# Option 2 — Node
npx serve .

# Option 3 — just open index.html in Chrome or Edge
```

Allow microphone access when your browser asks, tap the microphone button, and start speaking.

## Project structure

```
RemoVoice/
├── index.html              # App shell, workspace UI, sections
├── styles.css              # Remostart-branded design system & responsive layout
├── app.js                  # Speech recognition, waveform, export, persistence
├── assets/
│   ├── logo-white.svg      # Remostart logo (from remostart.app)
│   └── icon.png            # Favicon
├── .gitignore
└── README.md
```

## How it works

1. `app.js` creates a `SpeechRecognition` instance (`webkitSpeechRecognition` on Safari/Chrome) with `continuous` and `interimResults` enabled.
2. On start, a parallel `getUserMedia` stream feeds an `AnalyserNode` that drives the waveform canvas.
3. Final results are appended to the transcript; interim results appear in a live preview line.
4. If the browser ends recognition after a pause, the app restarts it automatically until you press **Stop**.
5. The transcript is persisted to `localStorage` and can be copied or downloaded as a `.txt` file.

## Privacy

RemoVoice does not record, upload or store audio files. Speech-to-text is performed by the browser's built-in speech engine (in Chrome/Edge this may use the browser vendor's online speech service). Transcripts never leave your device — they live only in this browser and can be wiped with **Clear**.

## Roadmap ideas

- Import an audio file and transcribe it (server-side Whisper integration)
- Speaker diarisation and timestamps
- Saved transcript history with search
- Download as `.srt` / `.docx`
- Streaming partial results from a custom backend for Firefox support

## Deploy

The app is fully static, so it deploys anywhere:

- **GitHub Pages** — push the repo, then *Settings → Pages → Deploy from branch → `main` / `root`*. `index.html` is the entry point.
- **Vercel / Netlify** — import the repo, no build command, output directory `.`.

---

Built for the Remostart product suite · [remostart.app](https://www.remostart.app)
