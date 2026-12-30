// Preferences that survive a reload
const Settings = (function () {
  const KEY = "fenderkick";
  const values = {
    volume: 60, // of the effects, 0 - 100
    music: 60, // volume, 0 - 100
    track: "shuffle", // or one of TRACKS, see music.js
    muted: false, // effects and music, with the M key
    view: 1, // camera at kickoff, 1 - 4
    quality: "auto", // auto, high, low
    names: ["", ""],
    cars: ["rover", "rover"], // see garage.js
    paints: ["yellow", "red"],
    finishes: ["gloss", "gloss"], // this and the next ones: see shop.js
    trails: ["none", "none"],
    parties: ["crowd", "crowd"],
    ball: "classic",
    credits: 100, // enough for a first look around the shop
    owned: [], // what was bought, as "kind-item"
    controls: ["keyboard", "keyboard"], // keyboard, gamepad; bot for player 2 only
    botLevel: "normal", // easy, normal, hard, see bot.js
    goals: 5,
    minutes: 0, // 0 = no time limit
    powers: true, // power-up bubbles
  };
  try {
    Object.assign(values, JSON.parse(localStorage.getItem(KEY)));
  } catch (error) {
    // Storage is blocked or damaged: play with the defaults
  }
  return {
    get: (name) => values[name],
    set(name, value) {
      values[name] = value;
      try {
        localStorage.setItem(KEY, JSON.stringify(values));
      } catch (error) {
        // The setting still works until the page is closed
      }
    },
  };
})();
