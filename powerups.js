/*
 * Power-ups: bubbles that float over the pitch. Driving through one pops it and
 * starts its effect at once, so there is no extra key to learn.
 *
 * seconds: how long the effect lasts; without it the effect happens once.
 * on: whose car the effect changes, "self" or "other". Left out if it is not about a car.
 * icon: an SVG path in a 24 x 24 box.
 */
const POWERS = {
  turbo: {
    name: "Turbo", text: "Drive much faster", seconds: 5, on: "self", color: "#ffa62b",
    icon: "M13.5 1.5L4 13.5h6.5L9 22.5 20 9.5h-7z",
  },
  giant: {
    name: "Giant car", text: "Your car grows big and heavy", seconds: 8, on: "self", color: "#ffd23f",
    icon: "M3 3h8.5L8.4 6.1l3.4 3.4-2.3 2.3-3.4-3.4L3 11.5z M21 21h-8.5l3.1-3.1-3.4-3.4 2.3-2.3 3.4 3.4 3.1-3.1z",
  },
  shot: {
    name: "Power shot", text: "Blasts your next touch", seconds: 10, on: "self", color: "#ff5a4a",
    icon: "M12 1l2.4 6.2L20.5 4 18 10l5 2-5 2 2.5 6-6.1-3.2L12 23l-2.4-6.2L3.5 20 6 14l-5-2 5-2L3.5 4l6.1 3.2z",
  },
  magnet: {
    name: "Magnet", text: "Pulls the ball to your car", seconds: 5, on: "self", color: "#c77dff",
    icon: "M3 9h5v4a4 4 0 0 0 8 0V9h5v4a9 9 0 0 1-18 0z M3 2h5v5H3z M16 2h5v5h-5z",
  },
  double: {
    name: "Double goal", text: "Your next goal counts twice", seconds: 15, on: "self", color: "#fff06a",
    icon: "M1 9.7L3.2 7.5l2.8 2.8 2.8-2.8L11 9.7l-2.8 2.8 2.8 2.8-2.2 2.2L6 14.7l-2.8 2.8L1 15.3l2.8-2.8z M12.5 9.5C12.5 6 14.8 4 17.6 4c3 0 5 1.9 5 4.6 0 3-2.3 5-5 7.9H23V20H12.7v-3C16 13.5 19 11 19 8.9c0-1-.5-1.6-1.4-1.6-1 0-1.6.8-1.6 2.2z",
  },
  freeze: {
    name: "Freeze", text: "Stops the other car", seconds: 2.5, on: "other", color: "#6fdcff",
    icon: "M10.8 1h2.4v22h-2.4z M20.9 5.5l1.2 2.1L3.1 18.5l-1.2-2z M1.9 7.6l1.2-2.1 19 11-1.2 2z M12 3.2l3.4-2 1 1.7L12 5.6 7.6 2.9l1-1.7z M12 20.8l-3.4 2-1-1.7L12 18.4l4.4 2.7-1 1.7z",
  },
  shrink: {
    name: "Shrink", text: "Makes the other car tiny", seconds: 8, on: "other", color: "#4f9dff",
    icon: "M11.5 11.5H3l3.1-3.1L1.7 4 4 1.7l4.4 4.4L11.5 3z M12.5 12.5H21l-3.1 3.1 4.4 4.4-2.3 2.3-4.4-4.4-3.1 3.1z",
  },
  oil: {
    name: "Oil", text: "The other car loses its grip", seconds: 6, on: "other", color: "#9aa7c7",
    icon: "M12 1C8.2 7 4.5 10.9 4.5 15.5a7.5 7.5 0 0 0 15 0C19.5 10.9 15.8 7 12 1z",
  },
  crossed: {
    name: "Crossed wires", text: "Swaps the other car's left and right", seconds: 5, on: "other", color: "#ff7ad9",
    icon: "M16 1.5l7 5-7 5V8.2h-2.5L7.6 19H1v-3.4h4.6L11.5 4.8H16z M16 12.5l7 5-7 5v-3.3h-4.5l-1.9-3.4 2-3.6 1.9 3.6H16z M1 4.8h6.6l1.8 3.3-2 3.6-1.8-3.5H1z",
  },
  shockwave: {
    name: "Shockwave", text: "Throws the ball and the other car away from you", color: "#ff8a3c",
    icon: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M10.7 1h2.6v4.8h-2.6z M10.7 18.2h2.6V23h-2.6z M1 10.7h4.8v2.6H1z M18.2 10.7H23v2.6h-4.8z M3.3 5.1l1.8-1.8 3.4 3.4-1.8 1.8z M15.5 17.3l1.8-1.8 3.4 3.4-1.8 1.8z M18.9 3.3l1.8 1.8-3.4 3.4-1.8-1.8z M6.7 15.5l1.8 1.8-3.4 3.4-1.8-1.8z",
  },
  places: {
    name: "Swap places", text: "The two cars trade positions", color: "#5af0e0",
    icon: "M12 2.5a9.5 9.5 0 0 1 9 6.5H24l-4.5 5.5L15 9h2.7A6.3 6.3 0 0 0 7.5 7.6L5.3 5.3A9.5 9.5 0 0 1 12 2.5z M12 21.5A9.5 9.5 0 0 1 3 15H0l4.5-5.5L9 15H6.3a6.3 6.3 0 0 0 10.2 1.4l2.2 2.3A9.5 9.5 0 0 1 12 21.5z",
  },
  shield: {
    name: "Goal shield", text: "Closes your own goal", seconds: 8, color: "#62f0a0",
    icon: "M12 1.5l9 3.2v6.6c0 5.4-3.8 9.4-9 11.2-5.2-1.8-9-5.8-9-11.2V4.7z",
  },
  narrow: {
    name: "Small goal", text: "Makes your own goal much smaller", seconds: 12, color: "#b6f25c",
    icon: "M1 4h22v16h-3.2V7.2H4.2V20H1z M8 10.5h8V20h-2.6v-6.9h-2.8V20H8z",
  },
  switch: {
    name: "Switch goals", text: "Both players defend the opposite goal", seconds: 10, color: "#ff9ecb",
    icon: "M16 1.5l7 5.3-7 5.3V8.6H2V5h14z M8 11.9v3.5h14V19H8v3.5l-7-5.3z",
  },
  bigball: {
    name: "Giant ball", text: "The ball grows huge", seconds: 10, color: "#e8edf7",
    icon: "M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22z M12 7l5 3.6-1.9 5.9H8.9L7 10.6z",
  },
  extraball: {
    name: "Extra ball", text: "A second ball that counts as well", seconds: 15, color: "#8cc6ff",
    icon: "M8.5 2.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M18 13a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6z",
  },
  dark: {
    name: "Lights out", text: "Only the headlights stay on", seconds: 7, color: "#8f86ff",
    icon: "M14.5 1.5A10.6 10.6 0 1 0 22.5 16 9 9 0 0 1 14.5 1.5z",
  },
};

