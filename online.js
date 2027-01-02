/*
 * Playing against somebody on another computer.
 *
 * One player creates a room and passes on its code. The free PeerJS service only
 * introduces the two browsers to each other; after that they talk directly (WebRTC).
 *
 * The one who created the room is the host and player 1. The match runs on the host's
 * computer. The guest is player 2, sends the position of the controls, and shows what
 * the host reports, see mirror.js.
 *
 * Two channels: "control" delivers everything in order (goals, pause, effects). "fast"
 * is for positions and controls, 60 times a second, where a late message is worthless.
 */
const Online = (function () {
  const PROTOCOL = 1; // change it when the two sides could no longer understand each other
  const PREFIX = "fenderkick-room-";
  const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // nothing that looks like something else
  const CODE_LENGTH = 5;
  const CONNECT_TIME = 20000, SILENCE = 8000; // milliseconds until we give up
  const RULES = { goals: [3, 5, 10], minutes: [0, 2, 5] };

  let handlers = {}; // set by match.js
  let role = null; // "host", "guest" or null
  let code = null, peer = null, control = null, fast = null;
  let room = null; // { names, looks, ball, rules }, the same on both sides
  let guest = null; // what the host knows about the guest: { name, look }
  let ping = null, lastHeard = 0, heartbeat = 0, timeout = 0, attempt = 0;
  let input = { drive: 0, steer: 0, time: -1e9, number: -1 }; // of the guest, on the host
  let sent = { drive: 0, steer: 0, time: 0, number: 0 }; // on the guest

  // ------------------------------------------------- what the other side sends
  // It comes from a stranger's browser, so only known values get through

  const has = (table, id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(table, id);
  const KINDS = { paint: PAINTS, finish: FINISHES, trail: TRAILS, party: PARTIES };
  function cleanLook(look) {
    const from = look && typeof look === "object" ? look : {}, clean = { car: has(CARS, from.car) ? from.car : "rover" };
    Object.keys(KINDS).forEach((kind) => (clean[kind] = has(KINDS[kind], from[kind]) ? from[kind] : Object.keys(KINDS[kind])[0]));
    clean.spare = has(PAINTS, from.spare) ? from.spare : "red";
    return clean;
  }
  const cleanName = (name) => (typeof name === "string" ? name.trim().slice(0, 12) : "");
  function cleanRoom({ names, looks, ball, rules }) {
    const allowed = (name) => (RULES[name].includes(rules && rules[name]) ? rules[name] : RULES[name][0]);
    return {
      names: [0, 1].map((i) => cleanName(names && names[i]) || "Player " + (i + 1)),
      looks: [0, 1].map((i) => cleanLook(looks && looks[i])),
      ball: has(BALLS, ball) ? ball : "classic",
      rules: { goals: allowed("goals"), minutes: allowed("minutes"), powers: Boolean(rules && rules.powers) },
    };
  }

  // --------------------------------------------------------------------- room

  // Everybody plays with what is saved for player 1 on their own computer
  function myself() {
    const { carId, paintId, finish, trail, party } = savedLook(0);
    return {
      name: cleanName(Settings.get("names")[0]),
      look: { car: carId, paint: paintId, finish, trail, party, spare: savedLook(1).paintId },
    };
  }
  // The host puts the room together from both players
  function describeRoom() {
    const me = myself(), other = guest || { name: "", look: cleanLook({ paint: savedLook(1).paintId }) };
    const look = Object.assign({}, other.look);
    // Two cars of the same colour could not be told apart
    if (look.paint === me.look.paint) {
      look.paint = [look.spare, ...Object.keys(PAINTS)].find((paint) => paint !== me.look.paint);
    }
    room = {
      names: [me.name || PAINTS[me.look.paint].name, other.name || PAINTS[look.paint].name],
      looks: [me.look, look],
      ball: Shop.chosen("ball", 0),
      rules: { goals: Settings.get("goals"), minutes: Settings.get("minutes"), powers: Settings.get("powers") },
    };
  }
  // Call it after a change of the own name, car, colour or of the rules
  function update() {
    if (role === "host") {
      describeRoom();
      tell("room", room);
    } else if (role === "guest") tell("me", myself());
    handlers.room();
  }

  // ---------------------------------------------------------------- connection

  function loadLibrary() {
    if (window.Peer) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "libs/peerjs.min.js";
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error("library"));
      };
      document.head.append(script);
    });
  }
  const PROBLEMS = {
    "peer-unavailable": "There is no room with this code. Check it, or ask for a new one.",
    "browser-incompatible": "This browser cannot play online. Try a current Chrome, Edge, Firefox or Safari.",
    full: "Somebody else is already playing in this room.",
    version: "You two have different versions of the game. Both of you should reload the page.",
    blocked: "No direct connection was possible. A firewall, a VPN or a strict network can block it; another network often helps.",
    service: "The service that connects players cannot be reached. Check your internet connection and try again.",
  };
  const problem = (type) => PROBLEMS[type] || PROBLEMS.service;

  function newCode() {
    const numbers = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
    return [...numbers].map((number) => LETTERS[number % LETTERS.length]).join("");
  }
  const cleanCode = (text) => String(text).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);

  // Both resolve once the room is open, or reject with a text for the player
  async function create() {
    const mine = reset();
    try {
      await loadLibrary();
    } catch (error) {
      throw new Error(problem("service"));
    }
    for (let tries = 0; tries < 4; tries++) {
      if (mine !== attempt) return false;
      const wanted = newCode();
      const error = await openPeer(PREFIX + wanted);
      if (mine !== attempt) return false;
      if (!error) {
        role = "host";
        code = wanted;
        describeRoom();
        peer.on("connection", welcome);
        return true;
      }
      closePeer();
      if (error !== "unavailable-id") throw new Error(problem(error));
    }
    throw new Error(problem("service"));
  }
  async function join(text) {
    const wanted = cleanCode(text), mine = reset();
    if (wanted.length !== CODE_LENGTH) throw new Error(`A room code has ${CODE_LENGTH} letters and numbers.`);
    try {
      await loadLibrary();
    } catch (error) {
      throw new Error(problem("service"));
    }
    let error = await openPeer();
    if (mine !== attempt) return false;
    if (!error) error = await connect(wanted);
    if (mine !== attempt) return false;
    if (!error) return true;
    reset();
    throw new Error(problem(error));
  }

  // Resolves with nothing, or with the kind of problem
  function openPeer(id) {
    return new Promise((resolve) => {
      const options = { debug: 0 };
      const own = (peer = id ? new Peer(id, options) : new Peer(options));
      timeout = setTimeout(() => resolve("service"), CONNECT_TIME);
      own.on("open", () => {
        clearTimeout(timeout);
        resolve();
      });
      own.on("error", ({ type }) => {
        clearTimeout(timeout);
        resolve(type);
      });
      // Without this service nobody new can join, but a running match does not need it
      own.on("disconnected", () => {
        setTimeout(() => {
          if (own === peer && role === "host" && !own.destroyed && own.disconnected) own.reconnect();
        }, 2000);
      });
    });
  }
  function connect(wanted) {
    return new Promise((resolve) => {
      const connection = peer.connect(PREFIX + wanted, { serialization: "json", reliable: true });
      timeout = setTimeout(() => resolve("blocked"), CONNECT_TIME);
      peer.on("error", ({ type }) => resolve(type));
      connection.on("open", () => {
        openFast(connection);
        connection.send({ type: "hello", version: PROTOCOL, ...myself() });
      });
      // The first answer tells whether we may come in
      connection.on("data", (message) => {
        if (control) return receive(connection, message);
        const type = message && message.type;
        if (type === "room") {
          clearTimeout(timeout);
          role = "guest";
          code = wanted;
          room = cleanRoom(message);
          start(connection);
          resolve();
        } else if (type === "full" || type === "version") resolve(type);
      });
      connection.on("close", () => (control === connection ? lost() : resolve("blocked")));
      connection.on("error", () => control !== connection && resolve("blocked"));
    });
  }
  // Somebody knocks on the host's door
  function welcome(connection) {
    connection.on("open", () => openFast(connection));
    connection.on("data", (message) => {
      if (control === connection) return receive(connection, message);
      if (!message || message.type !== "hello") return;
      const refusal = message.version !== PROTOCOL ? "version" : control ? "full" : null;
      if (refusal) {
        connection.send({ type: refusal });
        setTimeout(() => connection.close(), 1000);
        return;
      }
      guest = { name: cleanName(message.name), look: cleanLook(message.look) };
      start(connection);
      update();
      handlers.joined();
    });
    connection.on("close", () => control === connection && lost());
  }
  function start(connection) {
    control = connection;
    fast = connection.fast;
    ping = null;
    input = { drive: 0, steer: 0, time: -1e9, number: -1 };
    sent = { drive: 0, steer: 0, time: 0, number: 0 };
    lastHeard = performance.now();
    heartbeat = setInterval(() => {
      if (performance.now() - lastHeard > SILENCE) return lost();
      tell("ping", { time: performance.now() });
      handlers.ping();
    }, 1000);
  }

  // Both sides open it with the same number, so it needs no introduction of its own
  function openFast(connection) {
    const channel = connection.peerConnection.createDataChannel("fast", {
      negotiated: true, id: 100, ordered: false, maxRetransmits: 0,
    });
    channel.binaryType = "arraybuffer";
    channel.onmessage = ({ data }) => {
      if (control !== connection || !(data instanceof ArrayBuffer)) return;
      lastHeard = performance.now();
      if (role === "guest") handlers.snapshot(data);
      else if (data.byteLength === 8) readInput(new DataView(data));
    };
    connection.fast = channel;
  }
  function sendFast(buffer) {
    // A queue would only make everything later
    if (fast && fast.readyState === "open" && fast.bufferedAmount < 4000) fast.send(buffer);
  }

  // ------------------------------------------------------------------ messages

  // Does nothing unless somebody is connected, so the game can always call it
  function tell(type, data) {
    if (control && control.open) control.send({ ...data, type });
  }
  // The same, for what only the host decides
  function report(type, data) {
    if (role === "host") tell(type, data);
  }
  // What each side may ask of the other one
  const ACCEPTS = {
    host: ["me", "pause", "resume", "again", "lobby"],
    guest: ["room", "start", "kickoff", "play", "goal", "golden", "finish", "result", "pause", "resume", "lobby", "again", "away",
      "out", "bubble", "collect", "effects", "shockwave", "places", "shot"],
  };
  function receive(connection, message) {
    lastHeard = performance.now();
    if (!message || typeof message !== "object") return;
    const { type } = message;
    if (type === "ping") tell("pong", { time: Number(message.time) || 0 });
    else if (type === "pong") ping = Math.max(0, Math.round(performance.now() - message.time)) || 0;
    else if (type === "bye") lost(true);
    else if (!ACCEPTS[role].includes(type)) return;
    else if (type === "me") {
      guest = { name: cleanName(message.name), look: cleanLook(message.look) };
      update();
    } else if (type === "room") {
      room = cleanRoom(message);
      handlers.room();
    } else {
      if (type === "start") room = cleanRoom(message);
      handlers.message(type, message);
    }
  }

  // ------------------------------------------------------------------ controls

  // drive and steer from -1 to 1. Changes go out at once, and are repeated in case
  // one gets lost.
  function sendInput({ drive, steer }) {
    const now = performance.now(), changed = drive !== sent.drive || steer !== sent.steer;
    if (now - sent.time < (changed ? 7 : 33)) return;
    sent = { drive, steer, time: now, number: sent.number + 1 };
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(0, sent.number);
    view.setInt8(4, Math.round(drive * 100));
    view.setInt8(5, Math.round(steer * 100));
    sendFast(view.buffer);
  }
  function readInput(view) {
    const number = view.getUint32(0), limit = (value) => Math.max(-1, Math.min(1, value / 100));
    if (number <= input.number) return;
    input = { number, drive: limit(view.getInt8(4)), steer: limit(view.getInt8(5)), time: performance.now() };
  }

  // ----------------------------------------------------------------------- end

  function closePeer() {
    clearTimeout(timeout);
    if (peer) peer.destroy();
    peer = null;
  }
  function disconnect() {
    clearInterval(heartbeat);
    if (control) control.close();
    control = fast = guest = ping = null;
  }
  // Returns the number of this attempt; later ones make it worthless
  function reset() {
    disconnect();
    closePeer();
    role = code = room = null;
    return ++attempt;
  }
  // The other player is gone. said: they left on purpose
  function lost(said) {
    if (!control) return;
    const wasHost = role === "host", name = room.names[wasHost ? 1 : 0];
    if (wasHost) {
      // The room stays open for the next one
      disconnect();
      describeRoom();
    } else reset();
    handlers.lost(said ? `${name} left the room.` : `The connection to ${name} was lost.`);
  }
  function leave() {
    tell("bye");
    const old = peer;
    clearInterval(heartbeat);
    control = fast = guest = ping = peer = null;
    role = code = room = null;
    attempt++;
    // A moment for the goodbye to go out
    if (old) setTimeout(() => old.destroy(), 300);
  }
  window.addEventListener("pagehide", () => tell("bye"));

  return {
    connect: (actions) => (handlers = actions),
    create,
    join,
    leave,
    update,
    tell,
    report,
    sendFast,
    sendInput,
    cleanCode,
    get role() { return role; },
    get code() { return code; },
    get room() { return room; },
    get ping() { return ping; },
    get isConnected() { return Boolean(control); },
    // Which car is driven on this computer: 0 or 1, or null for a local match
    get me() { return role === "host" ? 0 : role === "guest" ? 1 : null; },
    get link() { return `${location.origin}${location.pathname}?room=${code}`; },
    // The guest's controls. Nothing heard for a while: let go of the pedals.
    get input() { return performance.now() - input.time < 500 ? input : { drive: 0, steer: 0 }; },
    // The look of a player in the room, like playerLook()
    look(player) {
      if (!room) return null;
      const { car, paint, finish, trail, party } = room.looks[player];
      return { carId: car, car: CARS[car], paintId: paint, paint: PAINTS[paint], finish, trail, party };
    },
  };
})();
