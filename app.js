/* =========================================================
   RemoVoice — voice to text, in the browser
   Uses the Web Speech API (SpeechRecognition) + Web Audio API
   for the live waveform. No audio leaves the page as a file.
   ========================================================= */

(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---- Elements ----
  const micBtn = $("#micBtn");
  const statusPill = $("#statusPill");
  const statusText = $("#statusText");
  const micHint = $("#micHint");
  const timerEl = $("#timer");
  const liveBadge = $("#liveBadge");
  const alertBox = $("#alertBox");
  const alertText = $("#alertText");
  const navStatus = $("#navStatus");
  const navStatusText = navStatus ? navStatus.querySelector("span:last-child") : null;

  const transcriptEl = $("#transcript");
  const interimEl = $("#interim");
  const langSelect = $("#langSelect");
  const waveCanvas = $("#wave");

  const copyBtn = $("#copyBtn");
  const downloadBtn = $("#downloadBtn");
  const clearBtn = $("#clearBtn");

  const wordCountEl = $("#wordCount");
  const charCountEl = $("#charCount");
  const sessionCountEl = $("#sessionCount");
  const toastEl = $("#toast");
  const yearEl = $("#year");

  // ---- Constants ----
  const STORAGE = {
    transcript: "removoice.transcript.v1",
    lang: "removoice.lang.v1",
    sessions: "removoice.sessions.v1",
  };

  // ---- State ----
  const state = {
    supported: !!SpeechRecognition,
    listening: false,
    fatal: false,
    finalText: "",
    interimText: "",
    lang: "en-US",
    sessions: 0,
    startedAt: 0,
    elapsedBefore: 0,
    timerId: null,
    restartTimer: null,
    recognition: null,
    audioCtx: null,
    analyser: null,
    freqData: null,
    stream: null,
    rafId: null,
    toastTimer: null,
    stopping: false,
  };

  // ---- Safe storage helpers ----
  function readStore(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (_) {
      /* storage can be unavailable in private/embedded contexts */
    }
  }

  // ---- Toast ----
  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 2400);
  }

  // ---- Alert box ----
  function showAlert(message, kind) {
    if (!alertBox || !alertText) return;
    alertText.textContent = message;
    alertBox.classList.toggle("is-info", kind === "info");
    alertBox.hidden = false;
  }

  function hideAlert() {
    if (alertBox) alertBox.hidden = true;
  }

  // ---- Status UI ----
  function setStatus(kind, text) {
    if (!statusPill) return;
    statusPill.classList.toggle("is-listening", kind === "listening");
    statusPill.classList.toggle("is-error", kind === "error");
    if (statusText) statusText.textContent = text;
  }

  function setNavStatus(ok, text) {
    if (!navStatus) return;
    navStatus.classList.toggle("is-warn", !ok);
    if (navStatusText) navStatusText.textContent = text;
  }

  // ---- Transcript render ----
  function appendFinal(piece) {
    const clean = piece.replace(/\s+/g, " ");
    if (!clean.trim()) return;
    const needsSpace = state.finalText && !/\s$/.test(state.finalText) && !/^[.,!?;:]/.test(clean);
    state.finalText += (needsSpace ? " " : "") + clean;
    state.interimText = "";
    renderTranscript();
    persistTranscript();
    updateCounts();
  }

  function renderTranscript() {
    if (transcriptEl.value !== state.finalText) {
      transcriptEl.value = state.finalText;
    }
    if (interimEl) interimEl.textContent = state.interimText;
    // keep newest text in view while listening
    if (state.listening) {
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
    }
  }

  function persistTranscript() {
    writeStore(STORAGE.transcript, state.finalText);
  }

  function updateCounts() {
    const text = state.finalText.trim();
    const words = text ? text.split(/\s+/).length : 0;
    if (wordCountEl) wordCountEl.textContent = String(words);
    if (charCountEl) charCountEl.textContent = String(state.finalText.length);
    if (sessionCountEl) sessionCountEl.textContent = String(state.sessions);
  }

  // ---- Timer ----
  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function tick() {
    const elapsed = state.elapsedBefore + (Date.now() - state.startedAt);
    if (timerEl) timerEl.textContent = formatTime(elapsed);
  }

  function startTimer() {
    state.elapsedBefore = 0;
    state.startedAt = Date.now();
    tick();
    clearInterval(state.timerId);
    state.timerId = setInterval(tick, 250);
  }

  function stopTimer() {
    clearInterval(state.timerId);
    state.timerId = null;
  }

  // ---- Recording UI ----
  function paintRecordingUI() {
    const on = state.listening;
    document.body.classList.toggle("is-listening", on);
    if (micBtn) {
      micBtn.classList.toggle("is-listening", on);
      micBtn.setAttribute("aria-pressed", String(on));
      micBtn.setAttribute("aria-label", on ? "Stop recording" : "Start recording");
    }
    if (liveBadge) liveBadge.hidden = !on;
  }

  // ---- Waveform (Web Audio API) ----
  function resizeCanvas() {
    if (!waveCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = waveCanvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (waveCanvas.width !== w || waveCanvas.height !== h) {
      waveCanvas.width = w;
      waveCanvas.height = h;
    }
  }

  async function startMeter() {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.stream = stream;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      state.audioCtx = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);
      state.analyser = analyser;
      state.freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch (_) {
      // Mic stream might already be held by SpeechRecognition;
      // the app still works without the visual meter.
    }
  }

  function stopMeter() {
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    if (state.audioCtx) {
      try { state.audioCtx.close(); } catch (_) {}
      state.audioCtx = null;
    }
    state.analyser = null;
    state.freqData = null;
  }

  function drawWave() {
    state.rafId = requestAnimationFrame(drawWave);
    if (!waveCanvas) return;
    resizeCanvas();

    const ctx = waveCanvas.getContext("2d");
    const W = waveCanvas.width;
    const H = waveCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const bars = W < 420 ? 28 : 44;
    const gap = Math.max(2, W * 0.004);
    const barW = (W - gap * (bars - 1)) / bars;
    const mid = H / 2;
    const minH = 2 * (window.devicePixelRatio || 1);
    const t = performance.now() / 420;

    if (state.analyser && state.freqData) {
      state.analyser.getByteFrequencyData(state.freqData);
    }

    for (let i = 0; i < bars; i++) {
      let level = 0;
      if (state.analyser && state.freqData) {
        // Map bars across the lower-mid frequencies where speech lives
        const idx = Math.floor((i / bars) * (state.freqData.length * 0.72));
        level = state.freqData[idx] / 255;
        // mirror symmetrically for a balanced look
        const mirror = Math.floor(((bars - 1 - i) / bars) * (state.freqData.length * 0.72));
        level = Math.max(level, state.freqData[mirror] / 255);
      }

      let h;
      if (state.listening) {
        const idlePulse = 0.12 + 0.06 * Math.sin(t + i * 0.55);
        h = Math.max(minH, H * (idlePulse + level * 0.78));
      } else {
        const rest = 0.06 + 0.03 * Math.sin(t * 0.5 + i * 0.4);
        h = Math.max(minH, H * rest);
      }

      const x = i * (barW + gap);
      const y = mid - h / 2;
      const grad = ctx.createLinearGradient(0, y, 0, y + h);
      grad.addColorStop(0, "rgba(19, 209, 255, 0.95)");
      grad.addColorStop(0.5, "rgba(0, 136, 255, 0.95)");
      grad.addColorStop(1, "rgba(19, 209, 255, 0.7)");

      ctx.fillStyle = state.listening ? grad : "rgba(0, 136, 255, 0.28)";
      const r = Math.min(barW / 2, 3 * (window.devicePixelRatio || 1));
      roundRect(ctx, x, y, barW, h, r);
      ctx.fill();
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  // ---- Speech recognition ----
  function errorMessage(code) {
    switch (code) {
      case "not-allowed":
      case "service-not-allowed":
        return "Microphone access is blocked. Click the microphone icon in your browser's address bar, allow access, then try again.";
      case "audio-capture":
        return "No microphone was found. Connect a microphone and try again.";
      case "network":
        return "The speech service couldn't be reached. Check your internet connection and try again.";
      case "language-not-supported":
        return "That language isn't supported by your browser's speech engine. Try another language.";
      case "no-speech":
        return "";
      default:
        return "Something went wrong while listening (" + code + "). Please try again.";
    }
  }

  function startListening() {
    if (!state.supported) {
      showAlert("This browser doesn't support live speech recognition. For the best experience, open RemoVoice in Google Chrome or Microsoft Edge.", "info");
      return;
    }
    if (state.listening) return;

    hideAlert();
    state.fatal = false;
    state.stopping = false;
    clearTimeout(state.restartTimer);

    const rec = new SpeechRecognition();
    rec.lang = state.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    state.recognition = rec;

    rec.onstart = function () {
      state.listening = true;
      paintRecordingUI();
      setStatus("listening", "Listening…");
      if (micHint) micHint.textContent = "Speak naturally — tap again to stop";
      startTimer();
    };

    rec.onresult = function (event) {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0] && result[0].transcript ? result[0].transcript : "";
        if (result.isFinal) {
          appendFinal(text);
        } else {
          interim += text;
        }
      }
      state.interimText = interim.trim();
      renderTranscript();
    };

    rec.onerror = function (event) {
      const code = event && event.error ? event.error : "unknown";
      if (code === "aborted" || code === "no-speech") {
        return; // benign; onend will decide whether to restart
      }
      const msg = errorMessage(code);
      if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture" || code === "language-not-supported") {
        state.fatal = true;
      }
      if (msg) {
        showAlert(msg, "error");
        setStatus("error", "Microphone unavailable");
        setNavStatus(false, "Needs attention");
      }
    };

    rec.onend = function () {
      if (state.listening && !state.fatal && !state.stopping) {
        // Chrome ends recognition after short silences — restart seamlessly.
        state.restartTimer = setTimeout(function () {
          if (!state.listening || state.fatal || state.stopping) return;
          try {
            rec.start();
          } catch (_) {
            finishSession();
          }
        }, 180);
        return;
      }
      finishSession();
    };

    try {
      rec.start();
    } catch (_) {
      showAlert("Couldn't start the microphone. Close other tabs using it and try again.", "error");
      finishSession();
      return;
    }

    startMeter();
  }

  function finishSession() {
    if (state.stopping) return;
    state.stopping = true;
    const wasListening = state.listening;

    state.listening = false;
    clearTimeout(state.restartTimer);
    stopTimer();
    stopMeter();

    // Commit any trailing interim words so nothing is lost on stop.
    if (state.interimText) {
      appendFinal(state.interimText);
      state.interimText = "";
    }
    renderTranscript();

    if (wasListening) {
      updateCounts();
    }

    paintRecordingUI();

    if (state.fatal) {
      if (micHint) micHint.textContent = "Check microphone permission and try again";
    } else {
      setStatus("idle", "Ready to listen");
      if (micHint) micHint.textContent = "Tap the microphone and start speaking";
      setNavStatus(true, "Browser ready");
      if (wasListening) toast("Recording stopped");
    }

    state.recognition = null;
    state.stopping = false;
  }

  function stopListening() {
    state.listening = false;
    clearTimeout(state.restartTimer);
    if (state.recognition) {
      try { state.recognition.stop(); } catch (_) {}
    }
    // Safety net: if the engine never fires onend, finalize anyway.
    setTimeout(function () {
      if (!state.stopping && !state.listening) finishSession();
    }, 700);
  }

  function toggleListening() {
    if (state.listening) {
      stopListening();
    } else {
      startListening();
    }
  }

  // ---- Transcript actions ----
  async function copyTranscript() {
    const text = state.finalText.trim();
    if (!text) {
      toast("Nothing to copy yet — start speaking first");
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("no clipboard api");
      }
    } catch (_) {
      transcriptEl.focus();
      transcriptEl.select();
      try { document.execCommand("copy"); } catch (__) {}
      window.getSelection && window.getSelection().removeAllRanges();
    }
    toast("Transcript copied");
  }

  function downloadTranscript() {
    const text = state.finalText.trim();
    if (!text) {
      toast("Nothing to download yet — start speaking first");
      return;
    }
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp =
      now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) +
      "-" + pad(now.getHours()) + pad(now.getMinutes());
    const blob = new Blob([text + "\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "removoice-transcript-" + stamp + ".txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Transcript downloaded");
  }

  function clearTranscript() {
    const hadText = state.finalText.length > 0 || state.interimText.length > 0;
    state.finalText = "";
    state.interimText = "";
    renderTranscript();
    persistTranscript();
    updateCounts();
    toast(hadText ? "Transcript cleared" : "Transcript is already empty");
  }

  // ---- Language ----
  function applyLanguage(lang, restartIfListening) {
    state.lang = lang;
    writeStore(STORAGE.lang, lang);
    if (restartIfListening && state.listening && state.recognition) {
      toast("Switching language…");
      const rec = state.recognition;
      state.listening = false;
      try { rec.stop(); } catch (_) {}
      setTimeout(function () {
        state.stopping = false;
        state.listening = false;
        startListening();
      }, 550);
    }
  }

  // ---- Init ----
  function init() {
    if (yearEl) yearEl.textContent = String(new Date().getFullYear());

    // Restore saved transcript, sessions and language
    state.finalText = readStore(STORAGE.transcript, "");
    state.sessions = parseInt(readStore(STORAGE.sessions, "0"), 10) || 0;
    const savedLang = readStore(STORAGE.lang, "en-US");
    if (langSelect && savedLang && Array.prototype.some.call(langSelect.options, (o) => o.value === savedLang)) {
      langSelect.value = savedLang;
    }
    state.lang = langSelect ? langSelect.value : savedLang;

    renderTranscript();
    updateCounts();
    paintRecordingUI();
    setStatus("idle", "Ready to listen");

    if (!state.supported) {
      setNavStatus(false, "Browser unsupported");
      if (micBtn) {
        micBtn.classList.add("is-disabled");
        micBtn.setAttribute("aria-disabled", "true");
      }
      if (micHint) micHint.textContent = "Live speech needs Chrome, Edge or Safari";
      setStatus("error", "Not supported here");
      showAlert(
        "Live voice transcription isn't available in this browser. For the best experience, open RemoVoice in Google Chrome or Microsoft Edge on desktop.",
        "info"
      );
    }

    // Events
    if (micBtn) micBtn.addEventListener("click", toggleListening);
    if (transcriptEl) {
      transcriptEl.addEventListener("input", function () {
        state.finalText = transcriptEl.value;
        persistTranscript();
        updateCounts();
      });
    }
    if (langSelect) {
      langSelect.addEventListener("change", function () {
        applyLanguage(langSelect.value, true);
      });
    }
    if (copyBtn) copyBtn.addEventListener("click", copyTranscript);
    if (downloadBtn) downloadBtn.addEventListener("click", downloadTranscript);
    if (clearBtn) clearBtn.addEventListener("click", clearTranscript);

    // Stop microphone when leaving the page
    window.addEventListener("beforeunload", function () {
      state.listening = false;
      if (state.recognition) {
        try { state.recognition.abort(); } catch (_) {}
      }
      stopMeter();
    });

    // Pause recognition cleanly when tab is hidden for a long time is handled by browser;
    // nothing else to do here.

    // Waveform loop
    if (state.rafId) cancelAnimationFrame(state.rafId);
    drawWave();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
