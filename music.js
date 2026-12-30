// The music is played live by a small synthesiser, so there are no audio files to
// load, and it can follow the match: calm in the menus, all instruments during
// play, faster and fuller when the next goal can decide it.
//
// A track is a list of parts. A pattern has one character per sixteenth note:
//   drums   x = hit, X = loud, o = quiet, . = nothing
//   bass    r = root of the chord, 5 = fifth, o = octave
//   arp     0-9 = note of the chord, counted upwards
//   chords  x = play the whole chord
// Melodies have one word per sixteenth: a note, "." = hold it, "-" = silence.
// "sections" says where a part plays, and "level" from which mood on:
//   0 = always, 1 = during a match, 2 = in the final phase
const TRACKS = (function () {
  const four = "x...x...x...x...";
  return {
    night: {
      name: "Night Drive", style: "Synthwave for a ride after dark.",
      bpm: 104, volume: 1, form: "ABABCB",
      chords: { A: "Am F C G", B: "F G Am Am F G C E", C: "Dm Am F G" },
      parts: [
        { play: "pad", pattern: "x...............", steps: 16, volume: 0.5 },
        { play: "bass", pattern: "r.r.r.r.r.r.r.o.", steps: 1.7, volume: 0.62, sections: "AB" },
        { play: "bass", pattern: "r.......r.......", steps: 7, volume: 0.6, sections: "C" },
        { play: "pluck", pattern: "0121232101212321", volume: 0.3, sections: "AC" },
        { play: "pluck", pattern: "0.2.1.2.3.2.1.2.", volume: 0.22, sections: "B" },
        { play: "lead", volume: 0.34, sections: "B", melody: [
          "a4 . . . . . c5 . . . a4 . g4 . a4 .", "b4 . . . . . d5 . . . b4 . a4 . b4 .",
          "c5 . . . . . e5 . . . . . d5 . c5 .", "a4 . . . . . . . . . - - e4 . g4 .",
          "a4 . . . . . c5 . . . a4 . c5 . d5 .", "d5 . . . . . b4 . . . g4 . a4 . b4 .",
          "c5 . . . . . g4 . . . . . e5 . . .", "e5 . . . d5 . . . b4 . . . g#4 . . ."] },
        { play: "kick", pattern: four, volume: 0.95, level: 1, sections: "AB" },
        { play: "kick", pattern: "x.......x.......", volume: 0.8, level: 1, sections: "C" },
        { play: "snare", pattern: "....X.......X...", volume: 0.6, level: 1 },
        { play: "hat", pattern: "x.x.x.x.x.x.x.x.", volume: 0.3, level: 1 },
        { play: "openHat", pattern: "..x...x...x...x.", volume: 0.24, level: 2 },
        { play: "pluck", pattern: "4.5.6.5.4.5.7.5.", volume: 0.2, level: 2 },
      ],
    },
    terrace: {
      name: "Terrace", style: "Stomps, claps and a chant from the stands.",
      bpm: 98, volume: 0.86, form: "ABABCB",
      chords: { A: "D Bm G A", B: "D Bm G A D Bm G A", C: "G A Bm Bm G A D D" },
      parts: [
        { play: "organ", pattern: "x...............", steps: 15, volume: 0.34 },
        { play: "bass", pattern: "r.....r.r.....5.", steps: 3, volume: 0.62 },
        { play: "chant", volume: 0.62, sections: "B", melody: [
          "d4 . f#4 . a4 . . . a4 . . . f#4 . a4 .", "b4 . . . a4 . f#4 . . . . . - - - -",
          "g4 . . . g4 . a4 . b4 . . . a4 . g4 .", "a4 . . . . . . . e4 . . . - - - -",
          "d4 . f#4 . a4 . . . a4 . . . b4 . a4 .", "f#4 . . . d4 . . . f#4 . . . - - - -",
          "g4 . . . b4 . . . a4 . g4 . f#4 . e4 .", "e4 . . . c#4 . . . e4 . . . - - - -"] },
        { play: "chant", volume: 0.5, sections: "C", melody: [
          "d4 . . . . . . . b3 . . . d4 . . .", "e4 . . . . . . . c#4 . . . e4 . . .",
          "f#4 . . . . . . . . . . . d4 . f#4 .", "b4 . . . . . . . - - - - - - - -",
          "g4 . . . . . . . d4 . . . g4 . . .", "a4 . . . . . . . e4 . . . a4 . . .",
          "a4 . . . . . . . f#4 . . . . . . .", "d4 . . . . . . . - - - - - - - -"] },
        { play: "brass", pattern: "x..x..x.........", steps: 2, volume: 0.32, level: 1, sections: "A" },
        { play: "stomp", pattern: "X.....x.X.......", volume: 1, level: 1 },
        { play: "clap", pattern: "....X.......X...", volume: 0.8, level: 1 },
        { play: "clap", pattern: "....X.......X...", volume: 0.3, sections: "BC" },
        { play: "shaker", pattern: "x.x.x.x.x.x.x.x.", volume: 0.22, level: 1, sections: "BC" },
        { play: "clap", pattern: "..............xx", volume: 0.5, level: 2 },
        { play: "tom", pattern: "x..x..x.x..x..x.", volume: 0.42, level: 2 },
      ],
    },
    overtime: {
      name: "Overtime", style: "Fast drum and bass.",
      bpm: 172, volume: 1.08, form: "ABCB",
      chords: { A: "Em Em C C G G D D", B: "Em Em C C G G D D", C: "C C D D Em Em Em Em" },
      parts: [
        { play: "pad", pattern: "x...............", steps: 16, volume: 0.45 },
        { play: "reese", pattern: "r.........r.....", steps: 5.5, volume: 0.6 },
        { play: "pluck", pattern: "0..1..2..3..2.1.", volume: 0.3, sections: "AC" },
        { play: "lead", volume: 0.28, sections: "B", melody: [
          "b4 . . . . . . . e5 . . . . . d5 .", "b4 . . . . . . . g4 . . . a4 . . .",
          "c5 . . . . . . . g4 . . . . . . .", "e5 . . . . . d5 . c5 . . . g4 . . .",
          "b4 . . . . . . . d5 . . . . . b4 .", "g4 . . . . . . . . . . . a4 . b4 .",
          "a4 . . . . . . . f#4 . . . . . a4 .", "d5 . . . . . a4 . f#4 . . . a4 . . ."] },
        { play: "kick", pattern: "X.........x.....", volume: 0.95, level: 1 },
        { play: "snare", pattern: "....X..o.o..X..o", volume: 0.62, level: 1 },
        { play: "hat", pattern: "x.xxx.x.x.xxx.x.", volume: 0.28, level: 1 },
        { play: "shaker", pattern: "xxxxxxxxxxxxxxxx", volume: 0.16, level: 2 },
        { play: "pluck", pattern: "4.6.5.7.4.6.5.7.", volume: 0.18, level: 2 },
      ],
    },
    carnival: {
      name: "Carnival", style: "Samba with a big percussion group.",
      bpm: 106, volume: 0.86, form: "ABABCB",
      chords: { A: "G Em7 Am7 D7", B: "G Em7 Am7 D7", C: "C D7 G Em7 C D7 G G" },
      parts: [
        { play: "guitar", pattern: "x..x..x...x..x..", steps: 2, volume: 0.42 },
        { play: "bass", pattern: "r..r5..5r..r5..5", steps: 1.8, volume: 0.58 },
        { play: "shaker", pattern: "XoxXXoxXXoxXXoxX", volume: 0.24 },
        { play: "flute", volume: 0.42, sections: "B", melody: [
          "b4 . . d5 . . b4 . . . g4 . a4 . b4 .", "g4 . . . . . e4 . g4 . . . - - - -",
          "c5 . . e5 . . c5 . . . a4 . b4 . c5 .", "a4 . . . . . f#4 . a4 . . . - - - -",
          "b4 . . d5 . . b4 . . . d5 . e5 . d5 .", "b4 . . . . . g4 . b4 . . . - - - -",
          "c5 . . b4 . . a4 . . . c5 . . . e5 .", "d5 . . . . . c5 . a4 . f#4 . - - - -"] },
        { play: "surdo", pattern: "o...X...o...X.x.", volume: 0.9, level: 1 },
        { play: "agogo", pattern: "H.L.HH.L.H.L.LH.", volume: 0.2, level: 1 },
        { play: "rim", pattern: "x.x.xx.x.x.x.xx.", volume: 0.32, level: 1, sections: "BC" },
        { play: "snare", pattern: "o.oxo.oxo.oxo.ox", volume: 0.22, level: 1 },
        { play: "brass", pattern: "x..x..........x.", steps: 1.6, volume: 0.28, level: 1, sections: "C" },
        { play: "clap", pattern: "....x.......x...", volume: 0.42, level: 2 },
        { play: "tom", pattern: "..x..x..x..x.xx.", volume: 0.42, level: 2 },
      ],
    },
    arcade: {
      name: "Arcade", style: "Bright sounds from an old game console.",
      bpm: 146, volume: 1, form: "ABACB",
      chords: { A: "C G Am F", B: "C G Am F C G F G", C: "F G Am Am F G C G" },
      parts: [
        { play: "chipBass", pattern: "r.r.o.r.r.r.o.5.", steps: 1.5, volume: 0.6 },
        { play: "chip", pattern: "0123012301230123", volume: 0.13, sections: "AC" },
        { play: "chip", pattern: "0.1.2.1.0.1.2.1.", volume: 0.12, sections: "B" },
        { play: "chipLead", volume: 0.26, sections: "B", melody: [
          "e5 . g5 . e5 . c5 . e5 . . . g5 . . .", "d5 . g5 . d5 . b4 . d5 . . . - - - -",
          "c5 . e5 . c5 . a4 . c5 . . . e5 . . .", "a4 . c5 . f5 . e5 . c5 . . . - - - -",
          "e5 . g5 . e5 . c5 . g5 . . . e5 . . .", "d5 . b4 . d5 . g5 . b5 . . . g5 . . .",
          "a5 . g5 . f5 . e5 . f5 . . . a5 . . .", "g5 . . . d5 . . . b4 . d5 . g5 . . ."] },
        { play: "kick", pattern: "x.....x.x.......", volume: 0.8, level: 1 },
        { play: "snare", pattern: "....X.......X..o", volume: 0.42, level: 1 },
        { play: "hat", pattern: "x.x.x.x.x.x.x.xx", volume: 0.26, level: 1 },
        { play: "chip", pattern: "4.7.6.7.5.7.6.7.", volume: 0.1, level: 2 },
        { play: "kick", pattern: "............x.x.", volume: 0.6, level: 2 },
      ],
    },
    golden: {
      name: "Golden Hour", style: "Slow and warm, to play at ease.",
      bpm: 86, volume: 1.25, swing: 0.22, form: "ABAB",
      chords: { A: "Fmaj7 Em7 Dm7 Cmaj7", B: "Fmaj7 Em7 Dm7 Cmaj7 Fmaj7 G Em7 Am7" },
      parts: [
        { play: "piano", pattern: "x.....x...x.....", steps: 5, volume: 0.42 },
        { play: "pad", pattern: "x...............", steps: 16, volume: 0.24 },
        { play: "bass", pattern: "r......rr.....5.", steps: 3.2, volume: 0.62 },
        { play: "piano", volume: 0.5, sections: "B", melody: [
          "- - - - a4 . c5 . e5 . . . . . c5 .", "d5 . . . b4 . . . g4 . . . - - - -",
          "- - - - f4 . a4 . c5 . . . . . a4 .", "b4 . . . g4 . . . e4 . . . - - - -",
          "- - - - a4 . c5 . e5 . . . . . g5 .", "d5 . . . b4 . . . d5 . . . - - - -",
          "e5 . . . . . d5 . b4 . . . g4 . . .", "a4 . . . . . . . - - - - - - - -"] },
        { play: "kick", pattern: "x......x..x.....", volume: 0.7, level: 1 },
        { play: "rim", pattern: "....X.......X...", volume: 0.5, level: 1 },
        { play: "hat", pattern: "x.xxx.x.x.xxx.xo", volume: 0.2, level: 1 },
        { play: "snare", pattern: "....x.......x...", volume: 0.34, level: 2 },
        { play: "shaker", pattern: "xoxoxoxoxoxoxoxo", volume: 0.2, level: 2 },
      ],
    },
  };
})();

