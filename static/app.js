/* ==========================================================================
   VoiceClone frontend — record → clone → chat
   No frameworks, no build step, works offline.
   ========================================================================== */

(() => {
  "use strict";

  // ------------------------------------------------------------------ utils
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const truncate = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const fmtTime = (seconds) => {
    const s = Math.max(0, Math.round(seconds || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  const MIME_CANDIDATES = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];

  function pickMime() {
    if (typeof MediaRecorder === "undefined") return "";
    return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) || "";
  }

  function extForMime(mime) {
    if (!mime) return ".webm";
    if (mime.includes("ogg")) return ".ogg";
    if (mime.includes("mp4")) return ".m4a";
    return ".webm";
  }

  // ---------------------------------------------------------------- elements
  const screens = {
    intro: $("screen-intro"),
    record: $("screen-record"),
    clone: $("screen-clone"),
    chat: $("screen-chat"),
  };

  const pill = $("engine-pill");
  const engineText = $("engine-text");

  const promptCounter = $("prompt-counter");
  const promptText = $("prompt-text");
  const timerEl = $("timer");
  const countdownEl = $("countdown");
  const meterEl = $("meter");
  const meterCaption = $("meter-caption");
  const recordActions = $("record-actions");
  const btnRecord = $("btn-record");
  const btnNext = $("btn-next");
  const btnStop = $("btn-stop");
  const btnBack = $("btn-back");
  const previewEl = $("preview");
  const previewAudio = $("preview-audio");
  const qualityEl = $("quality");
  const btnRedo = $("btn-redo");
  const btnUse = $("btn-use");

  const cloneTitle = $("clone-title");
  const cloneSub = $("clone-sub");
  const cloneSteps = [...$("clone-steps").children];
  const btnCloneBack = $("btn-clone-back");

  const chatEl = $("chat");
  const voiceSub = $("voice-sub");
  const btnListenRef = $("btn-listen-ref");
  const btnReadText = $("btn-read-text");
  const btnNewVoice = $("btn-new-voice");
  const btnCall = $("btn-call");
  const callBar = $("call-bar");
  const callStatus = $("call-status");
  const callTranscript = $("call-transcript");
  const callTimer = $("call-timer");
  const btnCallEnd = $("btn-call-end");
  const btnMeeting = $("btn-meeting");
  const meetingOverlay = $("meeting-overlay");
  const meetingSetup = $("meeting-setup");
  const meetingText = $("meeting-text");
  const meetingGenerate = $("meeting-generate");
  const meetingLoading = $("meeting-loading");
  const meetingLoadingText = $("meeting-loading-text");
  const meetingPresent = $("meeting-present");
  const meetingCount = $("meeting-count");
  const meetingSentence = $("meeting-sentence");
  const meetingProgressFill = $("meeting-progress-fill");
  const meetingPrev = $("meeting-prev");
  const meetingNext = $("meeting-next");
  const meetingPlay = $("meeting-play");
  const meetingEdit = $("meeting-edit");
  const meetingClose = $("meeting-close");
  const meetingSub = $("meeting-sub");
  const engineBar = $("engine-bar");
  const engineSeg = $("engine-seg");
  const langSelect = $("lang-select");
  const langGroup = $("lang-group");
  const engineNote = $("engine-note");
  const inputEl = $("input");
  const btnSend = $("btn-send");
  const btnMic = $("btn-mic");
  const composerHint = $("composer-hint");

  const textDialog = $("text-dialog");
  const textInput = $("text-input");

  const toastEl = $("toast");

  // ------------------------------------------------------------------ state
  const state = {
    prompts: [],
    greeting: "",
    voiceId: null,
    voiceDuration: 0,
    history: [],
    busy: false,
    engine: null,      // "sarvam" (Indian, cloud) | "local" (XTTS, offline)
    language: null,    // BCP-47 code for Sarvam speech
    speech: null,      // last /api/status speech block
    sarvamOk: true,    // whether this clone exists on Sarvam
    sarvamError: null,
    streamController: null,
  };

  // --------------------------------------------------------------- ui utils
  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle("is-active", key === name);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  let toastTimer = 0;
  function toast(message, ms = 4200) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    requestAnimationFrame(() => toastEl.classList.add("is-visible"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("is-visible");
      setTimeout(() => { toastEl.hidden = true; }, 300);
    }, ms);
  }

  function chip(text, kind = "") {
    return `<span class="qchip ${kind}">${text}</span>`;
  }

  // --------------------------------------------------------- engine status
  async function pollStatus() {
    try {
      const res = await fetch("/api/status");
      if (!res.ok) throw new Error("bad status");
      renderStatus(await res.json());
    } catch {
      pill.dataset.state = "error";
      engineText.textContent = "server unreachable";
      pill.title = "The local server is not responding.";
    }
  }

  function renderStatus(status) {
    if (status.speech) applySpeechStatus(status.speech);

    const speech = status.speech || {};
    const sarvamEnabled = !!(speech.sarvam && speech.sarvam.enabled);
    const localEngine = (speech.default_engine || "local") === "local";
    // With Sarvam enabled, the local XTTS model is optional: it loads on demand.
    const keys = sarvamEnabled && !localEngine ? ["llm", "asr"] : ["tts", "llm", "asr"];

    const problem = keys.find((k) => ["error", "missing"].includes(status[k].status));
    if (problem) {
      pill.dataset.state = "error";
      engineText.textContent =
        problem === "llm" ? "Assistant unavailable" : "Voice service unavailable";
      pill.title = "A required service could not start.";
      return;
    }

    const loading = keys.find((k) => ["idle", "loading"].includes(status[k].status));
    if (loading) {
      pill.dataset.state = "loading";
      engineText.textContent = "Preparing…";
      pill.title = "Getting the voice experience ready.";
      return;
    }

    pill.dataset.state = "ready";
    engineText.textContent = "Ready";
    pill.title = "Voice cloning and the assistant are ready.";
  }

  function populateLanguages(languages) {
    if (langSelect.dataset.ready === "1") return;
    const entries = Object.entries(languages || {});
    if (!entries.length) return;
    langSelect.innerHTML = "";
    entries.forEach(([code, label]) => {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = label;
      langSelect.appendChild(option);
    });
    langSelect.dataset.ready = "1";
  }

  function applySpeechStatus(speech) {
    state.speech = speech;
    const sarvamEnabled = !!(speech.sarvam && speech.sarvam.enabled);

    if (!state.engine) {
      state.engine =
        sarvamEnabled && speech.default_engine === "sarvam" ? "sarvam" : "local";
    }
    if (!state.language) state.language = speech.default_language || "en-IN";

    if (!sarvamEnabled) {
      engineBar.hidden = true;
      if (state.engine === "sarvam") state.engine = "local";
      return;
    }

    engineBar.hidden = false;
    populateLanguages(speech.languages);

    const sarvamButton = engineSeg.querySelector('[data-engine="sarvam"]');
    sarvamButton.disabled = state.sarvamOk === false;
    sarvamButton.title = state.sarvamOk === false ? "Cloud voice is unavailable" : "";
    if (state.engine === "sarvam" && state.sarvamOk === false) state.engine = "local";

    syncEngineUI();
  }

  function languageLabel() {
    const languages = (state.speech && state.speech.languages) || {};
    return languages[state.language] || state.language || "en-IN";
  }

  function updateHint() {
    if (state.engine === "sarvam") {
      engineNote.innerHTML = "<strong>Cloud</strong>";
      composerHint.textContent = `Answers are spoken in ${languageLabel()} with your cloned voice.`;
    } else {
      engineNote.innerHTML = "<strong>On-device</strong>";
      composerHint.textContent =
        "Answers are written on this device and spoken in your cloned voice.";
    }
    if (state.speech?.sarvam?.status === "error") {
      engineNote.innerHTML = '<span style="color:var(--danger)">Cloud unavailable</span>';
    }
  }

  function syncEngineUI() {
    [...engineSeg.children].forEach((button) => {
      button.classList.toggle("is-active", button.dataset.engine === state.engine);
    });
    const sarvamMode = state.engine === "sarvam";
    langSelect.disabled = !sarvamMode;
    langGroup.classList.toggle("is-off", !sarvamMode);
    if (state.language) langSelect.value = state.language;
    updateHint();
  }

  // ------------------------------------------------------------- audio player
  const player = {
    audio: new Audio(),
    queue: [],
    current: null,
    owner: null,
    listeners: [],

    push(items, owner) {
      this.queue.push(...items.map((item) => ({ ...item, owner })));
      if (!this.current) this.next();
    },

    playFrom(items, index, owner) {
      this.stop();
      const copy = items.map((item) => ({ ...item, owner }));
      this.queue = copy.slice(index + 1);
      this.start(copy[index]);
    },

    start(item) {
      if (!item) { this.current = null; this.owner = null; this.notify(); return; }
      this.current = item;
      this.owner = item.owner;
      this.audio.src = item.url;
      this.audio.play().catch(() => this.notify());
      this.notify();
    },

    next() {
      const item = this.queue.shift();
      if (item) this.start(item);
      else { this.current = null; this.owner = null; this.notify(); }
    },

    stop() {
      this.queue = [];
      this.current = null;
      this.owner = null;
      this.audio.pause();
      this.audio.removeAttribute("src");
      stopViz();
      this.notify();
    },

    toggle() {
      if (!this.current) return;
      if (this.audio.paused) this.audio.play().catch(() => {});
      else this.audio.pause();
      this.notify();
    },

    on(fn) { this.listeners.push(fn); },

    notify() { this.listeners.forEach((fn) => fn(this)); },
  };

  player.audio.addEventListener("ended", () => { stopViz(); player.current = null; player.next(); });
  player.audio.addEventListener("timeupdate", () => player.notify());
  player.audio.addEventListener("play", () => { setupViz(); startViz(); player.notify(); });
  player.audio.addEventListener("pause", () => { stopViz(); player.notify(); });

  // Live visualiser for the sentence that is playing.
  const viz = { ctx: null, analyser: null, data: null, raf: 0 };

  function setupViz() {
    if (viz.ctx) {
      viz.ctx.resume?.().catch(() => {});
      return;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(player.audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      ctx.resume?.().catch(() => {});
      viz.ctx = ctx;
      viz.analyser = analyser;
      viz.data = new Uint8Array(analyser.frequencyBinCount);
    } catch (error) {
      viz.ctx = null; // keep playing without the visualiser
    }
  }

  function startViz() {
    if (!viz.analyser || viz.raf) return;
    const tick = () => {
      viz.raf = requestAnimationFrame(tick);
      const owner = player.owner;
      if (!owner) return;
      viz.analyser.getByteFrequencyData(viz.data);
      const bars = owner.el.querySelectorAll(".viz i");
      for (let i = 0; i < bars.length; i++) {
        const value = viz.data[3 + i * 3] / 255;
        bars[i].style.height = `${Math.max(14, Math.min(100, value * 130))}%`;
      }
    };
    viz.raf = requestAnimationFrame(tick);
  }

  function stopViz() {
    cancelAnimationFrame(viz.raf);
    viz.raf = 0;
    document.querySelectorAll(".viz i").forEach((bar) => {
      bar.style.height = "18%";
    });
  }

  function updatePlayers() {
    document.querySelectorAll(".msg.assistant").forEach((el) => {
      const msg = el._msg;
      if (!msg || !msg.audios.length) return;

      const row = el.querySelector(".player-row");
      const playIcon = el.querySelector(".ic-play");
      const pauseIcon = el.querySelector(".ic-pause");
      const progress = el.querySelector(".progress i");
      const timeEl = el.querySelector(".player-time");
      const chips = [...el.querySelectorAll(".chip")];

      const isOwner = player.owner === msg && !!player.current;
      const isPlaying = isOwner && !player.audio.paused;

      el.classList.toggle("is-speaking", isPlaying);

      playIcon.hidden = isPlaying;
      pauseIcon.hidden = !isPlaying;

      if (isOwner) {
        const dur = player.audio.duration || player.current.duration || 0;
        const cur = player.audio.currentTime || 0;
        progress.style.width = dur ? `${clamp((cur / dur) * 100, 0, 100)}%` : "0%";
        timeEl.textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
      } else {
        progress.style.width = "0%";
        const total = msg.audios.reduce((sum, a) => sum + (a.duration || 0), 0);
        timeEl.textContent = total ? `${fmtTime(total)} total` : "ready";
      }

      chips.forEach((chipEl, index) => {
        const active = isOwner && player.current.index === index;
        chipEl.classList.toggle("is-playing", active);
      });

      row.dataset.state = isPlaying ? "playing" : "idle";
    });
  }

  player.on(updatePlayers);

  // ---------------------------------------------------------------- messages
  function maybeScroll(force = false) {
    const nearBottom =
      chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 180;
    if (force || nearBottom) chatEl.scrollTop = chatEl.scrollHeight;
  }

  function addUserMessage(text) {
    const el = document.createElement("div");
    el.className = "msg user";
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    const body = document.createElement("div");
    body.className = "msg-text";
    body.textContent = text;
    bubble.appendChild(body);
    el.appendChild(bubble);
    chatEl.appendChild(el);
    maybeScroll(true);
  }

  function addAssistantMessage(initialText = "") {
    const el = document.createElement("div");
    el.className = "msg assistant";
    el.innerHTML = `
      <div class="msg-avatar" aria-hidden="true">◈</div>
      <div class="bubble">
        <div class="typing"><i></i><i></i><i></i></div>
        <div class="msg-text"></div>
        <div class="player-row" hidden>
          <button class="round-btn" data-act="toggle" aria-label="Play or pause">
            <svg class="ic-play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            <svg class="ic-pause" viewBox="0 0 24 24" fill="currentColor" hidden><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
          </button>
          <div class="progress"><i></i></div>
          <span class="player-time">0:00</span>
          <div class="viz" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        </div>
        <div class="chips"></div>
        <div class="spoken-text" hidden></div>
        <div class="msg-status"></div>
      </div>`;

    const textEl = el.querySelector(".msg-text");
    const typingEl = el.querySelector(".typing");
    const rowEl = el.querySelector(".player-row");
    const chipsEl = el.querySelector(".chips");
    const spokenEl = el.querySelector(".spoken-text");
    const statusEl = el.querySelector(".msg-status");
    const toggleBtn = el.querySelector(".round-btn");

    const msg = {
      role: "assistant",
      text: initialText,
      audios: [],
      el,

      appendText(chunk) {
        typingEl.hidden = true;
        msg.text += chunk;
        textEl.textContent = msg.text;
        maybeScroll();
      },

      setText(text) {
        typingEl.hidden = true;
        msg.text = text;
        textEl.textContent = text;
        maybeScroll();
      },

      addAudio(event) {
        typingEl.hidden = true;
        const index = msg.audios.length;
        const item = {
          url: event.url,
          text: event.text,
          duration: event.duration || 0,
          index,
        };
        msg.audios.push(item);
        rowEl.hidden = false;
        statusEl.textContent = "";

        const chipEl = document.createElement("button");
        chipEl.type = "button";
        chipEl.className = "chip";
        chipEl.title = event.text;
        chipEl.textContent = `${index + 1}. ${truncate(event.text, 26)}`;
        chipEl.addEventListener("click", () => player.playFrom(msg.audios, index, msg));
        chipsEl.appendChild(chipEl);

        // When Sarvam translated the sentence, show what was actually spoken.
        if (event.spoken_text && event.spoken_text !== event.text) {
          spokenEl.hidden = false;
          spokenEl.textContent = spokenEl.textContent
            ? `${spokenEl.textContent} ${event.spoken_text}`
            : event.spoken_text;
        }

        player.push([item], msg);
        updatePlayers();
        maybeScroll();
      },

      setStatus(text) {
        if (!msg.audios.length) statusEl.textContent = text;
      },

      showError(text) {
        typingEl.hidden = true;
        const err = document.createElement("div");
        err.className = "msg-error";
        err.textContent = text;
        el.querySelector(".bubble").appendChild(err);
        maybeScroll();
      },

      finish() {
        typingEl.hidden = true;
        if (!msg.text && !msg.audios.length) {
          textEl.textContent = "I could not produce an answer.";
        }
        statusEl.textContent = "";
        updatePlayers();
      },
    };

    if (initialText) {
      textEl.textContent = initialText;
      typingEl.hidden = true;
    }

    toggleBtn.addEventListener("click", () => {
      if (player.owner === msg && player.current) player.toggle();
      else if (msg.audios.length) player.playFrom(msg.audios, 0, msg);
    });

    el._msg = msg;
    chatEl.appendChild(el);
    maybeScroll(true);
    return msg;
  }

  function addSuggestions() {
    hideSuggestions();
    const wrap = document.createElement("div");
    wrap.className = "suggestions";
    wrap.id = "suggestions";
    [
      "Tell me something surprising about the ocean.",
      "What can you do?",
      "Say something encouraging.",
    ].forEach((text) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "suggestion";
      b.textContent = text;
      b.addEventListener("click", () => ask(text));
      wrap.appendChild(b);
    });
    chatEl.appendChild(wrap);
    maybeScroll(true);
  }

  function hideSuggestions() {
    $("suggestions")?.remove();
  }

  // ------------------------------------------------------------ streaming API
  async function streamGenerate(payload, msg) {
    const controller = new AbortController();
    state.streamController = controller;

    let response;
    try {
      response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      if (error.name !== "AbortError") {
        msg.showError("Cannot reach the server — is it still running?");
      }
      state.streamController = null;
      return "";
    }

    if (!response.ok || !response.body) {
      let detail = `Generation failed (${response.status}).`;
      try {
        const data = await response.json();
        detail = data.detail || detail;
      } catch { /* ignore */ }
      msg.showError(detail);
      state.streamController = null;
      return "";
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let event;
          try { event = JSON.parse(line); } catch { continue; }
          handleEvent(event, msg);
        }
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        msg.showError("The connection dropped while generating the answer.");
      }
    }

    state.streamController = null;
    msg.finish();
    return msg.text;
  }

  function handleEvent(event, msg) {
    switch (event.type) {
      case "delta":
        msg.appendText(event.text);
        break;
      case "answer":
        msg.setText(event.text || msg.text);
        break;
      case "audio":
        msg.addAudio(event);
        break;
      case "progress":
        msg.setStatus(event.message);
        break;
      case "error":
        msg.showError(event.message);
        break;
      case "done":
        msg.finish();
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ record
  const rec = {
    stream: null,
    recorder: null,
    chunks: [],
    mime: "",
    startedAt: 0,
    duration: 0,
    active: false,
    discard: false,
    blob: null,
    objectUrl: null,
    ctx: null,
    analyser: null,
    raf: 0,
    timer: 0,
    autoStop: 0,
    promptIndex: 0,
    levels: [],
  };

  function buildMeterBars(count = 30) {
    meterEl.innerHTML = "";
    for (let i = 0; i < count; i++) meterEl.appendChild(document.createElement("i"));
  }

  function resetMeter() {
    [...meterEl.children].forEach((bar) => {
      bar.style.transform = "scaleY(0.06)";
      bar.style.opacity = "0.45";
    });
    meterCaption.textContent = "Microphone idle";
    meterCaption.classList.remove("is-live");
  }

  async function requestMic() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("This browser does not support microphone capture.");
    }
    return navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
        sampleRate: 48000,
      },
    });
  }

  function setupAnalyser(stream) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.72;
    source.connect(analyser);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    analyser.connect(mute);
    mute.connect(ctx.destination);
    return { ctx, analyser };
  }

  function meterLoop() {
    if (!rec.analyser) return;
    const bars = meterEl.children;
    const freq = new Uint8Array(rec.analyser.frequencyBinCount);
    rec.analyser.getByteFrequencyData(freq);
    const usable = 240; // ignore the empty top half of the spectrum

    for (let i = 0; i < bars.length; i++) {
      const lo = Math.floor(Math.pow(i / bars.length, 1.6) * usable);
      const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / bars.length, 1.6) * usable));
      let sum = 0;
      for (let b = lo; b < hi; b++) sum += freq[b];
      const value = sum / (hi - lo) / 255;
      const scale = clamp(Math.pow(value, 1.25) * 1.2, 0.06, 1);
      bars[i].style.transform = `scaleY(${scale})`;
      bars[i].style.opacity = "0.92";
    }

    const time = new Uint8Array(rec.analyser.fftSize);
    rec.analyser.getByteTimeDomainData(time);
    let energy = 0;
    for (let i = 0; i < time.length; i++) {
      const v = (time[i] - 128) / 128;
      energy += v * v;
    }
    rec.levels.push(Math.sqrt(energy / time.length));

    rec.raf = requestAnimationFrame(meterLoop);
  }

  function updateTimer() {
    timerEl.textContent = fmtTime((performance.now() - rec.startedAt) / 1000);
  }

  function setPrompt(index) {
    rec.promptIndex = index;
    const total = state.prompts.length || 6;
    if (index < 0 || index >= total) {
      promptCounter.textContent = `${total} sentences · about 30 seconds`;
      promptText.textContent = "Press start, then read each sentence as it appears.";
      return;
    }
    promptCounter.textContent = `Sentence ${index + 1} of ${total}`;
    promptText.textContent = state.prompts[index];
    btnNext.textContent = index === total - 1 ? "Finish" : "Next sentence →";
  }

  async function countdown(from = 3) {
    countdownEl.hidden = false;
    for (let n = from; n > 0; n--) {
      countdownEl.innerHTML = `<span>${n}</span>`;
      await sleep(750);
    }
    countdownEl.hidden = true;
  }

  async function beginRecording() {
    if (rec.active) return;
    btnRecord.disabled = true;
    btnRecord.textContent = "Opening microphone…";
    try {
      rec.stream = await requestMic();
    } catch (err) {
      btnRecord.disabled = false;
      btnRecord.textContent = "Start recording";
      toast(
        err && err.name === "NotAllowedError"
          ? "Microphone permission was blocked — allow it in the browser and try again."
          : "No microphone found. Connect one and try again."
      );
      return;
    }

    const { ctx, analyser } = setupAnalyser(rec.stream);
    rec.ctx = ctx;
    rec.analyser = analyser;
    resetMeter();
    meterCaption.textContent = "Get ready…";
    meterCaption.classList.add("is-live");
    btnRecord.textContent = "Get ready…";

    await countdown(3);
    // The user may have cancelled during the countdown.
    if (!rec.stream || !screens.record.classList.contains("is-active")) return;
    startRecorder();
  }

  function startRecorder() {
    rec.chunks = [];
    rec.levels = [];
    rec.mime = pickMime();
    rec.recorder = new MediaRecorder(
      rec.stream,
      rec.mime ? { mimeType: rec.mime, audioBitsPerSecond: 128000 } : undefined
    );
    rec.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) rec.chunks.push(event.data);
    };
    rec.recorder.onstop = () => finishRecording();
    rec.recorder.start(250);

    rec.startedAt = performance.now();
    rec.active = true;

    btnRecord.disabled = false;
    btnRecord.hidden = true;
    btnStop.hidden = false;
    btnNext.hidden = false;
    previewEl.hidden = true;
    timerEl.classList.add("is-live");
    timerEl.textContent = "0:00";
    meterCaption.textContent = "Listening — read the sentence below";
    meterCaption.classList.add("is-live");

    setPrompt(0);
    updateTimer();
    rec.timer = setInterval(updateTimer, 150);
    rec.autoStop = setTimeout(stopRecording, 60000);
    rec.raf = requestAnimationFrame(meterLoop);
  }

  function stopRecording() {
    if (!rec.active) return;
    rec.active = false;
    clearInterval(rec.timer);
    clearTimeout(rec.autoStop);
    cancelAnimationFrame(rec.raf);
    btnStop.hidden = true;
    btnNext.hidden = true;
    btnRecord.hidden = false;
    btnRecord.textContent = "Start recording";
    timerEl.classList.remove("is-live");
    meterCaption.textContent = "Processing recording…";
    try { rec.recorder.stop(); } catch { finishRecording(); }
  }

  function cleanupMic() {
    if (rec.stream) rec.stream.getTracks().forEach((track) => track.stop());
    if (rec.ctx) rec.ctx.close().catch(() => {});
    rec.stream = null;
    rec.ctx = null;
    rec.analyser = null;
  }

  function finishRecording() {
    const discarded = rec.discard;
    rec.discard = false;
    cleanupMic();
    rec.active = false;
    cancelAnimationFrame(rec.raf);
    resetMeter();

    if (discarded) {
      resetRecordScreen();
      return;
    }

    rec.duration = (performance.now() - rec.startedAt) / 1000;
    rec.blob = new Blob(rec.chunks, { type: rec.mime || "audio/webm" });
    if (rec.objectUrl) URL.revokeObjectURL(rec.objectUrl);
    rec.objectUrl = URL.createObjectURL(rec.blob);
    previewAudio.src = rec.objectUrl;

    const avgLevel = rec.levels.length
      ? rec.levels.reduce((a, b) => a + b, 0) / rec.levels.length
      : 0;

    const chips = [];
    const durationKind = rec.duration >= 12 ? "ok" : rec.duration >= 6 ? "warn" : "bad";
    chips.push(chip(`${rec.duration.toFixed(1)}s recorded`, durationKind));
    chips.push(
      avgLevel < 0.01
        ? chip("mic level low", "warn")
        : chip("mic level good", "ok")
    );
    if (rec.duration < 6) chips.push(chip("too short — aim for 15s or more", "bad"));
    if (rec.duration >= 30) chips.push(chip("enough audio for a clone", "ok"));
    qualityEl.innerHTML = chips.join("");

    recordActions.hidden = true;
    previewEl.hidden = false;
    btnUse.disabled = rec.duration < 5;
    btnUse.textContent = "Use this voice →";
    meterCaption.textContent = "Recording finished — listen back";
  }

  function resetRecordScreen() {
    recordActions.hidden = false;
    previewEl.hidden = true;
    previewAudio.removeAttribute("src");
    qualityEl.innerHTML = "";
    timerEl.textContent = "0:00";
    btnRecord.disabled = false;
    btnRecord.hidden = false;
    btnRecord.textContent = "Start recording";
    btnStop.hidden = true;
    btnNext.hidden = true;
    setPrompt(-1);
    resetMeter();
  }

  function cancelRecording() {
    if (rec.active && rec.recorder) {
      rec.discard = true;
      stopRecording();
    } else {
      cleanupMic();
      resetRecordScreen();
    }
    showScreen("intro");
  }

  // ------------------------------------------------------------------- clone
  let cloneTimer = 0;

  function startCloneProgress() {
    cloneTitle.textContent = "Cloning your voice…";
    if (orbClone) orbClone.setState("thinking");
    cloneSteps.forEach((li) => li.classList.remove("is-active", "is-done"));
    cloneSub.textContent = "Analysing the recording";
    btnCloneBack.hidden = true;
    btnCloneBack.onclick = null;

    let step = 0;
    cloneSteps[0]?.classList.add("is-active");
    clearInterval(cloneTimer);
    cloneTimer = setInterval(() => {
      if (step >= cloneSteps.length - 1) return;
      cloneSteps[step].classList.remove("is-active");
      cloneSteps[step].classList.add("is-done");
      step += 1;
      cloneSteps[step].classList.add("is-active");
      cloneSub.textContent = cloneSteps[step].textContent;
    }, 700);
  }

  function finishCloneProgress() {
    clearInterval(cloneTimer);
    cloneSteps.forEach((li) => {
      li.classList.remove("is-active");
      li.classList.add("is-done");
    });
    cloneSub.textContent = "Voice ready";
  }

  function cloneFailed(message) {
    clearInterval(cloneTimer);
    cloneTitle.textContent = "Something went wrong";
    cloneSub.textContent = message;
    btnCloneBack.hidden = false;
    btnCloneBack.onclick = () => {
      cloneTitle.textContent = "Cloning your voice…";
      showScreen("record");
    };
  }

  async function submitVoice() {
    if (!rec.blob) return;
    if (rec.duration < 5) {
      toast("That recording is too short — please read at least two sentences.");
      return;
    }

    showScreen("clone");
    startCloneProgress();

    const form = new FormData();
    form.append("file", rec.blob, `voice${extForMime(rec.mime)}`);

    try {
      const response = await fetch("/api/clone", { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || "Could not process the recording.");
      }
      finishCloneProgress();
      await sleep(650);
      startChat(data);
    } catch (error) {
      cloneFailed(error.message);
    }
  }

  // -------------------------------------------------------------------- chat
  function startChat(clone) {
    state.voiceId = clone.voice_id;
    state.voiceDuration = clone.duration;
    state.history = [];
    state.busy = false;

    const sarvamInfo = clone.engines && clone.engines.sarvam;
    if (sarvamInfo) {
      state.sarvamOk = !!sarvamInfo.available;
      state.sarvamError = sarvamInfo.error || null;
      if (!state.sarvamOk && state.engine === "sarvam") {
        state.engine = "local";
        toast("Cloud voice is unavailable — switched to on-device mode.");
      }
    }
    syncEngineUI();

    voiceSub.textContent = `ready · ${clone.duration.toFixed(1)}s sample`;

    chatEl.innerHTML = "";
    player.stop();
    showScreen("chat");

    const greeting = state.greeting || "Hello! This is my cloned voice.";
    const msg = addAssistantMessage(greeting);
    msg.setStatus("Preparing your voice…");
    streamGenerate(
      {
        voice_id: state.voiceId,
        text: greeting,
        engine: state.engine,
        language: state.language,
      },
      msg
    );

    addSuggestions();
    inputEl.focus();
  }

  async function ask(question) {
    const text = (question || "").trim();
    if (!text) return;
    if (!state.voiceId) {
      toast("Record your voice first.");
      return;
    }
    if (state.busy) {
      toast("One answer at a time — wait for the current one to finish.");
      return;
    }

    hideSuggestions();
    player.stop();
    state.busy = true;
    btnSend.disabled = true;

    addUserMessage(text);
    inputEl.value = "";
    composerHint.textContent = "Thinking…";

    const msg = addAssistantMessage("");
    const history = state.history.slice(-6);

    const answer = await streamGenerate(
      {
        voice_id: state.voiceId,
        question: text,
        history,
        engine: state.engine,
        language: state.language,
      },
      msg
    );

    state.history.push({ role: "user", content: text });
    state.history.push({ role: "assistant", content: answer || "" });
    state.busy = false;
    btnSend.disabled = false;
    composerHint.textContent =
      "Answers are written by a local AI and spoken in your cloned voice.";
  }

  // ---------------------------------------------------------- question by mic
  class SimpleRecorder {
    constructor(stream) {
      this.stream = stream;
      this.chunks = [];
      this.mime = pickMime();
    }

    start() {
      this.media = new MediaRecorder(
        this.stream,
        this.mime ? { mimeType: this.mime, audioBitsPerSecond: 128000 } : undefined
      );
      this.media.ondataavailable = (event) => {
        if (event.data && event.data.size) this.chunks.push(event.data);
      };
      this.media.start(200);
    }

    stop() {
      return new Promise((resolve) => {
        this.media.onstop = () => {
          const blob = new Blob(this.chunks, { type: this.mime || "audio/webm" });
          this.stream.getTracks().forEach((track) => track.stop());
          resolve({ blob, mime: this.mime });
        };
        this.media.stop();
      });
    }
  }

  let questionRec = null;

  async function toggleMic() {
    if (callSession.active) {
      toast("You are in AI Voice Chat — end it to use the mic button.");
      return;
    }
    if (!state.voiceId) {
      toast("Record your voice first.");
      return;
    }

    if (questionRec) {
      btnMic.classList.remove("is-recording");
      const pending = questionRec;
      questionRec = null;
      const { blob, mime } = await pending.stop();
      composerHint.textContent = "Transcribing your question…";

      const form = new FormData();
      form.append("file", blob, `question${extForMime(mime)}`);

      try {
        const response = await fetch("/api/transcribe", { method: "POST", body: form });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || "Could not transcribe the question.");
        composerHint.textContent =
          "Answers are written by a local AI and spoken in your cloned voice.";
        inputEl.value = data.text;
        ask(data.text);
      } catch (error) {
        composerHint.textContent =
          "Answers are written by a local AI and spoken in your cloned voice.";
        toast(error.message);
      }
      return;
    }

    if (state.busy) {
      toast("Wait for the current answer to finish.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      questionRec = new SimpleRecorder(stream);
      questionRec.start();
      btnMic.classList.add("is-recording");
      composerHint.textContent = "Listening… tap the mic again to send.";
    } catch {
      toast("Microphone access was blocked — allow it in the browser.");
    }
  }

  // ------------------------------------------------------------ voice call
  // Hands-free mode: listen → detect end of speech → transcribe → answer aloud
  // → listen again, until the user hangs up.
  function waitForPlaybackIdle(timeoutMs = 120000) {
    return new Promise((resolve) => {
      const started = performance.now();
      const check = () => {
        const idle = !player.current && player.queue.length === 0;
        if (idle || performance.now() - started > timeoutMs) resolve();
        else setTimeout(check, 250);
      };
      check();
    });
  }

  // -------------------------------------------------------------- 3D orbs
  // three.js is vendored locally; if WebGL is unavailable the CSS fallback
  // in .orb-3d stays visible and everything else keeps working.
  let orbClone = null;
  let orbCall = null;
  let orbHero = null;

  function mountOrbs() {
    if (!window.VoiceOrb) return;
    orbHero = window.VoiceOrb.mountHero(document.getElementById("orb-hero"));
    orbClone = window.VoiceOrb.mount(document.getElementById("orb-clone"), {
      autoPulse: true,
      orbit: true,
    });
    orbCall = window.VoiceOrb.mount(document.getElementById("orb-call"), {
      autoPulse: true,
      pointerTarget: document.querySelector(".call-overlay"),
    });
  }

  class CallSession {
    constructor() {
      this.active = false;
      this.starting = false;
      this.stream = null;
      this.ctx = null;
      this.analyser = null;
      this.media = null;
      this.chunks = [];
      this.mime = "";
      this.raf = 0;
      this.timerId = 0;
      this.mode = "idle"; // listening | recording | thinking | speaking
      this.noiseFloor = 0.006;
      this.armedAt = 0;
      this.speechStart = 0;
      this.lastVoice = 0;
      this.uttStart = 0;
      this.startedAt = 0;
    }

    async start() {
      if (this.active || this.starting) return;
      if (!state.voiceId) {
        toast("Record your voice first.");
        return;
      }

      // Show feedback immediately: permission prompts can take a moment.
      this.starting = true;
      callBar.hidden = false;
      callBar.classList.remove("is-speaking", "is-thinking");
      btnCall.classList.add("is-active");
      callStatus.textContent = "Starting microphone…";
      callTimer.textContent = "0:00";
      callTranscript.textContent = "";

      let stream;
      try {
        stream = await Promise.race([
          navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("timed out waiting for the microphone")), 10000)
          ),
        ]);
      } catch (error) {
        this.starting = false;
        callBar.hidden = true;
        btnCall.classList.remove("is-active");
        toast(
          error && error.name === "NotAllowedError"
            ? "Microphone permission was blocked — allow it in the browser and try again."
            : "The microphone did not start. Check that no other app is using it."
        );
        return;
      }
      this.starting = false;
      if (this.active) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      this.stream = stream;
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const source = ctx.createMediaStreamSource(this.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      analyser.connect(mute);
      mute.connect(ctx.destination);

      this.ctx = ctx;
      this.analyser = analyser;
      this.active = true;
      this.startedAt = performance.now();
      this.noiseFloor = 0.006;

      player.stop();
      this.timerId = setInterval(() => {
        callTimer.textContent = fmtTime((performance.now() - this.startedAt) / 1000);
      }, 500);

      this.listen();
      this.raf = requestAnimationFrame(() => this.meter());
    }

    stop() {
      if (!this.active && !this.starting) return;
      this.starting = false;
      this.active = false;
      cancelAnimationFrame(this.raf);
      clearInterval(this.timerId);
      this._stopRecorder();
      if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
      if (this.ctx) this.ctx.close().catch(() => {});
      this.stream = null;
      this.ctx = null;
      this.analyser = null;
      this.mode = "idle";
      callBar.hidden = true;
      callBar.classList.remove("is-speaking", "is-thinking");
      btnCall.classList.remove("is-active");
      if (orbCall) {
        orbCall.setLevel(0);
        orbCall.setState("idle");
      }
      // Stop the answer that was being generated for this call.
      if (state.streamController) state.streamController.abort();
      player.stop();
    }

    setPhase(phase, text) {
      callBar.classList.toggle("is-speaking", phase === "speaking");
      callBar.classList.toggle("is-thinking", phase === "thinking" || phase === "transcribing");
      if (text) callStatus.textContent = text;
      if (orbCall) orbCall.setState(phase === "transcribing" ? "thinking" : phase);
    }

    listen() {
      if (!this.active) return;
      this.mode = "listening";
      this.armedAt = performance.now();
      this.speechStart = 0;
      this.lastVoice = 0;
      this.setPhase("listening", "Listening — just start talking");
    }

    rms() {
      if (!this.analyser) return 0;
      const data = new Uint8Array(this.analyser.fftSize);
      this.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const value = (data[i] - 128) / 128;
        sum += value * value;
      }
      return Math.sqrt(sum / data.length);
    }

    meter() {
      if (!this.active) return;
      const rms = this.rms();
      const now = performance.now();

      if (orbCall) {
        if (this.mode === "listening" || this.mode === "recording") {
          orbCall.setLevel(Math.min(1, rms * 6));
        } else if (this.mode === "speaking") {
          orbCall.setLevel(0.4 + 0.3 * Math.sin(now / 150));
        }
      }

      if (this.mode === "listening") {
        // Learn the room noise only while it is quiet. Adapting during loud
        // input would raise the threshold until speech could never trigger.
        if (rms < Math.max(0.012, this.noiseFloor * 3.2)) {
          this.noiseFloor = Math.min(0.04, this.noiseFloor * 0.96 + rms * 0.04);
        }
        const threshold = Math.max(0.014, this.noiseFloor * 3.0);

        if (now - this.armedAt > 350) {
          if (rms > threshold) {
            if (!this.speechStart) this.speechStart = now;
            this.lastVoice = now;
            if (now - this.speechStart > 260) this.beginUtterance();
          } else {
            this.speechStart = 0;
          }
        }
      } else if (this.mode === "recording") {
        const threshold = Math.max(0.008, this.noiseFloor * 2.2);
        if (rms > threshold) this.lastVoice = now;
        const silentFor = now - this.lastVoice;
        const spokenFor = now - this.uttStart;
        if ((silentFor > 1100 && spokenFor > 700) || spokenFor > 20000) {
          this.finishUtterance();
        }
      }

      this.raf = requestAnimationFrame(() => this.meter());
    }

    beginUtterance() {
      this.mode = "recording";
      this.uttStart = performance.now();
      this.lastVoice = this.uttStart;
      this.chunks = [];
      callTranscript.textContent = "";
      this.mime = pickMime();
      this.media = new MediaRecorder(
        this.stream,
        this.mime ? { mimeType: this.mime, audioBitsPerSecond: 128000 } : undefined
      );
      this.media.ondataavailable = (event) => {
        if (event.data && event.data.size) this.chunks.push(event.data);
      };
      try {
        this.media.start(200);
      } catch {
        this.media = null;
        this.listen();
        return;
      }
      this.setPhase("recording", "Listening…");
    }

    _stopRecorder() {
      if (this.media && this.media.state !== "inactive") {
        try {
          this.media.stop();
        } catch { /* already stopped */ }
      }
      this.media = null;
    }

    async finishUtterance() {
      const media = this.media;
      if (!media) return;
      this.mode = "transcribing";
      this.setPhase("transcribing", "Transcribing…");

      const blob = await new Promise((resolve) => {
        const done = () => resolve(new Blob(this.chunks, { type: this.mime || "audio/webm" }));
        media.onstop = done;
        try {
          media.stop();
        } catch {
          done();
        }
      });
      this.media = null;

      if (blob.size < 1500) {
        this.listen();
        return;
      }

      try {
        const form = new FormData();
        form.append("file", blob, `turn${extForMime(this.mime)}`);
        const response = await fetch("/api/transcribe", { method: "POST", body: form });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || "Could not transcribe.");
        const question = (data.text || "").trim();
        if (!question) {
          this.listen();
          return;
        }
        await this.answer(question);
      } catch (error) {
        toast(error.message);
        if (this.active) this.listen();
      }
    }

    async answer(question) {
      if (!this.active) return;
      this.mode = "thinking";
      callTranscript.textContent = `“${truncate(question, 70)}”`;
      this.setPhase("thinking", "Thinking…");
      await ask(question);
      if (!this.active) return;
      this.mode = "speaking";
      this.setPhase("speaking", "Speaking…");
      await waitForPlaybackIdle();
      if (!this.active) return;
      // Small pause so the microphone never catches our own last syllable.
      setTimeout(() => {
        if (this.active) this.listen();
      }, 400);
    }
  }

  const callSession = new CallSession();

  // ---------------------------------------------------------- meeting mode
  // Paste notes → speak them in the cloned voice → presenter view with
  // per-sentence control. Reuses the existing generate/audio pipeline.
  const meeting = {
    audio: new Audio(),
    queue: [],
    index: 0,
    busy: false,
    open: false,
  };

  meeting.audio.addEventListener("play", updateMeetingPlay);
  meeting.audio.addEventListener("pause", updateMeetingPlay);
  meeting.audio.addEventListener("ended", () => {
    if (meeting.index < meeting.queue.length - 1) renderMeeting(meeting.index + 1, true);
    else updateMeetingPlay();
  });

  function updateMeetingPlay() {
    const playing = !meeting.audio.paused && !meeting.audio.ended;
    meetingPlay.textContent = playing ? "Pause" : "Play";
  }

  function showMeetingSetup() {
    meetingSetup.hidden = false;
    meetingPresent.hidden = true;
    meetingLoading.hidden = true;
    meetingSub.textContent = "Your notes, spoken in your voice";
  }

  function showMeetingPresenter() {
    meetingSetup.hidden = true;
    meetingLoading.hidden = true;
    meetingPresent.hidden = false;
    meetingSub.textContent = "Ready — press play";
  }

  function renderMeeting(index, autoplay) {
    const item = meeting.queue[index];
    if (!item) return;
    meeting.index = index;
    meetingSentence.textContent = item.text;
    meetingCount.textContent = `${index + 1} / ${meeting.queue.length}`;
    meetingProgressFill.style.width = `${((index + 1) / meeting.queue.length) * 100}%`;
    meeting.audio.src = item.url;
    updateMeetingPlay();
    if (autoplay) meeting.audio.play().catch(() => updateMeetingPlay());
  }

  function openMeeting() {
    if (!state.voiceId) {
      toast("Record your voice first.");
      return;
    }
    player.stop();
    meeting.open = true;
    meetingOverlay.hidden = false;
    if (meeting.queue.length) {
      showMeetingPresenter();
      renderMeeting(meeting.index, false);
    } else {
      showMeetingSetup();
      meetingText.focus();
    }
  }

  function closeMeeting() {
    if (!meeting.open) return;
    meeting.open = false;
    meeting.audio.pause();
    meetingOverlay.hidden = true;
  }

  async function generateMeeting() {
    if (meeting.busy) return;
    if (!state.voiceId) {
      toast("Record your voice first.");
      return;
    }
    const text = meetingText.value.trim();
    if (!text) {
      toast("Paste your notes first.");
      return;
    }

    meeting.busy = true;
    meeting.queue = [];
    meeting.index = 0;
    meetingGenerate.disabled = true;
    meetingLoadingText.textContent = "Preparing your voice…";
    meetingSetup.hidden = true;
    meetingPresent.hidden = true;
    meetingLoading.hidden = false;

    const controller = new AbortController();
    state.streamController = controller;
    let failure = null;

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voice_id: state.voiceId,
          text,
          engine: state.engine,
          language: state.language,
        }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        let detail = "Could not prepare the voice.";
        try {
          detail = (await response.json()).detail || detail;
        } catch { /* ignore */ }
        throw new Error(detail);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          if (event.type === "audio") {
            meeting.queue.push({ url: event.url, text: event.text });
            meetingLoadingText.textContent = `Preparing your voice… ${meeting.queue.length} sentence${
              meeting.queue.length === 1 ? "" : "s"
            } ready`;
          } else if (event.type === "error") {
            throw new Error(event.message);
          }
        }
      }
    } catch (error) {
      if (error.name !== "AbortError") failure = error.message;
    } finally {
      state.streamController = null;
      meeting.busy = false;
      meetingGenerate.disabled = false;
    }

    if (failure || !meeting.queue.length) {
      showMeetingSetup();
      toast(failure || "No speech was generated — try shorter notes.");
      return;
    }

    showMeetingPresenter();
    renderMeeting(0, false);
  }

  // ---------------------------------------------------------------- wiring
  function wireEvents() {
    $("btn-start").addEventListener("click", () => {
      showScreen("record");
      resetRecordScreen();
      setPrompt(-1);
    });

    btnRecord.addEventListener("click", beginRecording);
    btnStop.addEventListener("click", stopRecording);
    btnBack.addEventListener("click", cancelRecording);

    btnNext.addEventListener("click", () => {
      const total = state.prompts.length || 6;
      if (rec.promptIndex >= total - 1) stopRecording();
      else setPrompt(rec.promptIndex + 1);
    });

    btnRedo.addEventListener("click", () => {
      resetRecordScreen();
      setPrompt(-1);
    });

    btnUse.addEventListener("click", submitVoice);

    btnListenRef.addEventListener("click", () => {
      if (!state.voiceId) return;
      player.playFrom(
        [{ url: `/api/voice/${state.voiceId}`, text: "reference", duration: state.voiceDuration, index: 0 }],
        0,
        null
      );
    });

    btnNewVoice.addEventListener("click", async () => {
      if (!state.voiceId) return;
      if (!window.confirm("Delete this cloned voice and record again?")) return;
      if (callSession.active) callSession.stop();
      closeMeeting();
      meeting.queue = [];
      player.stop();
      fetch("/api/forget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice_id: state.voiceId }),
      }).catch(() => {});
      state.voiceId = null;
      state.history = [];
      chatEl.innerHTML = "";
      showScreen("record");
      resetRecordScreen();
      setPrompt(-1);
      toast("Voice deleted. Record a new sample whenever you like.");
    });

    engineSeg.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-engine]");
      if (!button || button.disabled) return;
      if (button.dataset.engine === state.engine) return;
      state.engine = button.dataset.engine;
      syncEngineUI();
      if (state.engine === "local") {
        toast("XTTS runs on this machine — the first sentence may take ~30 s while it loads.");
      }
    });

    langSelect.addEventListener("change", () => {
      state.language = langSelect.value;
      updateHint();
    });

    btnCall.addEventListener("click", () => {
      if (!state.voiceId) {
        toast("Record your voice first.");
        return;
      }
      if (callSession.active) callSession.stop();
      else callSession.start();
    });

    btnCallEnd.addEventListener("click", () => callSession.stop());

    btnMeeting.addEventListener("click", openMeeting);
    meetingGenerate.addEventListener("click", generateMeeting);
    meetingClose.addEventListener("click", closeMeeting);
    meetingEdit.addEventListener("click", () => {
      meeting.audio.pause();
      showMeetingSetup();
      meetingText.focus();
    });
    meetingPlay.addEventListener("click", () => {
      if (!meeting.queue.length) return;
      if (meeting.audio.paused) {
        if (!meeting.audio.src) renderMeeting(meeting.index, true);
        else meeting.audio.play().catch(() => {});
      } else {
        meeting.audio.pause();
      }
    });
    meetingPrev.addEventListener("click", () => {
      if (meeting.queue.length) renderMeeting(Math.max(0, meeting.index - 1), true);
    });
    meetingNext.addEventListener("click", () => {
      if (meeting.queue.length) {
        renderMeeting(Math.min(meeting.queue.length - 1, meeting.index + 1), true);
      }
    });

    $("composer-hint").addEventListener("click", () => inputEl.focus());

    $("btn-send").addEventListener("click", (event) => {
      event.preventDefault();
      ask(inputEl.value);
    });

    inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        ask(inputEl.value);
      }
    });

    btnMic.addEventListener("click", toggleMic);

    btnReadText.addEventListener("click", () => {
      if (!state.voiceId) {
        toast("Record your voice first.");
        return;
      }
      textInput.value = "";
      textDialog.showModal();
      textInput.focus();
    });

    $("btn-text-cancel").addEventListener("click", () => textDialog.close());

    $("btn-text-speak").addEventListener("click", async () => {
      const text = textInput.value.trim();
      if (!text) {
        toast("Type or paste some text first.");
        return;
      }
      textDialog.close();
      if (state.busy) {
        toast("One answer at a time — wait for the current one to finish.");
        return;
      }

      player.stop();
      state.busy = true;
      hideSuggestions();
      addUserMessage(`Read this aloud: “${truncate(text, 140)}”`);
      const msg = addAssistantMessage("");
      msg.setStatus("Preparing your voice…");
      await streamGenerate(
        { voice_id: state.voiceId, text, engine: state.engine, language: state.language },
        msg
      );
      state.busy = false;
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (meeting.open) closeMeeting();
      else if (questionRec) toggleMic();
    });
  }

  // ---------------------------------------------------------------- resume
  // ?voice=<id> jumps straight into chat with a clone created earlier in this
  // server session. Handy for demos and for testing without a microphone.
  function resumeVoice(voiceId) {
    const probe = new Audio(`/api/voice/${encodeURIComponent(voiceId)}`);
    probe.preload = "metadata";
    probe.addEventListener(
      "loadedmetadata",
      () => {
        startChat({
          voice_id: voiceId,
          duration: probe.duration || 0,
          sample_rate: 24000,
        });
      },
      { once: true }
    );
    probe.addEventListener(
      "error",
      () => {
        toast("That voice is no longer available — please record a new one.");
        showScreen("intro");
      },
      { once: true }
    );
  }

  // --------------------------------------------------------------------- init
  async function init() {
    buildMeterBars();
    wireEvents();
    resetRecordScreen();

    try {
      const response = await fetch("/api/prompts");
      const data = await response.json();
      state.prompts = data.prompts || [];
      state.greeting = data.greeting || "";
    } catch {
      state.prompts = [];
    }

    pollStatus();
    setInterval(pollStatus, 4000);

    if (document.readyState === "complete") mountOrbs();
    else window.addEventListener("load", mountOrbs, { once: true });

    const requested = new URLSearchParams(window.location.search).get("voice");
    if (requested) resumeVoice(requested);
  }

  init();
})();
