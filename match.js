/*
 * The flow of the game: menu, kickoff, play, goal, full time, result.
 * tick() runs once per frame, physicsStep() once per physics step.
 */

// Camera positions on a circle around the pitch
class CameraDirector {
  // getPlay: returns the positions that should stay in view during a match
  constructor(camera, getPlay) {
    this.camera = camera;
    this.getPlay = getPlay;
    this.angle = this.targetAngle = 0;
    this.height = 205;
    this.radius = 480;
    this.offset = 0;
    this.target = new THREE.Vector3(); // the point in the middle of the picture
    this.orbiting = true;
    this.orbitTime = 0;
  }
  // number: 1 - 4, the views at x+, z-, x- and z+
  setView(number) {
    this.orbiting = false;
    this.view = number;
    const angle = -(number - 1) * (Math.PI / 2);
    const turn = Math.PI * 2;
    // Take the short way round
    this.targetAngle = angle + Math.round((this.angle - angle) / turn) * turn;
  }
  orbit() {
    this.orbiting = true;
  }
  // Aims at the middle of the play and moves back until the ball and both cars fit in
  follow(target) {
    const points = this.getPlay();
    const low = points[0].clone(), high = points[0].clone();
    points.forEach((p) => low.min(p) && high.max(p));
    target.copy(low).add(high).multiplyScalar(0.5);
    target.set(
      THREE.MathUtils.clamp(target.x * 0.7, -50, 50),
      0,
      THREE.MathUtils.clamp(target.z * 0.7, -80, 80)
    );
    // 30 degrees above the horizon
    const rise = 0.5, flat = 0.866;
    const forward = new THREE.Vector3(-Math.cos(this.targetAngle) * flat, -rise, -Math.sin(this.targetAngle) * flat);
    const right = new THREE.Vector3(-forward.z, 0, forward.x).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward);
    const tall = Math.tan((this.camera.fov * Math.PI) / 360), wide = tall * this.camera.aspect;
    let distance = 0;
    points.forEach((p) => {
      const offset = p.clone().sub(target);
      const depth = offset.dot(forward);
      distance = Math.max(
        distance,
        Math.abs(offset.dot(right)) / (wide * 0.78) - depth,
        Math.abs(offset.dot(up)) / (tall * 0.62) - depth
      );
    });
    distance = THREE.MathUtils.clamp(distance, 385, 640);
    return { height: distance * rise, radius: distance * flat };
  }
  tick(dt) {
    // Without animation the camera jumps to its new place
    const ease = REDUCED_MOTION.matches ? 1 : 1 - Math.exp(-dt * 5);
    const showcase = this.orbiting ? UI.showcase() : null;
    const target = new THREE.Vector3();
    let height, radius;
    if (this.orbiting) {
      // Swings slowly from side to side. A full circle would look straight into the sun.
      if (!REDUCED_MOTION.matches) this.orbitTime += dt;
      const turn = Math.PI * 2;
      let swing = 0.2 - 0.45 * Math.sin(this.orbitTime * 0.09);
      height = 205;
      radius = 480;
      if (showcase === "both") {
        swing = 0;
        height = 150;
        radius = 360;
      } else if (showcase === "ball") {
        swing = 0.35 * Math.sin(this.orbitTime * 0.4);
        height = 13;
        radius = 38;
        target.set(0, 5, 0);
      } else if (showcase === "party") {
        // From the pitch towards the goal at z-
        swing = Math.PI / 2;
        height = 46;
        radius = 200;
        target.set(0, 40, -ARENA.halfZ);
      } else if (typeof showcase === "string") {
        // The trail of one car, seen from behind
        const side = showcase === "trail-0" ? 1 : -1;
        swing = side * (0.55 + 0.2 * Math.sin(this.orbitTime * 0.35));
        height = 30;
        radius = 78;
        target.set(0, 2, side * (ARENA.spawnZ + 16));
      } else if (showcase !== null) {
        // Close to one car, seen from its front corner
        const side = showcase === 0 ? 1 : -1;
        swing = -side * (0.75 + 0.3 * Math.sin(this.orbitTime * 0.35));
        height = 17;
        radius = 52;
        target.set(0, 4, side * ARENA.spawnZ);
      }
      this.targetAngle = swing + Math.round((this.angle - swing) / turn) * turn;
    } else ({ height, radius } = this.follow(target));
    const slow = this.orbiting && showcase === null && !REDUCED_MOTION.matches;
    this.angle += (this.targetAngle - this.angle) * (slow ? 1 - Math.exp(-dt * 1.5) : ease);
    // Gentle while following the play, or the picture would jerk with every hit
    const glide = this.orbiting || REDUCED_MOTION.matches ? ease : 1 - Math.exp(-dt * 2.2);
    this.height += (height - this.height) * glide;
    this.radius += (radius - this.radius) * glide;
    this.target.lerp(target, glide);
    // Menus cover the left side, so move the stadium to the right
    const wanted = !UI.isOpen() || innerWidth <= 900 ? 0 : showcase === null ? 0.17 : 0.25;
    this.offset += (wanted - this.offset) * ease;

    const { camera } = this;
    camera.position.set(
      this.target.x + Math.cos(this.angle) * this.radius,
      this.height,
      this.target.z + Math.sin(this.angle) * this.radius
    );
    camera.lookAt(this.target);
    if (this.offset > 0.001) {
      camera.setViewOffset(innerWidth, innerHeight, -this.offset * innerWidth, 0, innerWidth, innerHeight);
    } else if (camera.view && camera.view.enabled) camera.clearViewOffset();
  }
}

