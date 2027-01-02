/*
 * The flow of the game: menu, kickoff, play, goal, full time, result.
 * tick() runs once per frame, physicsStep() once per physics step.
 *
 * In an online match the host runs all of this and tells the guest what happens. The
 * guest's match is "mirrored": without physics or rules, it shows what it is told.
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
    this.mirrored = false;
    this.overturned = [0, 0]; // mirrored only: seconds until a car resets
    this.powers = new PowerUps(robots, ball);
    this.reset();

    this.watch(ball);
    this.powers.onNewBall = (extraBall) => this.watch(extraBall);

    UI.connect({
      start: () => this.start(),
      rematch: () => (Online.role ? this.again(Online.me) : this.start()),
      lobby: () => this.toLobby(),
      leave: () => {
        Online.leave();
        this.toMenu();
      },
      resume: () => this.resume(),
      pause: () => this.pause(),
      menu: () => {
        if (Online.role) Online.leave();
        this.toMenu();
      },
      kickoff: () => {
        this.leavePause();
        this.kickoff();
      },
      restart: () =>
        UI.confirm("Restart the match?", "The score goes back to 0 – 0.", "Restart", () => this.start()),
      quit: () =>
        UI.confirm("Quit the match?", Online.role ? "It ends for both of you." : "The current score will be lost.", "Quit", () => {
          if (Online.role) Online.leave();
          this.toMenu();
        }),
      looks: () => this.applyLooks(),
      party: (player) => Graphics.celebrate(player, -1),
      view: (number) => this.inMatch() && this.director.setView(number),
      inMatch: () => this.inMatch(),
    });

    Online.connect({
      // The room changed: names, cars, colours or rules
      room: () => {
        this.applyLooks();
        UI.fillLobby();
      },
      joined: () => {
        Sound.credits(false);
        UI.toast(`${Online.room.names[1]} joined`);
      },
      ping: () => UI.setPing(Online.ping),
      snapshot: (buffer) => this.mirrored && Mirror.receive(buffer, this),
      message: (type, message) => this.follow(type, message),
      lost: (text) => {
        if (Online.role) this.toLobby();
        else this.toMenu();
        UI.message("The other player is gone", text);
      },
    });

    document.addEventListener("keydown", (event) => {
      const number = "1234".indexOf(event.key) + 1;
      if (!number || event.repeat || UI.isOpen() || !this.inMatch()) return;
      this.changeView(number);
    });
    // Online the match goes on behind another window, as long as the page is visible
    window.addEventListener("blur", () => !Online.role && this.pause());
    window.addEventListener("gamepadconnected", () => UI.gamepadsChanged("Gamepad connected"));
    window.addEventListener("gamepaddisconnected", () => {
      const missing = [0, 1].some((i) => Settings.get("controls")[i] === "gamepad" && !Gamepads.isConnected(i));
      if (missing && !Online.role) this.pause();
      UI.gamepadsChanged("Gamepad disconnected");
    });
    document.addEventListener("visibilitychange", () => document.hidden && this.pause());
  }

  // Counts the touches of a ball and makes its sounds
  watch(ball) {
    ball.onTouch = (robot, speed) => {
      Sound.hit(speed / 90);
      Mirror.hit(speed / 90);
      if (this.state !== "playing") return;
      const player = this.robots.indexOf(robot);
      // A push is one touch, not one per physics step
      if (this.lastTouch !== player || this.clock - this.touchTime > 0.4) this.stats[player].touches++;
      this.lastTouch = player;
      this.touchTime = this.clock;
      this.touchedBall = ball;
      this.powers.touch(player, ball);
    };
    ball.onBounce = (speed) => {
      Sound.hit(speed / 130);
      Mirror.hit(speed / 130);
    };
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
    if (this.mirrored) paused = true;
    const wasPaused = this.physicsPaused;
    this.physicsPaused = paused;
    if (wasPaused && !paused) scene.simulate(undefined, 2);
  }

  // ------------------------------------------------------------ transitions

  // Gives both players the car and colours they chose
  applyLooks() {
    const looks = [0, 1].map(playerLook);
    const names = Online.room ? Online.room.names : Settings.get("names");
    this.names = looks.map(({ paint }, i) => names[i] || (isBot(i) ? "Bot" : paint.name));
    this.robots.forEach((robot, i) => robot.changeCar(looks[i].carId));
    Graphics.setLooks(looks);
    Graphics.setBall(Online.room ? Online.room.ball : Shop.chosen("ball", 0));
    Graphics.setBoards(this.names, this.rules().goals);
    UI.applyLooks();
  }

  rules() {
    const saved = { goals: Settings.get("goals"), minutes: Settings.get("minutes"), powers: Settings.get("powers") };
    return Online.room ? Online.room.rules : saved;
  }

  toMenu() {
    this.mirrored = false;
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
    UI.fillLobby();
  }

  start() {
    if (Online.role === "host" && !Online.isConnected) return;
    const rules = this.rules();
    this.mirrored = Online.role === "guest";
    this.wantsAgain = [false, false];
    Mirror.forget();
    Online.report("start", Online.room);
    this.applyLooks();
    this.goalsToWin = rules.goals;
    this.timeLimit = rules.minutes * 60;
    this.usePowers = rules.powers;
    this.bot = isBot(1) ? new Bot(1, this.robots, this.powers, Settings.get("botLevel")) : null;
    this.robots.forEach((robot, i) => {
      robot.isBot = isBot(i);
      robot.held.clear();
      robot.setStick({ drive: 0, steer: 0 });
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
    if (!this.mirrored) this.kickoff(); // the host's kickoff comes next
  }

  kickoff() {
    Online.report("kickoff", { time: performance.now() });
    this.resetPositions();
    if (this.bot) this.bot.reset();
    this.lastTouch = null;
    UI.banner(null);
    this.setState("kickoff");
    this.updateClock();
  }

  // by: who wants it. The guest has to ask the host.
  pause(by = Online.me) {
    if (!this.inMatch() || this.state === "paused") return;
    if (this.mirrored && by === Online.me) return Online.tell("pause");
    this.showPause(by);
  }
  showPause(by) {
    Online.report("pause", { by });
    this.pausedState = this.state === "resuming" ? "playing" : this.state;
    this.pausedTime = this.stateTime;
    this.setPhysicsPaused(true);
    this.setState("paused");
    UI.countdown(null);
    UI.pauseScore(
      `${this.names[0]} ${this.score.join(" – ")} ${this.names[1]}` +
      (Online.role && by !== Online.me ? `. ${this.names[by]} paused the match.` : "")
    );
    UI.show("pause");
    Sound.crowd(0.2);
  }
  leavePause() {
    this.setPhysicsPaused(false);
    UI.show(null);
    Sound.crowd(0.6);
  }
  resume(by = Online.me) {
    if (this.state !== "paused") return;
    if (this.mirrored && by === Online.me) return Online.tell("resume");
    // Nothing moves on a page that nobody can see
    if (document.hidden && Online.role === "host") return Online.report("away");
    Online.report("resume");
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
    const own = this.lastTouch === 1 - team, double = Boolean(this.powers.active[team].double);
    Online.report("goal", { team, own, double, clock: this.clock });
    this.showGoal(team, own, double);
  }
  showGoal(team, own, double) {
    const conceded = 1 - team;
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
    Online.report("finish", { reason });
    this.setState("fulltime");
    this.reason = reason;
    UI.banner("Full time", `${this.names[0]} ${this.score.join(" – ")} ${this.names[1]}`, null);
    Sound.whistle(3);
  }

  showResult() {
    const winner = this.score[0] > this.score[1] ? 0 : 1;
    Online.report("result", { score: this.score, goals: this.goals, stats: this.stats, collected: this.powers.collected });
    this.mirrored = false;
    this.setPhysicsPaused(false);
    this.setState("result");
    UI.showHud(false);
    UI.banner(null);
    const reward = Shop.reward({ goals: this.goals, winner, botLevel: this.bot ? Settings.get("botLevel") : null, me: Online.me });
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

  // ----------------------------------------------------------------- online

  // Back to the room, to change something before the next match
  toLobby() {
    if (this.state === "result") Online.tell("lobby");
    else Online.report("lobby");
    this.toMenu();
    UI.fillLobby();
    UI.show("lobby");
  }
  // A rematch starts once both want it
  again(player) {
    if (this.state !== "result") return;
    this.wantsAgain[player] = true;
    if (player === Online.me) Online.tell("again");
    if (this.wantsAgain[0] && this.wantsAgain[1]) {
      if (Online.role === "host") this.start();
    } else UI.setAgain(player === Online.me ? null : this.names[player]);
  }

  // The guest went back to the room without waiting for the host, who decides there
  guestInRoom() {
    if (this.state !== "result") return;
    if (this.wantsAgain[0]) return this.toLobby();
    this.wantsAgain[1] = true;
    UI.setAgain(this.names[1], true);
  }

  // What the other side says, see ACCEPTS in online.js
  follow(type, message) {
    if (type === "again") return this.again(1 - Online.me);
    if (Online.role === "host") {
      if (type === "pause") this.pause(1);
      else if (type === "resume") this.resume(1);
      else if (type === "lobby") this.guestInRoom();
      return;
    }
    if (type === "start") return this.start();
    if (type === "lobby") return this.toLobby();
    // All others belong to a running match
    if (!this.mirrored) return;
    if (type === "kickoff") {
      if (this.state === "paused") this.leavePause();
      Mirror.clear(message.time);
      this.kickoff();
    } else if (type === "play") this.play();
    else if (type === "goal") {
      this.clock = Number(message.clock) || 0;
      this.lastTouch = null;
      this.showGoal(message.team === 1 ? 1 : 0, Boolean(message.own), Boolean(message.double));
    } else if (type === "golden") this.goldenGoal();
    else if (type === "finish") this.finish(String(message.reason).slice(0, 40));
    else if (type === "result") this.followResult(message);
    else if (type === "pause") this.showPause(message.by === 0 ? 0 : 1);
    else if (type === "resume") this.resume(0);
    else if (type === "away") UI.toast(`${this.names[0]} has the game in the background`);
    else if (type === "out") UI.toast("Out of play. New ball.");
    else this.powers.follow(type, message);
  }
  followResult({ score, goals, stats, collected }) {
    const pair = (list) => [0, 1].map((i) => Math.max(0, Number(list && list[i]) || 0));
    this.score = pair(score);
    this.powers.collected = pair(collected);
    this.goals = (Array.isArray(goals) ? goals : []).slice(0, 50).map((goal) => ({
      team: goal.team === 1 ? 1 : 0, own: Boolean(goal.own), time: Number(goal.time) || 0, score: pair(goal.score),
    }));
    this.stats = [0, 1].map((i) => {
      const { touches, topSpeed, hardestShot } = (stats && stats[i]) || {};
      return { touches: Number(touches) || 0, topSpeed: Number(topSpeed) || 0, hardestShot: Number(hardestShot) || 0 };
    });
    this.showResult();
  }

  // Instead of tick() and physicsStep()
  tickMirrored(dt) {
    if (this.state === "kickoff") {
      const first = this.goals.length === 0 && this.clock === 0;
      this.count(first ? 3.6 : 2.4, first ? 1 : 0.7, first);
    } else if (this.state === "resuming") this.count(1.8, 0.6, false);
    else if (this.state === "playing") {
      this.clock += dt;
      this.showPlay();
      this.overturned.forEach((left, i) => this.noticeOverturned(i, left || null));
      if (this.usePowers) this.powers.tickMirrored(dt);
      if (this.usePowers) [0, 1].forEach((i) => UI.setEffects(i, this.powers.active[i]));
    }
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
    if (UI.isOpen()) {
      if (this.mirrored) Online.sendInput({ drive: 0, steer: 0 });
      return;
    }
    this.robots.forEach((robot, i) => {
      if (Online.role === "host" && i === 1) robot.setStick(Online.input);
      else if (!robot.isBot) robot.setStick(Gamepads.read(i));
      else robot.setStick(this.state === "playing" ? this.bot.tick(dt) : { drive: 0, steer: 0 });
    });
    if (this.mirrored) Online.sendInput(this.robots[1].controls());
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
    if (this.mirrored) Mirror.show(this, dt);
    this.director.tick(dt);
    this.stateTime += dt;
    if (this.mirrored) return this.tickMirrored(dt);

    if (this.state === "kickoff") {
      // The first kickoff leaves a little more time to find the keys
      const first = this.goals.length === 0 && this.clock === 0;
      if (this.count(first ? 3.6 : 2.4, first ? 1 : 0.7, first)) this.play();
    } else if (this.state === "resuming") {
      if (this.count(1.8, 0.6, false)) this.play();
    } else if (this.state === "playing") {
      this.clock += dt;
      this.showPlay();
      this.robots.forEach((robot, i) => this.noticeOverturned(i, robot.overturnedTimeLeft()));
      if (this.usePowers) {
        this.powers.tick(dt);
        [0, 1].forEach((i) => UI.setEffects(i, this.powers.active[i]));
      }
      if (this.timeLimit && !this.golden && this.clock >= this.timeLimit) this.timeUp();
    } else if (this.state === "goal" && this.stateTime > 2.8) {
      if (this.golden) this.finish("Golden goal");
      else if (Math.max(...this.score) >= this.goalsToWin) this.finish("First to " + this.goalsToWin);
      else this.kickoff();
    } else if (this.state === "fulltime" && this.stateTime > 2.2) this.showResult();
  }

  // The countdown is over, after a kickoff or a pause
  play() {
    Online.report("play");
    const kickoff = this.state === "kickoff";
    this.setPhysicsPaused(false);
    this.setState("playing");
    UI.countdown(kickoff ? "Go" : null, false);
    if (kickoff) Sound.go();
  }
  // The display during play
  showPlay() {
    if (this.stateTime > 0.7) UI.countdown(null);
    if (this.clock > 8) UI.fadeHint();
    this.updateClock();
    if (this.golden && this.goldenShown && this.clock - this.goldenShown > 2.2) {
      this.goldenShown = 0;
      UI.banner(null);
    }
  }

  timeUp() {
    if (this.score[0] !== this.score[1]) return this.finish("Time is up");
    this.goldenGoal();
  }
  goldenGoal() {
    Online.report("golden");
    this.golden = true;
    this.goldenShown = this.clock;
    UI.setTarget("Golden goal");
    UI.banner("Golden goal", "Time is up and it's a draw. The next goal wins.", null);
    Sound.whistle(1);
  }

  noticeOverturned(player, left) {
    UI.setNotice(player, left === null ? null : `${this.names[player]}'s car resets in ${Math.max(1, Math.ceil(left))}`);
  }

  physicsStep() {
    if (this.mirrored) return;
    if (Online.isConnected && this.inMatch()) Mirror.send(this);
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
      if (this.state === "playing") {
        UI.toast("Out of play. New ball.");
        Online.report("out");
      }
    });
  }
}