const GIANT_CAR = 1.6, TINY_CAR = 0.6, OIL_GRIP = 0.4;
const BALL_RADIUS = { normal: 5, giant: 9 };
const SMALL_GOAL = 24; // half the width that stays open

// Online, the host decides everything here and tells the guest, who shows the same.
class PowerUps {
  // robots: [player 1, player 2]
  constructor(robots, ball) {
    this.robots = robots;
    this.ball = ball;
    this.extraBall = null;
    this.bubbles = [];
    this.barriers = {}; // walls in front of the goals, by name
    this.active = [{}, {}]; // for each player: power -> seconds left
    this.collected = [0, 0];
    this.nextSpawn = 0;
  }

  either(power) {
    return Boolean(this.active[0][power] || this.active[1][power]);
  }
  get balls() {
    return this.extraBall ? [this.ball, this.extraBall] : [this.ball];
  }
  // The goal that a player defends: 1 at z+, -1 at z-
  goalSide(player) {
    return (player === 0 ? 1 : -1) * (this.either("switch") ? -1 : 1);
  }

  // Removes all bubbles and effects
  clear() {
    this.bubbles.forEach((bubble) => bubble.visual.remove());
    this.bubbles = [];
    this.active = [{}, {}];
    this.update();
    this.nextSpawn = 1.2;
  }