class Match {
  constructor(robots, ball, camera) {
    this.robots = robots; // player 1 and player 2
    this.ball = ball;
    this.director = new CameraDirector(camera, () =>
      [ball.ballObj.ballMesh, ...robots.map((robot) => robot.robotObj.body)].map((mesh) => mesh.position)
    );
    this.state = "loading";
    this.stateTime = 0;
    this.physicsPaused = false;
    this.powers = new PowerUps(robots, ball);
    this.reset();

    this.watch(ball);
    this.powers.onNewBall = (extraBall) => this.watch(extraBall);

    UI.connect({
      start: () => this.start(),
      rematch: () => this.start(),
      resume: () => this.resume(),
      pause: () => this.pause(),
      menu: () => this.toMenu(),
      kickoff: () => {
        this.leavePause();
        this.kickoff();
      },
      restart: () =>
        UI.confirm("Restart the match?", "The score goes back to 0 – 0.", "Restart", () => this.start()),
      quit: () =>
        UI.confirm("Quit the match?", "The current score will be lost.", "Quit", () => this.toMenu()),
      looks: () => this.applyLooks(),
      party: (player) => Graphics.celebrate(player, -1),
      view: (number) => this.inMatch() && this.director.setView(number),
      inMatch: () => this.inMatch(),
    });

    document.addEventListener("keydown", (event) => {
      const number = "1234".indexOf(event.key) + 1;
      if (!number || event.repeat || UI.isOpen() || !this.inMatch()) return;
      this.changeView(number);
    });
    window.addEventListener("blur", () => this.pause());
    window.addEventListener("gamepadconnected", () => UI.gamepadsChanged("Gamepad connected"));
    window.addEventListener("gamepaddisconnected", () => {
      const missing = [0, 1].some((i) => Settings.get("controls")[i] === "gamepad" && !Gamepads.isConnected(i));
      if (missing) this.pause();
      UI.gamepadsChanged("Gamepad disconnected");
    });
    document.addEventListener("visibilitychange", () => document.hidden && this.pause());
  }

  // Counts the touches of a ball and makes its sounds
  watch(ball) {
    ball.onTouch = (robot, speed) => {
      Sound.hit(speed / 90);
      if (this.state !== "playing") return;
      const player = this.robots.indexOf(robot);
      // A push is one touch, not one per physics step
      if (this.lastTouch !== player || this.clock - this.touchTime > 0.4) this.stats[player].touches++;
      this.lastTouch = player;
      this.touchTime = this.clock;
      this.touchedBall = ball;
      this.powers.touch(player, ball);
    };
    ball.onBounce = (speed) => Sound.hit(speed / 130);
  }

