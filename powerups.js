/*
 * Power-ups: bubbles that float over the pitch. Driving through one pops it and
 * starts its effect at once, so there is no extra key to learn.
 *
 * seconds: how long the effect lasts. icon: an SVG path in a 24 x 24 box.
 */
const POWERS = {
  turbo: {
    name: "Turbo", text: "Drive much faster", seconds: 5, color: "#ffa62b",
    icon: "M13.5 1.5L4 13.5h6.5L9 22.5 20 9.5h-7z",
  },
  shot: {
    name: "Power shot", text: "Blasts your next touch", seconds: 10, color: "#ff5a4a",
    icon: "M12 1l2.4 6.2L20.5 4 18 10l5 2-5 2 2.5 6-6.1-3.2L12 23l-2.4-6.2L3.5 20 6 14l-5-2 5-2L3.5 4l6.1 3.2z",
  },
  magnet: {
    name: "Magnet", text: "Pulls the ball to your car", seconds: 5, color: "#c77dff",
    icon: "M3 9h5v4a4 4 0 0 0 8 0V9h5v4a9 9 0 0 1-18 0z M3 2h5v5H3z M16 2h5v5h-5z",
  },
  freeze: {
    name: "Freeze", text: "Stops the other car", seconds: 2.5, color: "#6fdcff",
    icon: "M10.8 1h2.4v22h-2.4z M20.9 5.5l1.2 2.1L3.1 18.5l-1.2-2z M1.9 7.6l1.2-2.1 19 11-1.2 2z M12 3.2l3.4-2 1 1.7L12 5.6 7.6 2.9l1-1.7z M12 20.8l-3.4 2-1-1.7L12 18.4l4.4 2.7-1 1.7z",
  },
  shield: {
    name: "Goal shield", text: "Closes your own goal", seconds: 8, color: "#62f0a0",
    icon: "M12 1.5l9 3.2v6.6c0 5.4-3.8 9.4-9 11.2-5.2-1.8-9-5.8-9-11.2V4.7z",
  },
};

class PowerUps {
  // robots: [player 1, player 2]
  constructor(robots, ball) {
    this.robots = robots;
    this.ball = ball;
    this.bubbles = [];
    this.shields = [null, null];
    this.active = [{}, {}]; // for each player: power -> seconds left
    this.collected = [0, 0];
    this.nextSpawn = 0;
  }

