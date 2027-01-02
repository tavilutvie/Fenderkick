/*
 * Shows the host's match on the guest's computer.
 *
 * After every physics step the host packs the places of the balls and the cars into
 * a small message. The guest shows them a moment later, so that there are always two
 * of them to blend between, even when some are late or lost.
 */
const Mirror = (function () {
  const HEADER = 16, BODY = 14; // bytes
  const PARTS = ["body", "wheel_fl", "wheel_fr", "wheel_bl", "wheel_br"];
  const PLACE = 100, TURN = 32767; // precision: 1 / 100 of a unit
  const LIMIT = TURN / PLACE;
  const JUMP = 25; // further than this between two messages is not driving, but a new place
  const EXTRAPOLATE = 70; // milliseconds to go on with the same speed when nothing arrives

  let hit = 0; // loudest hit since the last message, for the sound
  let lastSent = 0;

  // Always in the same order: balls, then the parts of both cars
  const bodies = ({ robots, powers }) => [
    ...powers.balls.map((ball) => ball.ballObj.ballMesh),
    ...[].concat(...robots.map(({ robotObj }) => PARTS.map((part) => robotObj[part]))),
  ];

  // --------------------------------------------------------------------- host

  function send(match) {
    const now = performance.now();
    if (now - lastSent < 12) return;
    lastSent = now;
    const list = bodies(match), view = new DataView(new ArrayBuffer(HEADER + list.length * BODY));
    view.setUint8(0, 1);
    view.setUint8(1, match.powers.balls.length);
    view.setUint8(2, Math.round(Math.min(1, hit) * 255));
    match.robots.forEach((robot, i) => {
      const left = match.state === "playing" ? robot.overturnedTimeLeft() : null;
      view.setUint8(3 + i, left === null ? 0 : Math.max(1, Math.ceil(left)));
    });
    view.setUint32(8, now);
    view.setFloat32(12, match.clock);
    list.forEach(({ position, quaternion }, i) => {
      const at = HEADER + i * BODY;
      position.toArray().forEach((value, k) =>
        view.setInt16(at + k * 2, Math.round(THREE.MathUtils.clamp(value, -LIMIT, LIMIT) * PLACE)));
      quaternion.toArray().forEach((value, k) => view.setInt16(at + 6 + k * 2, Math.round(value * TURN)));
    });
    hit = 0;
    Online.sendFast(view.buffer);
  }

  // -------------------------------------------------------------------- guest

  let frames = []; // { time, view }, the oldest first
  let since = 0; // older ones belong to what was before the last kickoff
  let lateness = []; // arrival - time of the last messages
  let lastShown = 0, usual = 16, busyUntil = 0; // milliseconds: last and usual frame, and when this page itself was too slow to take messages
  let shift = null; // what to subtract from our clock to know which moment to show

  function receive(buffer, match) {
    const view = new DataView(buffer), count = (buffer.byteLength - HEADER) / BODY;
    if (buffer.byteLength < HEADER || view.getUint8(0) !== 1 || count !== view.getUint8(1) + PARTS.length * 2) return;
    const time = view.getUint32(8), now = performance.now();
    // The time that a message waited for a busy page says nothing about the connection
    if ((now > busyUntil && now - lastShown < Math.max(50, usual * 2)) || !lateness.length) lateness.push(now - time);
    if (lateness.length > 150) lateness.shift();
    if (time < since || (frames.length && time <= frames[frames.length - 1].time)) return;
    frames.push({ time, view });
    if (frames.length > 40) frames.shift();
    if (view.getUint8(2)) Sound.hit(view.getUint8(2) / 255);
    match.clock = view.getFloat32(12) || 0;
    match.overturned = [view.getUint8(3), view.getUint8(4)];
  }
  // As little delay as the connection allows: what nearly all messages need, and one more
  function wantedShift() {
    const sorted = lateness.slice().sort((a, b) => a - b), fastest = sorted[0];
    const late = sorted[Math.floor(sorted.length * 0.95)] - fastest;
    return fastest + THREE.MathUtils.clamp(late + 19, 20, 160);
  }

  const a = new THREE.Vector3(), b = new THREE.Vector3(), from = new THREE.Quaternion(), to = new THREE.Quaternion();
  function read(view, index, position, quaternion) {
    const at = HEADER + index * BODY;
    position.set(...[0, 2, 4].map((k) => view.getInt16(at + k) / PLACE));
    quaternion.set(...[6, 8, 10, 12].map((k) => view.getInt16(at + k) / TURN)).normalize();
  }
  // Puts everything where it was at the moment to show. Runs once per frame.
  function show(match, dt) {
    const now = performance.now();
    const frame = now - lastShown;
    if (frame > Math.max(60, usual * 2.5)) busyUntil = now + 200;
    usual += (Math.min(frame, 300) - usual) * 0.05;
    lastShown = now;
    if (!frames.length) return;
    const wanted = wantedShift();
    // Slides to a new delay, so that nobody sees the time jump
    shift = shift === null || Math.abs(wanted - shift) > 400 ? wanted : shift + (wanted - shift) * Math.min(1, dt * 3);
    const time = performance.now() - shift;
    while (frames.length > 2 && frames[1].time <= time) frames.shift();
    const [first, second] = frames.length > 1 ? frames : [frames[0], frames[0]];
    const gap = second.time - first.time;
    const share = gap ? THREE.MathUtils.clamp((time - first.time) / gap, 0, 1 + EXTRAPOLATE / gap) : 0;

    // For a moment the number of balls can differ, until the message about it is here
    const balls = first.view.getUint8(1), otherBalls = second.view.getUint8(1), list = bodies(match);
    const own = match.powers.balls.length;
    list.forEach((mesh, i) => {
      const index = (count) => (i < own ? (i < count ? i : -1) : i - own + count);
      const one = index(balls), two = index(otherBalls);
      if (one < 0 && two < 0) return;
      read(first.view, one < 0 ? 0 : one, a, from);
      read(second.view, two < 0 ? 0 : two, b, to);
      const jumped = one < 0 || two < 0 || a.distanceTo(b) > JUMP;
      if (jumped) {
        const late = one < 0 || (two >= 0 && share >= 1);
        mesh.position.copy(late ? b : a);
        mesh.quaternion.copy(late ? to : from);
      } else {
        mesh.position.lerpVectors(a, b, share);
        THREE.Quaternion.slerp(from, to, mesh.quaternion, Math.min(1, share));
      }
    });
  }

  return {
    send,
    receive,
    show,
    // strength: 0 - 1
    hit: (strength) => (hit = Math.max(hit, strength)),
    // A new kickoff. time: on the host's clock
    clear(time) {
      frames = [];
      since = Number(time) || 0;
      hit = 0;
    },
    forget() {
      frames = [];
      lateness = [];
      shift = null;
      since = 0;
    },
    get delay() { return shift === null ? 0 : Math.round(shift - Math.min(...lateness)); },
  };
})();