  reset() {
    this.score = [0, 0];
    this.clock = 0;
    this.goals = [];
    this.golden = false;
    this.powers.collected = [0, 0];
    this.lastTouch = null;
    this.touchTime = 0;
    this.stats = [0, 1].map(() => ({ touches: 0, topSpeed: 0, hardestShot: 0 }));
  }
  setState(state) {
    this.state = state;
    this.stateTime = 0;
    this.lastCount = null;
    const canDrive = state === "playing" || state === "goal";
    this.robots.forEach((robot) => robot.setInputEnabled(canDrive));
  }
  inMatch() {
    return !["loading", "menu", "result"].includes(this.state);
  }
  resetPositions() {
    this.powers.clear();
    [0, 1].forEach((i) => UI.setEffects(i, {}));
    this.robots.forEach((robot) => robot.respawn());
    this.ball.createBall();
    [0, 1].forEach((i) => UI.setNotice(i, null));
  }
  setPhysicsPaused(paused) {
    const wasPaused = this.physicsPaused;
    this.physicsPaused = paused;
    if (wasPaused && !paused) scene.simulate(undefined, 2);
  }

  // ------------------------------------------------------------ transitions

  // Gives both players the car and colours they chose
  applyLooks() {
    const looks = [0, 1].map(playerLook);
    this.names = looks.map(({ paint }, i) => Settings.get("names")[i] || (isBot(i) ? "Bot" : paint.name));
    this.robots.forEach((robot, i) => robot.changeCar(looks[i].carId));
    Graphics.setLooks(looks);
    Graphics.setBall(Shop.chosen("ball", 0));
    Graphics.setBoards(this.names, Settings.get("goals"));
    UI.applyLooks();
  }

  toMenu() {
    this.setPhysicsPaused(false);
    this.setState("menu");
    this.resetPositions();
    this.director.orbit();
    UI.showHud(false);
    UI.countdown(null);
    UI.banner(null);
    UI.stopConfetti();
    UI.show("menu");
    Sound.crowd(0.25);
    this.applyLooks();
  }

  start() {
    this.applyLooks();
    this.goalsToWin = Settings.get("goals");
    this.timeLimit = Settings.get("minutes") * 60;
    this.usePowers = Settings.get("powers");
    this.bot = isBot(1) ? new Bot(1, this.robots, this.powers, Settings.get("botLevel")) : null;
    this.robots.forEach((robot, i) => {
      robot.isBot = isBot(i);
      robot.held.clear();
    });
    this.reset();
    this.setPhysicsPaused(false);
    this.director.setView(Settings.get("view"));
    UI.stopConfetti();
    UI.setupHud(this.names, "First to " + this.goalsToWin);
    UI.setScore(this.score);
    UI.showHud(true);
    UI.show(null);
    Sound.crowd(0.6);
    Music.newMatch();
    this.kickoff();
  }

  kickoff() {
    this.resetPositions();
    if (this.bot) this.bot.reset();
    this.lastTouch = null;
    UI.banner(null);
    this.setState("kickoff");
    this.updateClock();
  }

  pause() {
    if (!this.inMatch() || this.state === "paused") return;
    this.pausedState = this.state === "resuming" ? "playing" : this.state;
    this.pausedTime = this.stateTime;
    this.setPhysicsPaused(true);
    this.setState("paused");
    UI.countdown(null);
    UI.pauseScore(`${this.names[0]} ${this.score.join(" – ")} ${this.names[1]}`);
    UI.show("pause");
    Sound.crowd(0.2);
  }
  leavePause() {
    this.setPhysicsPaused(false);
    UI.show(null);
    Sound.crowd(0.6);
  }
  resume() {
    if (this.pausedState === "playing") {
      // Physics stays frozen during a short countdown
      UI.show(null);
      Sound.crowd(0.6);
      this.setState("resuming");
    } else {
      this.leavePause();
      this.setState(this.pausedState);
      this.stateTime = this.pausedTime;
    }
  }

