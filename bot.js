/*
 * The computer opponent. It uses the same controls as a player: it only decides how
 * far to push the stick, and power-ups work on it like on anybody else.
 *
 * Cars need a lot of room to turn, so it plans ahead: it tries out many short drives
 * in a simple model of the car and the ball, and picks the one with the best shot.
 *
 * throttle: how hard it drives. reaction: seconds between two decisions. error: how far
 * it misjudges the ball. choices: how many turns it considers in each direction.
 * aims: how far beside the middle of the ball it may aim, to give a shot direction.
 * bubbles: how far it goes for a power-up.
 */
const BOT_LEVELS = {
  easy: { name: "Easy", throttle: 0.55, reaction: 0.7, error: 9, choices: 2, aims: [0], bubbles: 0 },
  normal: { name: "Normal", throttle: 0.78, reaction: 0.3, error: 4, choices: 4, aims: [-3, 0, 3], bubbles: 60 },
  hard: { name: "Hard", throttle: 1, reaction: 0.07, error: 0, choices: 9, aims: [-5, -2.5, 0, 2.5, 5], bubbles: 90 },
};

const PLAN = { step: 0.08, steps: 48 }; // it looks almost 4 seconds ahead

class Bot {
  // player: 0 or 1, the car that it drives
  constructor(player, robots, powers, level) {
    this.player = player;
    this.robot = robots[player];
    this.other = robots[1 - player];
    this.powers = powers;
    this.level = BOT_LEVELS[level] || BOT_LEVELS.normal;
    this.reset();
  }
  reset() {
    this.wait = 0; // until the next decision
    this.plan = null; // see choose()
    this.stuck = 0; // seconds without getting anywhere
    this.escape = 0; // seconds left of driving out of a tight spot
    this.error = { x: 0, z: 0 };
  }

  // Runs once per frame during play. Returns the position of the stick, like Gamepads.read().
  tick(dt) {
    const { body } = this.robot.robotObj;
    const { x, z } = body._physijs.linearVelocity;

    if (this.escape > 0) {
      this.escape -= dt;
      return this.escapeStick;
    }
    this.wait -= dt;
    if (this.wait <= 0 || !this.plan) {
      this.wait = this.level.reaction * (0.7 + Math.random() * 0.6);
      const miss = () => (Math.random() * 2 - 1) * this.level.error;
      this.error = { x: this.error.x * 0.6 + miss() * 0.6, z: this.error.z * 0.6 + miss() * 0.6 };
      this.plan = this.choose();
    }

    const { plan } = this;
    plan.turnTime -= dt;
    const stick = plan.turnTime > 0
      ? { drive: plan.drive, steer: plan.steer }
      : { drive: 1, steer: this.steerTo(plan.target, body.position, this.robot.forward()) };
    stick.drive *= this.level.throttle;

    // Pushing against something that does not move: go the other way for a moment
    this.stuck = Math.hypot(x, z) < 10 && !this.robot.frozen ? this.stuck + dt : 0;
    if (this.stuck > 0.9) {
      this.stuck = 0;
      this.plan = null;
      this.escape = 0.8 + Math.random() * 0.6;
      // Forward or back, whichever leads away from the walls
      const { x: px, z: pz } = body.position, forward = this.robot.forward();
      const room = (way) => Math.min(ARENA.halfX - Math.abs(px + forward.x * way), ARENA.halfZ - Math.abs(pz + forward.z * way));
      const drive = Math.abs(room(25) - room(-25)) < 6 ? -Math.sign(stick.drive) : Math.sign(room(25) - room(-25));
      this.escapeStick = { drive: drive * this.level.throttle, steer: Math.random() * 1.6 - 0.8 };
    }
    return stick;
  }

  // Steering that points the car at a target; 1 = left. Left of forward is (z, -x).
  steerTo(target, position, forward) {
    const dx = target.x - position.x, dz = target.z - position.z;
    const angle = Math.atan2(dx * forward.z - dz * forward.x, dx * forward.x + dz * forward.z);
    return THREE.MathUtils.clamp(angle * 4, -1, 1);
  }

