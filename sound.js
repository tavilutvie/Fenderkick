// All sounds are synthesised, so there are no audio files to load. Music: see music.js.
// Browsers only allow sound after a click or key press, hence unlock().
const Sound = (function () {
  let context = null, master = null, effects = null, crowd = null, noise = null;

  function unlock() {
    if (context) {
      if (context.state === "suspended") context.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    context = new AudioContext();
    master = context.createGain();
    master.connect(context.destination);
    effects = context.createGain();
    effects.connect(master);
    applyVolume();
    Music.start(context, master);
    // Silence while the game is not on screen
    document.addEventListener("visibilitychange", () => (document.hidden ? context.suspend() : context.resume()));

    noise = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Murmur of the crowd: looped noise in the range of distant voices
    crowd = context.createGain();
    crowd.gain.value = 0;
    playNoise(crowd, 520, 0.6, true);
    crowd.connect(effects);
  }

  function playNoise(output, frequency, q, loop) {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = Boolean(loop);
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = frequency;
    filter.Q.value = q;
    source.connect(filter).connect(output);
    source.start(0, Math.random() * 2);
    return source;
  }

  // Volume envelope that starts now and fades out
  function envelope(peak, attack, length) {
    const gain = context.createGain(), now = context.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + length);
    gain.connect(effects);
    return gain;
  }

  function tone(type, from, to, peak, length) {
    const oscillator = context.createOscillator(), now = context.currentTime;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + length);
    oscillator.connect(envelope(peak, 0.005, length));
    oscillator.start(now);
    oscillator.stop(now + length);
  }

  function applyVolume() {
    if (!context) return;
    master.gain.value = Settings.get("muted") ? 0 : 1;
    effects.gain.value = Math.pow(Settings.get("volume") / 100, 1.6);
  }

  const ready = () => context && context.state === "running";
  let lastHit = 0;

  return {
    unlock,
    applyVolume,
    // Effects and music together. Returns whether there is sound now.
    toggleMute() {
      const muted = !Settings.get("muted");
      Settings.set("muted", muted);
      if (!muted && !Settings.get("volume") && !Settings.get("music")) Settings.set("volume", 60);
      applyVolume();
      return !muted;
    },
    move() { if (ready()) tone("triangle", 520, 480, 0.06, 0.05); },
    select() { if (ready()) tone("triangle", 440, 760, 0.14, 0.11); },
    count() { if (ready()) tone("square", 440, 438, 0.08, 0.16); },
    go() { if (ready()) tone("square", 880, 876, 0.11, 0.45); },
    whistle(times) {
      if (!ready()) return;
      for (let i = 0; i < times; i++) {
        setTimeout(() => {
          tone("sine", 2350, 2280, 0.12, 0.34);
          tone("sine", 2480, 2420, 0.09, 0.34);
        }, i * 420);
      }
    },
    // strength: 0 - 1
    hit(strength) {
      if (!ready() || context.currentTime - lastHit < 0.06) return;
      lastHit = context.currentTime;
      const volume = 0.08 + Math.min(1, strength) * 0.5;
      tone("sine", 190, 60, volume, 0.18);
      playNoise(envelope(volume * 0.5, 0.002, 0.07), 1400, 0.8).stop(context.currentTime + 0.1);
    },
    goal() {
      if (!ready()) return;
      playNoise(envelope(1.6, 0.35, 2.9), 750, 0.5).stop(context.currentTime + 3);
      tone("sawtooth", 233, 231, 0.12, 1.1);
      tone("sawtooth", 311, 309, 0.1, 1.1);
    },
    // Bubble pop, then a few notes; they go down for effects on the other car
    powerUp(hostile) {
      if (!ready()) return;
      tone("sine", 900, 260, 0.2, 0.07);
      const notes = hostile ? [1320, 990, 660] : [523, 659, 784, 1047];
      notes.forEach((note, i) => setTimeout(() => tone("triangle", note, note * 0.995, 0.13, 0.16), 60 + i * 65));
    },
    // Two bright coins, higher for a purchase than for a reward
    credits(bought) {
      if (!ready()) return;
      const notes = bought ? [1319, 1976] : [988, 1319];
      notes.forEach((note, i) => setTimeout(() => tone("square", note, note, 0.06, i ? 0.4 : 0.09), i * 85));
    },
    powerShot() {
      if (!ready()) return;
      tone("sawtooth", 420, 50, 0.3, 0.4);
      playNoise(envelope(0.7, 0.004, 0.45), 500, 0.6).stop(context.currentTime + 0.5);
    },
    // How loud the crowd is in the background, 0 - 1
    crowd(level) {
      if (crowd) crowd.gain.setTargetAtTime(level * 0.22, context.currentTime, 0.6);
    },
  };
})();