  goal(team) {
    const conceded = 1 - team;
    const own = this.lastTouch === conceded, double = Boolean(this.powers.active[team].double);
    this.score[team] += double ? 2 : 1;
    this.goals.push({ team, own, time: this.clock, score: this.score.slice() });
    this.setState("goal");
    UI.setScore(this.score, team);
    UI.banner(
      double ? "Double goal" : own ? "Own goal" : "Goal",
      own
        ? `${this.names[conceded]} put it in their own net`
        : `${this.names[team]} scores after ${UI.formatTime(this.clock)}`,
      team
    );
    Graphics.celebrate(team, this.powers.goalSide(conceded));
    Sound.goal();
    Music.duck(2.2);
  }

  finish(reason) {
    this.setState("fulltime");
    this.reason = reason;
    UI.banner("Full time", `${this.names[0]} ${this.score.join(" – ")} ${this.names[1]}`, null);
    Sound.whistle(3);
  }

  showResult() {
    const winner = this.score[0] > this.score[1] ? 0 : 1;
    this.setState("result");
    UI.showHud(false);
    UI.banner(null);
    const reward = Shop.reward({ goals: this.goals, winner, botLevel: this.bot ? Settings.get("botLevel") : null });
    Sound.credits(false);
    const [first, second] = this.stats;
    // One unit in the scene is about 25 cm
    const kmh = (speed) => Math.round(speed * 0.25 * 3.6);
    UI.showResult({
      winner,
      reason: this.reason,
      names: this.names,
      score: this.score,
      goals: this.goals,
      reward,
      stats: [
        ["Ball touches", first.touches, second.touches, ""],
        ["Hardest shot", kmh(first.hardestShot), kmh(second.hardestShot), " km/h"],
        ["Top speed", kmh(first.topSpeed), kmh(second.topSpeed), " km/h"],
        ...(this.usePowers ? [["Power-ups", ...this.powers.collected, ""]] : []),
      ],
    });
    this.resetPositions();
    this.director.orbit();
    Graphics.celebrate(winner);
    Sound.crowd(0.4);
  }

  // ----------------------------------------------------------------- frames

  updateClock() {
    if (!this.timeLimit || this.golden) return UI.setClock(this.clock, false);
    const left = this.timeLimit - this.clock;
    UI.setClock(Math.ceil(left), left <= 10);
  }

  // Shows 3, 2, 1 with a beep each. Returns true when it is over.
  count(length, step, showKeys) {
    const left = Math.ceil((length - this.stateTime) / step);
    if (left <= 0) return true;
    const text = String(Math.min(3, left));
    if (left <= 3 && text !== this.lastCount) {
      this.lastCount = text;
      Sound.count();
    }
    if (left <= 3) UI.countdown(text, showKeys);
    return false;
  }

  // Gamepads and the bot; the keyboard goes straight to the cars
  readControls(dt) {
    Gamepads.actions(performance.now()).forEach((action) => {
      if (UI.isOpen() || this.state === "loading") UI.gamepad(action);
      else if (action === "pause") this.pause();
      else if (action === "camera" && this.inMatch()) this.changeView((this.director.view % 4) + 1);
    });
    if (UI.isOpen()) return;
    this.robots.forEach((robot, i) => {
      if (!robot.isBot) robot.setStick(Gamepads.read(i));
      else robot.setStick(this.state === "playing" ? this.bot.tick(dt) : { drive: 0, steer: 0 });
    });
  }
  changeView(number) {
    this.director.setView(number);
    UI.toast("Camera " + number);
  }