  // The path of a ball over the next seconds, with rebounds, as [x, z, speed x, speed z]
  predict(ball) {
    const { position, _physijs } = ball.ballObj.ballMesh, velocity = _physijs.linearVelocity;
    let x = position.x + this.error.x, z = position.z + this.error.z, vx = velocity.x, vz = velocity.z;
    const path = [], sideX = ARENA.halfX - 2 - ball.radius, sideZ = ARENA.halfZ - 2 - ball.radius;
    for (let i = 0; i < PLAN.steps; i++) {
      path.push([x, z, vx, vz]);
      const slower = 1 - BALL_DRAG * PLAN.step;
      vx *= slower;
      vz *= slower;
      x += vx * PLAN.step;
      z += vz * PLAN.step;
      if (Math.abs(x) > sideX) {
        x = Math.sign(x) * sideX;
        vx *= -BOUNCE.wall;
      }
      if (Math.abs(z) > sideZ) {
        if (Math.abs(x) < ARENA.goalHalf - ball.radius) break; // in a goal
        z = Math.sign(z) * sideZ;
        vz *= -BOUNCE.wall;
      }
    }
    return path;
  }

  // How good it is if the ball leaves (x, z) with this velocity
  rateShot(x, z, vx, vz, ownSide, radius, other) {
    const speed = Math.hypot(vx, vz);
    if (speed < 1) return 0;
    // Does the other car stand in the way?
    const along = ((other.x - x) * vx + (other.z - z) * vz) / speed;
    const beside = Math.abs((other.x - x) * vz - (other.z - z) * vx) / speed;
    const blocked = along > 0 && along < speed * 2 && beside < 8 * other.size + radius;
    const sideX = ARENA.halfX - 2 - radius, sideZ = ARENA.halfZ - 2 - radius;
    let left = speed * 3.2, dx = vx / speed, dz = vz / speed, gain = -z * ownSide;
    for (let bounces = 0; bounces < 3 && left > 0; bounces++) {
      const toSide = dx ? (Math.sign(dx) * sideX - x) / dx : Infinity, toEnd = dz ? (Math.sign(dz) * sideZ - z) / dz : Infinity;
      const way = Math.min(toSide, toEnd, left);
      x += dx * way;
      z += dz * way;
      left -= way;
      if (left <= 0) break;
      if (toEnd <= toSide) {
        // A direct shot is more certain than one off the wall. Near misses at the own
        // goal count as well: better safe than sorry.
        const sure = 1 - bounces * 0.25, own = Math.sign(z) === ownSide;
        if (own && Math.abs(x) < ARENA.goalHalf + 10) return -260 * sure;
        if (!own && Math.abs(x) < ARENA.goalHalf - radius - 4) return 100 * sure * (blocked ? 0.3 : 1);
        dz *= -1;
      } else dx *= -1;
      left *= 0.7;
    }
    // No goal: every bit further from the own one helps, and so does the middle, but
    // in front of the own goal the sides are safer
    const upfield = -z * ownSide;
    return (upfield - gain) * 0.14 + upfield * 0.05 + Math.abs(x) * (upfield < -60 ? 0.08 : -0.08);
  }

  // Drives the model: first a turn, then straight for the ball. Returns how good that is.
  tryOut(path, radius, drive, steer, turnTime, aside, start, ownSide) {
    let { x, z, fx, fz, speed } = start;
    const { top, back, circle, size, other } = start;
    const half = { length: 8.5 * size, width: 5.5 * size };
    const roomX = ARENA.halfX - 9 * size, roomZ = ARENA.halfZ - 9 * size;
    let cost = 0, target = null, nearest = Math.hypot(path[0][0] - x, path[0][1] - z);
    for (let i = 1; i < path.length; i++) {
      const [bx, bz, bvx, bvz] = path[i], turning = i * PLAN.step <= turnTime;
      // Aims beside the middle of the ball to push it to the other side
      const px = bx + fz * aside, pz = bz - fx * aside;
      const wheel = turning ? steer : this.steerTo({ x: px, z: pz }, { x, z }, { x: fx, z: fz });
      const wanted = turning && drive < 0 ? -back : top;
      speed += THREE.MathUtils.clamp(wanted - speed, -90 * PLAN.step, 75 * PLAN.step);
      const angle = ((wheel * speed) / circle) * PLAN.step;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      [fx, fz] = [fx * cos + fz * sin, fz * cos - fx * sin];
      x += fx * speed * PLAN.step;
      z += fz * speed * PLAN.step;
      if (Math.abs(x) > roomX || Math.abs(z) > roomZ) {
        x = THREE.MathUtils.clamp(x, -roomX, roomX);
        z = THREE.MathUtils.clamp(z, -roomZ, roomZ);
        speed *= 0.6;
        cost += 2.5;
      }
      // The other car keeps moving for a moment
      const moved = Math.min(0.6, i * PLAN.step);
      if (Math.hypot(other.x + other.vx * moved - x, other.z + other.vz * moved - z) < 9 * (size + other.size)) {
        speed *= 0.5;
        cost += 4;
      }

      // The ball as seen from the car: ahead of it, and to its left
      const dx = bx - x, dz = bz - z, ahead = dx * fx + dz * fz, left = dx * fz - dz * fx;
      nearest = Math.min(nearest, Math.hypot(dx, dz));
      // The nearest point of the car: it pushes the ball away from there
      const outAhead = ahead - THREE.MathUtils.clamp(ahead, -half.length, half.length);
      const outLeft = left - THREE.MathUtils.clamp(left, -half.width, half.width);
      const gap = Math.hypot(outAhead, outLeft);
      if (gap > radius) continue;
      target = { x: px, z: pz };
      const pushAhead = gap ? outAhead / gap : Math.sign(ahead), pushLeft = gap ? outLeft / gap : 0;
      const ux = pushAhead * fx + pushLeft * fz, uz = pushAhead * fz - pushLeft * fx;
      const push = Math.max(0, (fx * speed - bvx) * ux + (fz * speed - bvz) * uz) * 1.35;
      const value = this.rateShot(bx, bz, bvx + ux * push, bvz + uz * push, ownSide, radius, other);
      return { value: value - i * PLAN.step * 22 - cost, target };
    }
    // Never touched. That is worst if the ball is on its way into the own goal.
    const [, lastZ] = path[path.length - 1];
    const danger = path.length < PLAN.steps && Math.sign(lastZ) === ownSide ? 300 : 0;
    return { value: -130 - danger - nearest * 0.4 - cost, target: null };
  }