  // Runs once per frame while the ball is in play
  tick(dt) {
    this.nextSpawn -= dt;
    if (this.nextSpawn <= 0 && this.bubbles.length < 5) {
      this.spawn();
      // The first ones come quickly, then there is a steady supply
      this.nextSpawn = this.bubbles.length < 3 ? 0.8 : 4 + Math.random() * 3;
    }
    this.robots.forEach((robot, player) => {
      const { x, z } = robot.robotObj.body.position;
      const reach = 5 + 8 * Math.max(1, robot.size);
      const reached = this.bubbles.find((bubble) => Math.hypot(bubble.x - x, bubble.z - z) < reach);
      if (reached) {
        this.collect(player, reached);
        this.start(player, reached.power);
      }

      const active = this.active[player];
      Object.keys(active).forEach((power) => {
        active[power] -= dt;
        if (active[power] <= 0) this.stop(player, power);
      });
    });
    this.warn();
  }
  // The goals blink before they switch back
  warn() {
    const left = Math.max(this.active[0].switch || 0, this.active[1].switch || 0);
    Graphics.warnGoals(left > 0 && left < 2);
  }

  spawn() {
    const far = (x, z, others, distance) => others.every((p) => Math.hypot(p.x - x, p.z - z) > distance);
    const cars = this.robots.map((robot) => robot.robotObj.body.position);
    // A free place, not right in front of a car
    for (let attempt = 0; attempt < 30; attempt++) {
      const x = (Math.random() * 2 - 1) * (ARENA.halfX - 25);
      const z = (Math.random() * 2 - 1) * (ARENA.halfZ - 40);
      if (!far(x, z, cars, 40) || !far(x, z, this.bubbles, 50)) continue;
      // Neither what is on the pitch already nor what came just before
      const pool = Object.keys(POWERS).filter(
        (power) => !this.bubbles.some((b) => b.power === power) && !(this.recent || []).includes(power)
      );
      const power = pool[Math.floor(Math.random() * pool.length)];
      this.recent = [power, ...(this.recent || [])].slice(0, 6);
      this.addBubble({ id: (this.lastId = (this.lastId || 0) + 1), x, z, power });
      return;
    }
  }
  addBubble({ id, x, z, power }) {
    this.bubbles.push({ id, x, z, power, visual: Graphics.createBubble(POWERS[power], x, z) });
    Online.report("bubble", { id, x, z, power });
  }

  collect(player, bubble) {
    Online.report("collect", { player, id: bubble.id });
    this.bubbles.splice(this.bubbles.indexOf(bubble), 1);
    bubble.visual.pop();
    this.collected[player]++;
    const { name, text, on } = POWERS[bubble.power];
    Sound.powerUp(on === "other");
    UI.toast(`${name}: ${text.charAt(0).toLowerCase()}${text.slice(1)}`, 2200);
  }

  start(player, power) {
    if (power === "shockwave") return this.shockwave(player);
    if (power === "places") return this.swapPlaces();
    // Taken again, it moves to the end: the newest effect decides the colour of the ring
    delete this.active[player][power];
    this.active[player][power] = POWERS[power].seconds;
    this.update();
  }

  stop(player, power) {
    delete this.active[player][power];
    this.update();
  }