  // Removes all bubbles and effects
  clear() {
    this.bubbles.forEach((bubble) => bubble.visual.remove());
    this.bubbles = [];
    [0, 1].forEach((player) => Object.keys(this.active[player]).forEach((power) => this.stop(player, power)));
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
      const reached = this.bubbles.find((bubble) => Math.hypot(bubble.x - x, bubble.z - z) < 13);
      if (reached) this.collect(player, reached);

      const active = this.active[player];
      Object.keys(active).forEach((power) => {
        active[power] -= dt;
        if (active[power] <= 0) this.stop(player, power);
      });
    });
  }

  spawn() {
    const far = (x, z, others, distance) => others.every((p) => Math.hypot(p.x - x, p.z - z) > distance);
    const cars = this.robots.map((robot) => robot.robotObj.body.position);
    // A free place, not right in front of a car
    for (let attempt = 0; attempt < 30; attempt++) {
      const x = (Math.random() * 2 - 1) * (ARENA.halfX - 25);
      const z = (Math.random() * 2 - 1) * (ARENA.halfZ - 40);
      if (!far(x, z, cars, 40) || !far(x, z, this.bubbles, 50)) continue;
      // Kinds that are already on the pitch come up less often
      const kinds = Object.keys(POWERS).filter((power) => !this.bubbles.some((b) => b.power === power));
      const pool = kinds.length ? kinds : Object.keys(POWERS);
      const power = pool[Math.floor(Math.random() * pool.length)];
      this.bubbles.push({ x, z, power, visual: Graphics.createBubble(POWERS[power], x, z) });
      return;
    }
  }

  collect(player, bubble) {
    this.bubbles.splice(this.bubbles.indexOf(bubble), 1);
    bubble.visual.pop();
    this.collected[player]++;
    Sound.powerUp(bubble.power);
    this.start(player, bubble.power);
  }

  start(player, power) {
    this.active[player][power] = POWERS[power].seconds;
    if (power === "freeze") this.robots[1 - player].setFrozen(true);
    if (power === "turbo") this.robots[player].setTurbo(true);
    if (power === "shield" && !this.shields[player]) this.shields[player] = createGoalShield(player);
    this.showEffects(player);
  }

  stop(player, power) {
    delete this.active[player][power];
    if (power === "freeze") this.robots[1 - player].setFrozen(false);
    if (power === "turbo") this.robots[player].setTurbo(false);
    if (power === "shield" && this.shields[player]) {
      scene.remove(this.shields[player]);
      this.shields[player] = null;
    }
    this.showEffects(player);
  }

  // The ring under a car has the colour of the effect it got last
  showEffects(player) {
    const own = Object.keys(this.active[player]).filter((power) => power !== "freeze" && power !== "shield");
    Graphics.setAura(player, own.length ? POWERS[own[own.length - 1]].color : null);
  }

  // Runs once per physics step
  physicsStep() {
    const ball = this.ball.ballObj.ballMesh;
    this.robots.forEach((robot, player) => {
      if (this.active[player].magnet) this.pullBall(robot, ball);
      if (this.active[player].turbo) robot.pushForward();
    });
  }

  // Steers the ball to a point just in front of the car
  pullBall(robot, ball) {
    const car = robot.robotObj.body;
    const forward = robot.forward();
    const pull = car.position.clone().addScaledVector(forward, 15).sub(ball.position).setY(0);
    const distance = pull.length();
    if (distance > 110 || ball.position.y < 0) return;
    // Speed that the ball should have: the car's own, plus some towards the point
    const wanted = car._physijs.linearVelocity.clone().setY(0)
      .addScaledVector(pull.normalize(), Math.min(70, distance * 4));
    const velocity = ball._physijs.linearVelocity.clone();
    const change = wanted.sub(velocity).setY(0).multiplyScalar(distance > 40 ? 0.05 : 0.12);
    ball.setLinearVelocity(velocity.add(change));
  }

  // Called for every touch. Returns true when a power shot was fired.
  touch(player) {
    if (!this.active[player].shot) return false;
    this.stop(player, "shot");
    const ball = this.ball.ballObj.ballMesh, car = this.robots[player].robotObj.body;
    // Mostly the direction of the hit, helped a little towards the goal
    const hit = ball.position.clone().sub(car.position).setY(0).normalize();
    const goal = new THREE.Vector3(0, 0, player === 0 ? -ARENA.halfZ : ARENA.halfZ).sub(ball.position).setY(0).normalize();
    const helps = hit.dot(goal) > 0;
    const direction = hit.multiplyScalar(helps ? 0.55 : 1).addScaledVector(goal, helps ? 0.45 : 0).normalize();
    this.ball.launch(direction.multiplyScalar(BALL_LIMIT.speed * 0.98).setY(12));
    Sound.powerShot();
    return true;
  }
}

// A wall in front of the goal of a player, which the ball and the cars bounce off
function createGoalShield(player) {
  const side = player === 0 ? 1 : -1;
  const shield = new Physijs.BoxMesh(
    new THREE.BoxGeometry(ARENA.goalHalf * 2 - 5, 36, 2),
    Physijs.createMaterial(new THREE.MeshBasicMaterial(), 0.5, 0),
    0
  );
  shield.position.set(0, 18.5, side * (ARENA.halfZ - 1));
  shield.bounce = BOUNCE.wall;
  scene.add(shield);
  Graphics.dressShield(player, shield);
  return shield;
}