  // Decides on a manoeuvre: { turnTime, drive, steer } and then the target to head for
  choose() {
    const { body } = this.robot.robotObj, { size, grip, turbo } = this.robot;
    const { position } = body, velocity = body._physijs.linearVelocity, forward = this.robot.forward();
    const { drive } = CARS[this.robot.carId], { throttle } = this.level;
    const rival = this.other.robotObj.body;
    const start = {
      x: position.x, z: position.z, fx: forward.x, fz: forward.z, size,
      speed: velocity.x * forward.x + velocity.z * forward.z,
      top: drive.forwardSpeed * 2 * throttle * (turbo ? TURBO.speed : 1),
      back: drive.reverseSpeed * 2 * throttle,
      circle: (drive.turnCircle * size) / Math.max(0.3, grip),
      other: {
        x: rival.position.x, z: rival.position.z, size: this.other.size,
        vx: rival._physijs.linearVelocity.x, vz: rival._physijs.linearVelocity.z,
      },
    };
    const ownSide = this.powers.goalSide(this.player);

    const bubble = this.findBubble(position, forward);
    if (bubble) return { turnTime: 0, target: bubble };

    let best = null;
    this.powers.balls.forEach((ball) => {
      const path = this.predict(ball);
      const consider = (direction, steer, turnTime, aside) => {
        const result = this.tryOut(path, ball.radius, direction, steer, turnTime, aside, start, ownSide);
        if (best && result.value <= best.value) return;
        const [x, z] = path[Math.min(path.length - 1, 4)];
        best = { value: result.value, drive: direction, steer, turnTime, target: result.target || { x, z } };
      };
      this.level.aims.forEach((aside) => {
        consider(1, 0, 0, aside);
        for (let i = 1; i <= this.level.choices; i++) {
          const turnTime = (i / this.level.choices) * 2.6;
          [-1, 1].forEach((steer) => {
            consider(1, steer, turnTime, aside);
            consider(-1, steer, turnTime * 0.7, aside);
          });
          consider(1, 0, turnTime * 0.6, aside);
          consider(-1, 0, turnTime * 0.6, aside);
        }
      });
    });
    return best;
  }

  // A bubble worth the detour: nearer than the ball, and not behind the car
  findBubble({ x, z }, forward) {
    const distances = this.powers.balls.map(({ ballObj }) =>
      Math.hypot(ballObj.ballMesh.position.x - x, ballObj.ballMesh.position.z - z));
    let best = null, nearest = Math.min(this.level.bubbles, Math.min(...distances) * 0.8);
    this.powers.bubbles.forEach((bubble) => {
      const dx = bubble.x - x, dz = bubble.z - z, distance = Math.hypot(dx, dz);
      if (distance > nearest || dx * forward.x + dz * forward.z < distance * 0.8) return;
      nearest = distance;
      best = { x: bubble.x, z: bubble.z };
    });
    return best;
  }
}