  // Makes the cars, the balls and the arena match the active effects
  update() {
    Online.report("effects", { active: this.active });
    this.robots.forEach((robot, player) => {
      const own = this.active[player], hostile = this.active[1 - player];
      if (robot.turbo !== Boolean(own.turbo)) robot.setTurbo(Boolean(own.turbo));
      if (robot.frozen !== Boolean(hostile.freeze)) robot.setFrozen(Boolean(hostile.freeze));
      if (robot.crossed !== Boolean(hostile.crossed)) robot.setCrossed(Boolean(hostile.crossed));
      const size = (own.giant ? GIANT_CAR : 1) * (hostile.shrink ? TINY_CAR : 1), grip = hostile.oil ? OIL_GRIP : 1;
      if (robot.size !== size || robot.grip !== grip) {
        robot.rebuild({ size, grip });
        this.balls.forEach((ball) => ball.moveAwayFrom(robot));
      }
      // The ring under a car has the colour of the newest effect on it
      const ring = [
        ...Object.keys(hostile).filter((power) => POWERS[power].on === "other" && power !== "freeze"),
        ...Object.keys(own).filter((power) => POWERS[power].on === "self"),
      ].pop();
      Graphics.setAura(player, ring ? POWERS[ring].color : null);
    });

    const radius = this.either("bigball") ? BALL_RADIUS.giant : BALL_RADIUS.normal;
    if (this.ball.radius !== radius) this.ball.resize(radius);
    if (this.either("extraball") && !this.extraBall) {
      this.extraBall = new ballWrapper(1);
      // Drops in on the halfway line, on the side with more room
      const side = this.ball.ballObj.ballMesh.position.x > 0 ? -1 : 1;
      this.extraBall.createBall({ x: side * 60, y: 25, z: 0 });
      if (this.onNewBall) this.onNewBall(this.extraBall);
    } else if (!this.either("extraball") && this.extraBall) {
      this.extraBall.remove();
      this.extraBall = null;
    }

    Graphics.setGoalOwners(this.goalSide(0) === 1 ? [0, 1] : [1, 0]);
    Graphics.setDark(this.either("dark"));
    this.updateBarriers();
  }

  updateBarriers() {
    const wanted = {};
    [0, 1].forEach((player) => {
      const side = this.goalSide(player);
      const width = ARENA.goalHalf - 2.5 - SMALL_GOAL;
      if (this.active[player].shield) wanted[`shield ${player} ${side}`] = [player, side, 0, ARENA.goalHalf * 2 - 5];
      if (this.active[player].narrow) {
        [-1, 1].forEach((end) => {
          wanted[`narrow ${player} ${side} ${end}`] = [player, side, end * (SMALL_GOAL + width / 2), width];
        });
      }
    });
    Object.keys(this.barriers).forEach((name) => {
      if (wanted[name]) return;
      scene.remove(this.barriers[name]);
      delete this.barriers[name];
    });
    Object.keys(wanted).forEach((name) => {
      if (!this.barriers[name]) this.barriers[name] = createGoalBarrier(...wanted[name]);
    });
  }

  shockwave(player) {
    const centre = this.robots[player].robotObj.body.position, other = this.robots[1 - player];
    const away = (position) => position.clone().sub(centre).setY(0);
    const push = (distance, near, reach) => near * Math.max(0.25, 1 - distance / reach);
    const toCar = away(other.robotObj.body.position), carDistance = toCar.length();
    other.knock(toCar.normalize().multiplyScalar(push(carDistance, 85, 260)).setY(14));
    this.balls.forEach((ball) => {
      const toBall = away(ball.ballObj.ballMesh.position), distance = toBall.length();
      ball.launch(toBall.normalize().multiplyScalar(push(distance, 115, 320)).setY(14));
    });
    this.showShockwave(player);
  }
  showShockwave(player) {
    const { x, z } = this.robots[player].robotObj.body.position;
    Graphics.createShockwave(x, z, POWERS.shockwave.color, 130);
    Sound.powerShot();
    Online.report("shockwave", { player });
  }

  swapPlaces() {
    this.showSwap();
    const places = this.robots.map((robot) => robot.robotObj.body.position.clone());
    this.robots.forEach((robot, player) => robot.rebuild({ position: places[1 - player], stop: true }));
    this.robots.forEach((robot) => this.balls.forEach((ball) => ball.moveAwayFrom(robot)));
  }

  showSwap() {
    this.robots.forEach(({ robotObj }) => {
      const { x, z } = robotObj.body.position;
      Graphics.createShockwave(x, z, POWERS.places.color, 26);
    });
    Online.report("places");
  }

  // ------------------------------------------------------ on the guest's computer