const Music = (function () {
  const STEPS = 16, SECTION = 8; // sixteenth notes in a bar, bars in a section
  const AHEAD = 0.3; // seconds that are planned in advance, so that a slow frame is not heard
  const FINAL_TEMPO = 1.06;

  // ------------------------------------------------------------------ notes

  const NOTES = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const pitch = (letter, sharp) => NOTES[letter.toLowerCase()] + (sharp ? 1 : 0);
  const frequency = (note) => 440 * Math.pow(2, (note - 69) / 12);
  const CHORDS = { "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] };

  // "Am7" -> its bass note and the notes of the chord, always in the same octave,
  // so that one chord flows into the next
  function parseChord(name) {
    const [, letter, sharp, kind] = name.match(/^([A-G])(#?)(.*)$/);
    const root = pitch(letter, sharp);
    const notes = CHORDS[kind].map((step) => 55 + ((root + step - 55 + 120) % 12)).sort((a, b) => a - b);
    return { bass: 33 + ((root - 33 + 120) % 12), notes };
  }
  // Notes with their length, by the step they start at
  function parseMelody(bars) {
    const events = [];
    let last = null;
    bars.join(" ").split(/\s+/).forEach((word, i) => {
      if (word === ".") return last && last.steps++;
      if (word === "-") return (last = null);
      const [, letter, sharp, octave] = word.match(/^([a-g])(#?)(\d)$/);
      events[i] = last = { note: 12 * (Number(octave) + 1) + pitch(letter, sharp), steps: 1 };
    });
    return events;
  }
  function prepare(track) {
    if (track.ready) return track;
    track.harmony = {};
    Object.keys(track.chords).forEach((section) => {
      track.harmony[section] = track.chords[section].split(" ").map(parseChord);
    });
    track.parts.forEach((part) => part.melody && (part.events = parseMelody(part.melody)));
    track.ready = true;
    return track;
  }

  // ------------------------------------------------------------- instruments

  // Everything that is shared by the instruments. context: live, or offline for tests
  function createStudio(context, output) {
    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // A hall of 1.4 seconds
    const length = Math.floor(context.sampleRate * 1.4), room = context.createBuffer(2, length, context.sampleRate);
    for (let side = 0; side < 2; side++) {
      const samples = room.getChannelData(side);
      for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3);
    }
    const reverb = context.createConvolver();
    reverb.buffer = room;

    // Holds the loudness together when many instruments play at once
    const glue = context.createDynamicsCompressor();
    glue.threshold.value = -12;
    glue.ratio.value = 2.5;
    glue.attack.value = 0.012;
    glue.release.value = 0.18;
    reverb.connect(glue);
    glue.connect(output);
    return { context, noise, reverb, glue };
  }

  // One run of one track, with a volume and an echo of its own
  function createBand(studio, track, start) {
    const { context } = studio, beat = 60 / track.bpm;
    const node = (kind, values, target) => {
      const made = context["create" + kind]();
      Object.keys(values).forEach((name) => {
        if (made[name] instanceof AudioParam) made[name].value = values[name];
        else made[name] = values[name];
      });
      if (target) made.connect(target);
      return made;
    };
    const bus = node("Gain", { gain: 1 }, studio.glue);
    const hall = node("Gain", { gain: 0.35 }, studio.reverb);
    bus.gain.setValueAtTime(track.volume, start);
    hall.gain.setValueAtTime(0.35 * track.volume, start);
    // Makes room for the kick drum
    const pump = node("Gain", { gain: 1 }, bus);
    const echo = context.createDelay(1);
    echo.delayTime.value = beat * 0.75;
    const repeat = node("Gain", { gain: 0.36 }, echo);
    const dark = node("BiquadFilter", { type: "lowpass", frequency: 2600 }, repeat);
    echo.connect(dark);
    dark.connect(node("Gain", { gain: 0.5 }, bus));

    // A volume that rises to peak and fades out at the end. Returns the last moment.
    function shape(param, t, peak, attack, hold, release) {
      param.setValueAtTime(0, t);
      param.linearRampToValueAtTime(peak, t + attack);
      param.setValueAtTime(peak, t + Math.max(attack, hold));
      param.setTargetAtTime(0, t + Math.max(attack, hold), release / 4);
      return t + Math.max(attack, hold) + release * 1.3;
    }
    const strike = (param, t, peak, decay) => {
      param.setValueAtTime(peak, t);
      param.exponentialRampToValueAtTime(0.0001, t + decay);
      return t + decay;
    };
    function sendTo(source, targets) {
      targets.forEach(([target, amount]) => source.connect(amount === 1 ? target : node("Gain", { gain: amount }, target)));
    }

    // Oscillators -> filter -> volume. cutoff: [start, end, seconds]
    function synth(t, notes, { type, detune = [0], volume, attack = 0.005, hold, release, cutoff, q = 0.8, vibrato = 0, to }) {
      const gain = node("Gain", { gain: 0 });
      const end = shape(gain.gain, t, volume / Math.sqrt(notes.length * detune.length), attack, hold, release);
      let input = gain;
      if (cutoff) {
        input = node("BiquadFilter", { type: "lowpass", Q: q }, gain);
        // Not needed for every single sample, which saves a lot of work
        if ("automationRate" in input.frequency) input.frequency.automationRate = "k-rate";
        input.frequency.setValueAtTime(cutoff[0], t);
        input.frequency.exponentialRampToValueAtTime(cutoff[1], t + cutoff[2]);
      }
      let shake = null;
      if (vibrato) {
        shake = node("Gain", { gain: 0 });
        shake.gain.setValueAtTime(0, t + 0.12);
        shake.gain.linearRampToValueAtTime(vibrato, t + 0.35);
        const wave = node("Oscillator", { frequency: 5.4 }, shake);
        wave.start(t);
        wave.stop(end);
      }
      notes.forEach((note) => detune.forEach((cents) => {
        const oscillator = node("Oscillator", { type, frequency: frequency(note), detune: cents }, input);
        if (shake) shake.connect(oscillator.detune);
        oscillator.start(t);
        oscillator.stop(end);
      }));
      sendTo(gain, to);
    }
    function hiss(t, { type, frequency, q = 0.7, volume, decay, to = [[bus, 1]] }) {
      const source = node("BufferSource", { buffer: studio.noise, loop: true });
      const filter = node("BiquadFilter", { type, frequency, Q: q }), gain = node("Gain", { gain: 0 });
      const end = strike(gain.gain, t, volume, decay);
      source.connect(filter);
      filter.connect(gain);
      sendTo(gain, to);
      source.start(t, Math.random() * 1.5);
      source.stop(end);
    }
    function thump(t, from, down, volume, decay, bend = 0.09, to = [[bus, 1]]) {
      const gain = node("Gain", { gain: 0 }), oscillator = node("Oscillator", {}, gain);
      oscillator.frequency.setValueAtTime(from, t);
      oscillator.frequency.exponentialRampToValueAtTime(down, t + bend);
      const end = strike(gain.gain, t, volume, decay);
      sendTo(gain, to);
      oscillator.start(t);
      oscillator.stop(end);
    }

    // Drums get (time, volume, character), the others (time, volume, notes, seconds)
    const drums = {
      kick(t, v) {
        thump(t, 165, 46, v * 0.95, 0.34);
        hiss(t, { type: "highpass", frequency: 2500, volume: v * 0.16, decay: 0.012 });
        pump.gain.cancelScheduledValues(t);
        pump.gain.setValueAtTime(0.5, t);
        pump.gain.linearRampToValueAtTime(1, t + Math.min(0.26, beat * 0.45));
      },
      stomp(t, v) {
        thump(t, 120, 42, v * 0.95, 0.4, 0.12, [[bus, 1], [hall, 0.5]]);
        hiss(t, { type: "lowpass", frequency: 420, volume: v * 0.6, decay: 0.13, to: [[bus, 1], [hall, 0.8]] });
      },
      snare(t, v) {
        thump(t, 240, 170, v * 0.42, 0.12, 0.05);
        hiss(t, { type: "highpass", frequency: 1500, volume: v * 0.8, decay: 0.17, to: [[bus, 1], [hall, 0.6]] });
      },
      clap(t, v) {
        // Many hands are never quite together
        [0, 0.011, 0.024].forEach((late, i) =>
          hiss(t + late, { type: "bandpass", frequency: 1350, q: 1.1, volume: v * 1.7, decay: i < 2 ? 0.02 : 0.17, to: [[bus, 1], [hall, 0.9]] }));
      },
      hat(t, v) { hiss(t, { type: "highpass", frequency: 7800, volume: v * 0.85, decay: 0.05 }); },
      openHat(t, v) { hiss(t, { type: "highpass", frequency: 7000, volume: v * 0.75, decay: 0.2 }); },
      shaker(t, v) { hiss(t, { type: "bandpass", frequency: 6200, q: 0.9, volume: v * 1.3, decay: 0.06 }); },
      rim(t, v) { thump(t, 1750, 1500, v * 0.8, 0.05, 0.02, [[bus, 1], [hall, 0.4]]); },
      tom(t, v) { thump(t, 190, 105, v * 0.8, 0.26, 0.12, [[bus, 1], [hall, 0.3]]); },
      surdo(t, v) { thump(t, 92, 62, v * 0.95, 0.5, 0.12, [[bus, 1], [hall, 0.2]]); },
      agogo(t, v, character) {
        const base = character === "H" ? 1175 : 880;
        thump(t, base, base, v * 0.6, 0.16, 0.05);
        thump(t, base * 1.51, base * 1.51, v * 0.3, 0.09, 0.05);
      },
      crash(t, v) { hiss(t, { type: "highpass", frequency: 5200, volume: v * 0.42, decay: 1.5, to: [[bus, 1], [hall, 0.5]] }); },
    };
    const instruments = {
      pad: (t, v, notes, length) => synth(t, notes, {
        type: "sawtooth", detune: [-9, 8], volume: v * 0.32, attack: 0.25, hold: length, release: 0.5,
        cutoff: [750, 1500, length], to: [[pump, 1], [hall, 0.7]],
      }),
      organ: (t, v, notes, length) => synth(t, [notes[0] - 12, ...notes, notes[0] + 12], {
        type: "triangle", detune: [-4, 4], volume: v * 0.45, attack: 0.03, hold: length, release: 0.2, to: [[pump, 1], [hall, 0.6]],
      }),
      brass: (t, v, notes, length) => synth(t, notes, {
        type: "sawtooth", detune: [-7, 0, 7], volume: v * 0.9, attack: 0.02, hold: length * 0.8, release: 0.15,
        cutoff: [3200, 900, length + 0.1], to: [[bus, 1], [hall, 0.6]],
      }),
      guitar: (t, v, notes, length) => synth(t, notes, {
        type: "triangle", detune: [0, 5], volume: v * 0.65, hold: 0.02, release: length * 1.6,
        cutoff: [4200, 900, 0.18], to: [[bus, 1], [hall, 0.25]],
      }),
      piano(t, v, notes, length) {
        const peak = v * 0.8 / Math.sqrt(notes.length);
        notes.forEach((note) => {
          // Electric piano: a sine that shakes the pitch of another sine
          const gain = node("Gain", { gain: 0 }), carrier = node("Oscillator", { frequency: frequency(note) }, gain);
          const depth = node("Gain", { gain: 0 }, carrier.frequency);
          const shaker = node("Oscillator", { frequency: frequency(note) * 2 }, depth);
          strike(depth.gain, t, frequency(note) * 1.6, 0.5);
          const end = strike(gain.gain, t, peak, Math.max(0.6, length * 1.6));
          sendTo(gain, [[pump, 1], [hall, 0.5], [echo, 0.15]]);
          [carrier, shaker].forEach((oscillator) => { oscillator.start(t); oscillator.stop(end); });
        });
      },
      pluck: (t, v, notes) => synth(t, notes, {
        type: "sawtooth", detune: [-5, 5], volume: v * 0.7, hold: 0.02, release: 0.24,
        cutoff: [3600, 500, 0.16], q: 3, to: [[pump, 1], [echo, 0.45]],
      }),
      lead: (t, v, notes, length) => synth(t, notes, {
        type: "sawtooth", detune: [-8, 7], volume: v * 0.8, attack: 0.02, hold: length * 0.92, release: 0.22,
        cutoff: [3400, 1700, Math.max(0.1, length)], q: 1.5, vibrato: 14, to: [[bus, 1], [echo, 0.45], [hall, 0.4]],
      }),
      flute: (t, v, notes, length) => synth(t, notes, {
        type: "triangle", detune: [-3, 3], volume: v * 0.7, attack: 0.035, hold: length * 0.85, release: 0.14,
        vibrato: 16, to: [[bus, 1], [echo, 0.25], [hall, 0.5]],
      }),
      // Many voices singing "oh": a buzz through the two resonances of that vowel
      chant(t, v, notes, length) {
        const mouth = [[460, 5, 1], [850, 7, 0.55], [2500, 6, 0.08]].map(([frequency, Q, gain]) => {
          const filter = node("BiquadFilter", { type: "bandpass", frequency, Q });
          sendTo(filter, [[bus, gain], [hall, gain]]);
          return [filter, 1];
        });
        [notes, notes.map((note) => note - 12)].forEach((voices, i) => synth(t + i * 0.018, voices, {
          type: "sawtooth", detune: [-19, -7, 5, 17], volume: v * 1.35, attack: 0.07, hold: length * 0.9, release: 0.25,
          vibrato: 22, to: mouth,
        }));
      },
      bass: (t, v, notes, length) => synth(t, notes, {
        type: "sawtooth", detune: [-4, 4], volume: v * 0.38, hold: length * 0.85, release: 0.09,
        cutoff: [900, 260, Math.min(0.25, length)], q: 2, to: [[pump, 1]],
      }),
      reese: (t, v, notes, length) => synth(t, notes, {
        type: "sawtooth", detune: [-22, 0, 21], volume: v * 0.48, attack: 0.02, hold: length * 0.95, release: 0.12,
        cutoff: [420, 760, Math.max(0.1, length)], q: 2.5, to: [[pump, 1]],
      }),
      chip: (t, v, notes) => synth(t, notes, { type: "square", volume: v * 0.85, attack: 0.002, hold: 0.05, release: 0.05, to: [[bus, 1], [echo, 0.2]] }),
      chipLead: (t, v, notes, length) => synth(t, notes, {
        type: "square", volume: v * 0.62, attack: 0.002, hold: length * 0.85, release: 0.05, vibrato: 12, to: [[bus, 1], [echo, 0.35]],
      }),
      chipBass: (t, v, notes, length) => synth(t, notes, { type: "triangle", volume: v * 0.48, attack: 0.002, hold: length * 0.9, release: 0.04, to: [[bus, 1]] }),
    };
    const LOUDNESS = { X: 1.15, H: 1, L: 1, x: 0.85, o: 0.4 };

    let step = 0, time = start;
    return {
      track,
      // How often the whole track was played
      get passes() { return step / (track.form.length * SECTION * STEPS); },
      // Plans all notes up to a moment
      plan(until, level) {
        while (time < until) {
          const seconds = beat / 4 / (level > 1 ? FINAL_TEMPO : 1);
          const at = step % STEPS, bar = Math.floor(step / STEPS), inSection = bar % SECTION;
          const section = track.form[Math.floor(bar / SECTION) % track.form.length];
          const harmony = track.harmony[section], chord = harmony[inSection % harmony.length];
          const t = time + (at % 2 ? (track.swing || 0) * seconds : 0);
          // The last beat of a section is a drum roll, and the next one opens with a crash
          const roll = level > 0 && inSection === SECTION - 1 && at >= 12;
          if (level > 0 && step > 0 && at === 0 && inSection === 0) drums.crash(t, 0.5);
          if (roll) drums.snare(t, 0.2 + 0.07 * (at - 12));

          track.parts.forEach((part) => {
            if ((part.level || 0) > level || (part.sections && !part.sections.includes(section))) return;
            const volume = part.volume * (0.94 + Math.random() * 0.12);
            if (part.events) {
              const event = part.events[(inSection * STEPS + at) % (part.melody.length * STEPS)];
              if (event) instruments[part.play](t, volume, [event.note], event.steps * seconds);
              return;
            }
            const character = part.pattern[at];
            if (character === ".") return;
            if (drums[part.play]) {
              if (!(roll && part.play === "snare")) drums[part.play](t, volume * LOUDNESS[character], character);
              return;
            }
            let notes = chord.notes;
            if (/\d/.test(character) && !/[Bb]ass|reese/.test(part.play)) {
              const index = Number(character);
              notes = [notes[index % notes.length] + 12 * Math.floor(index / notes.length) + 12];
            } else if (character !== "x") notes = [chord.bass + { r: 0, 5: 7, o: 12 }[character]];
            instruments[part.play](t, volume, notes, (part.steps || 1) * seconds);
          });
          time += seconds;
          step++;
        }
      },
      // After a long pause of the timer: do not play everything that was missed at once
      catchUp(now) {
        if (time < now) time = now + 0.05;
      },
      stop(now) {
        [bus, hall].forEach(({ gain }) => {
          gain.cancelScheduledValues(now);
          gain.setTargetAtTime(0, now, 0.12);
        });
        setTimeout(() => [bus, hall].forEach((end) => end.disconnect()), 1500);
      },
    };
  }

  // ------------------------------------------------------------------ player

  const MOODS = {
    menu: { level: 0, volume: 0.8, cutoff: 18000 },
    match: { level: 1, volume: 1, cutoff: 18000 },
    final: { level: 2, volume: 1, cutoff: 18000 },
    pause: { level: 0, volume: 0.6, cutoff: 700 }, // as if from the next room
  };
  let context = null, studio = null, volume = null, tone = null, duck = null;
  let band = null, mood = "menu", preview = 0, order = [];

  const isPreview = () => context.currentTime < preview;
  const current = () => (isPreview() ? MOODS.match : MOODS[mood]);

  function shuffled() {
    if (!order.length) {
      const last = band && Object.keys(TRACKS).find((id) => TRACKS[id] === band.track);
      order = Object.keys(TRACKS).filter((id) => id !== last);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    return order.pop();
  }
  function play() {
    const chosen = Settings.get("track"), now = context.currentTime;
    const next = TRACKS[TRACKS[chosen] ? chosen : shuffled()];
    if (band) band.stop(now);
    band = createBand(studio, prepare(next), now + (band ? 0.25 : 0.08));
  }
  function applyMood() {
    if (!context) return;
    const { volume: level, cutoff } = current(), now = context.currentTime;
    tone.frequency.setTargetAtTime(cutoff, now, 0.12);
    applyVolume(level);
  }
  function applyVolume(level = current().volume) {
    if (!context) return;
    // 0.45: the referee and the ball stay easy to hear
    volume.gain.setTargetAtTime(Math.pow(Settings.get("music") / 100, 1.6) * level * 0.45, context.currentTime, 0.08);
  }
  let wasPreview = false;
  function tick() {
    if (context.state !== "running") return;
    if (!Settings.get("music") || Settings.get("muted")) {
      if (band) band.stop(context.currentTime);
      band = null;
      return;
    }
    if (isPreview() !== wasPreview) {
      wasPreview = isPreview();
      applyMood();
    }
    // Shuffle goes on to another track after two rounds
    if (!band || (band.passes >= 2 && !TRACKS[Settings.get("track")])) play();
    band.catchUp(context.currentTime);
    band.plan(context.currentTime + AHEAD, current().level);
  }

  return {
    createStudio,
    createBand: (studio, id, start) => createBand(studio, prepare(TRACKS[id]), start),
    applyVolume: () => applyVolume(),
    // Called by Sound, as soon as the browser allows sound
    start(audioContext, output) {
      context = audioContext;
      duck = context.createGain();
      duck.connect(output);
      volume = context.createGain();
      volume.gain.value = 0;
      volume.connect(duck);
      tone = context.createBiquadFilter();
      tone.type = "lowpass";
      tone.frequency.value = 18000;
      tone.Q.value = 0.4;
      tone.connect(volume);
      studio = createStudio(context, tone);
      applyMood();
      setInterval(tick, 60);
    },
    // menu, match, final or pause
    setMood(name) {
      if (mood === name) return;
      mood = name;
      preview = 0;
      applyMood();
    },
    // A match begins: from the top, and with Shuffle a new track
    newMatch() {
      if (band) play();
    },
    // Another track was chosen: play it with all instruments for a while
    choose() {
      if (!context) return;
      preview = context.currentTime + 15;
      play();
      applyMood();
    },
    // Steps back for a moment, for the cheering after a goal
    duck(seconds) {
      if (!context) return;
      const now = context.currentTime;
      duck.gain.cancelScheduledValues(now);
      duck.gain.setTargetAtTime(0.3, now, 0.05);
      duck.gain.setTargetAtTime(1, now + seconds, 0.5);
    },
  };
})();