  // Calm in the menus, and more excited when the next goal can decide the match
  // or the time is nearly up
  musicMood() {
    if (["loading", "menu", "result", "fulltime"].includes(this.state)) return "menu";
    if (this.state === "paused" || this.state === "resuming") return "pause";
    const matchPoint = this.goalsToWin > 1 && Math.max(...this.score) >= this.goalsToWin - 1;
    return matchPoint || this.golden || (this.timeLimit && this.timeLimit - this.clock <= 30) ? "final" : "match";
  }

  tick(dt) {
    this.readControls(dt);
    Music.setMood(this.musicMood());
    this.director.tick(dt);
    this.stateTime += dt;

    if (this.state === "kickoff") {
      // The first kickoff leaves a little more time to find the keys
      const first = this.goals.length === 0 && this.clock === 0;
      if (this.count(first ? 3.6 : 2.4, first ? 1 : 0.7, first)) {
        this.setState("playing");
        UI.countdown("Go", false);
        Sound.go();
      }
    } else if (this.state === "resuming") {
      if (this.count(1.8, 0.6, false)) {
        this.setPhysicsPaused(false);
        this.setState("playing");
        UI.countdown(null);
      }
    } else if (this.state === "playing") {
      this.clock += dt;
      if (this.stateTime > 0.7) UI.countdown(null);
      if (this.clock > 8) UI.fadeHint();
      this.updateClock();
      this.showOverturned();
      if (this.usePowers) {
        this.powers.tick(dt);
        [0, 1].forEach((i) => UI.setEffects(i, this.powers.active[i]));
      }
      if (this.timeLimit && !this.golden && this.clock >= this.timeLimit) this.timeUp();
      else if (this.golden && this.goldenShown && this.clock - this.goldenShown > 2.2) {
        this.goldenShown = 0;
        UI.banner(null);
      }
    } else if (this.state === "goal" && this.stateTime > 2.8) {
      if (this.golden) this.finish("Golden goal");
      else if (Math.max(...this.score) >= this.goalsToWin) this.finish("First to " + this.goalsToWin);
      else this.kickoff();
    } else if (this.state === "fulltime" && this.stateTime > 2.2) this.showResult();
  }

  timeUp() {
    if (this.score[0] !== this.score[1]) return this.finish("Time is up");
    this.golden = true;
    this.goldenShown = this.clock;
    UI.setTarget("Golden goal");
    UI.banner("Golden goal", "Time is up and it's a draw. The next goal wins.", null);
    Sound.whistle(1);
  }

  showOverturned() {
    this.robots.forEach((robot, i) => {
      const left = robot.overturnedTimeLeft();
      UI.setNotice(i, left === null ? null : `${this.names[i]}'s car resets in ${Math.max(1, Math.ceil(left))}`);
    });
  }

  physicsStep() {
    const { balls } = this.powers;
    balls.forEach((ball) => ball.rememberVelocity());
    this.robots.forEach((robot) => gameController.checkRobotPosition(robot, this.ball));

    if (this.state === "playing") {
      this.powers.physicsStep();
      this.robots.forEach((robot, i) => {
        const { x, z } = robot.robotObj.body._physijs.linearVelocity;
        this.stats[i].topSpeed = Math.max(this.stats[i].topSpeed, Math.hypot(x, z));
      });
      if (this.lastTouch !== null && this.clock - this.touchTime < 0.5) {
        const shot = Math.min(BALL_LIMIT.speed, this.touchedBall.ballObj.ballMesh._physijs.linearVelocity.length());
        const stats = this.stats[this.lastTouch];
        stats.hardestShot = Math.max(stats.hardestShot, shot);
      }
    }
    balls.forEach((ball) => {
      const { x, y, z } = ball.ballObj.ballMesh.position;
      if (y > 0 || this.state === "goal") return;
      // The ball drops below the pitch only behind a goal line
      if (this.state === "playing" && Math.abs(x) < ARENA.goalHalf + 4) {
        this.goal(this.powers.goalSide(0) === Math.sign(z) ? 1 : 0);
        return;
      }
      ball.createBall();
      if (this.state === "playing") UI.toast("Out of play. New ball.");
    });
  }
}