  // What the host says. Anything that makes no sense is left out.
  follow(type, message) {
    const player = message.player === 1 ? 1 : 0;
    const known = (power) => typeof power === "string" && Object.prototype.hasOwnProperty.call(POWERS, power);
    if (type === "bubble") {
      const [x, z] = [message.x, message.z].map(Number);
      if (known(message.power) && Number.isFinite(x + z) && this.bubbles.length < 20) this.addBubble({ ...message, x, z });
    } else if (type === "collect") {
      const bubble = this.bubbles.find(({ id }) => id === message.id);
      if (bubble) this.collect(player, bubble);
    } else if (type === "effects") {
      this.active = [0, 1].map((i) => {
        const clean = {};
        Object.entries((message.active && message.active[i]) || {}).forEach(([power, left]) => {
          if (known(power) && POWERS[power].seconds && left > 0) clean[power] = Math.min(Number(left), POWERS[power].seconds);
        });
        return clean;
      });
      this.update();
    } else if (type === "shockwave") this.showShockwave(player);
    else if (type === "places") this.showSwap();
    else if (type === "shot") Sound.powerShot();
  }
  // The effects run down here as well, but only the host ends them
  tickMirrored(dt) {
    this.active.forEach((active) =>
      Object.keys(active).forEach((power) => (active[power] = Math.max(0.01, active[power] - dt))));
    this.warn();
  }

  // Runs once per physics step
  physicsStep() {
    this.robots.forEach((robot, player) => {
      if (this.active[player].magnet) {
        const car = robot.robotObj.body.position;
        const distance = (ball) => ball.ballObj.ballMesh.position.distanceTo(car);
        this.pullBall(robot, this.balls.reduce((a, b) => (distance(b) < distance(a) ? b : a)));
      }
      if (this.active[player].turbo) robot.pushForward();
    });
  }

  // Steers the ball to a point just in front of the car
  pullBall(robot, { ballObj, radius }) {
    const car = robot.robotObj.body, ball = ballObj.ballMesh;
    const forward = robot.forward();
    const pull = car.position.clone().addScaledVector(forward, 10 * robot.size + radius).sub(ball.position).setY(0);
    const distance = pull.length();
    if (distance > 110 || ball.position.y < 0) return;
    // Speed that the ball should have: the car's own, plus some towards the point
    const wanted = car._physijs.linearVelocity.clone().setY(0)
      .addScaledVector(pull.normalize(), Math.min(70, distance * 4));
    const velocity = ball._physijs.linearVelocity.clone();
    const change = wanted.sub(velocity).setY(0).multiplyScalar(distance > 40 ? 0.05 : 0.12);
    ball.setLinearVelocity(velocity.add(change));
  }

  // Called for every touch of a ball
  touch(player, ball) {
    if (!this.active[player].shot) return;
    this.stop(player, "shot");
    const position = ball.ballObj.ballMesh.position, car = this.robots[player].robotObj.body;
    // Mostly the direction of the hit, helped a little towards the goal
    const hit = position.clone().sub(car.position).setY(0).normalize();
    const goal = new THREE.Vector3(0, 0, -this.goalSide(player) * ARENA.halfZ).sub(position).setY(0).normalize();
    const helps = hit.dot(goal) > 0;
    const direction = hit.multiplyScalar(helps ? 0.55 : 1).addScaledVector(goal, helps ? 0.45 : 0).normalize();
    ball.launch(direction.multiplyScalar(BALL_LIMIT.speed * 0.98).setY(12));
    Sound.powerShot();
    Online.report("shot");
  }
}

// A wall on the goal line, which the ball and the cars bounce off.
// player: whose colour it has. side: 1 or -1. x, width: which part it covers.
function createGoalBarrier(player, side, x, width) {
  const barrier = new Physijs.BoxMesh(
    new THREE.BoxGeometry(width, 36, 2),
    Physijs.createMaterial(new THREE.MeshBasicMaterial(), 0.5, 0),
    0
  );
  barrier.position.set(x, 18.5, side * (ARENA.halfZ - 1));
  barrier.bounce = BOUNCE.wall;
  scene.add(barrier);
  Graphics.dressBarrier(player, barrier);
  return barrier;
}
