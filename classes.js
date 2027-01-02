// How much speed the ball keeps after hitting something (0 = none, 1 = all).
// Applied by ballWrapper.bounce(), because the physics engine's own restitution
// gives a different result on every hit.
const BOUNCE = { wall: 0.75, goal: 0.6, pole: 0.7 };

// speed: factor on the wheel speed. push: extra speed per physics step.
const TURBO = { speed: 1.55, push: 0.9 };

// Share of its speed the ball loses per second to the grass and the air
const BALL_DRAG = 0.2;

// Two cars that squeeze the ball could otherwise shoot it out of the arena
const BALL_LIMIT = { speed: 120, up: 45 };

class ballWrapper {
  // number: 0 for the match ball, 1 for the extra ball of a power-up
  constructor(number = 0) {
    this.number = number;
    this.radius = 5;
    this.ballObj = {};
    this.createBall();
  }
  remove() {
    scene.remove(this.ballObj.ballMesh);
    Graphics.removeBall(this.number);
  }
  // Another size, without interrupting its flight
  resize(radius) {
    const { position, _physijs } = this.ballObj.ballMesh, velocity = _physijs.linearVelocity.clone();
    const { halfX, halfZ } = ARENA, room = radius + 2.5;
    // Never bigger inside a wall or the ground
    const place = position.clone();
    if (Math.abs(place.z) < halfZ) {
      place.x = THREE.MathUtils.clamp(place.x, room - halfX, halfX - room);
      place.z = THREE.MathUtils.clamp(place.z, room - halfZ, halfZ - room);
      place.y = Math.max(place.y, radius + 0.6);
    }
    this.radius = radius;
    this.createBall(place);
    this.launch(velocity);
  }
  // Makes room for a car that just changed its size or place
  moveAwayFrom({ robotObj, size }) {
    const ball = this.ballObj.ballMesh, car = robotObj.body.position;
    const away = ball.position.clone().sub(car).setY(0), room = 11 * size + this.radius;
    if (away.length() > room || ball.position.y > 12 * size + this.radius) return;
    if (away.length() < 0.1) away.set(0, 0, 1);
    // Towards the middle if there is a wall in the way
    const place = car.clone().addScaledVector(away.normalize(), room);
    if (Math.abs(place.x) > ARENA.halfX - this.radius - 2) place.x = car.x - away.x * room;
    if (Math.abs(place.z) > ARENA.halfZ - this.radius - 2) place.z = car.z - away.z * room;
    ball.position.set(place.x, Math.max(ball.position.y, this.radius + 0.6), place.z);
    ball.__dirtyPosition = true;
  }
  createBall(position = { x: 0, y: 20 + this.radius, z: 0 }) {
    if (this.ballObj.ballMesh) scene.remove(this.ballObj.ballMesh);
    this.ballObj.ball_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      0.1,
      1
    );
    this.ballObj.ballMesh = new Physijs.SphereMesh(
      new THREE.SphereGeometry(this.radius, 18, 20),
      this.ballObj.ball_material,
      1 // mass
    );
    this.ballObj.ballMesh.position.set(position.x, position.y, position.z);
    scene.add(this.ballObj.ballMesh);
    this.ballObj.ballMesh.setDamping(BALL_DRAG, BALL_DRAG);
    Graphics.dressBall(this.ballObj.ballMesh, this.radius, this.number);

    this.recentVelocities = [];
    this.staleReports = 0;
    this.ballObj.ballMesh.addEventListener("collision", (other) => {
      if (other.bounce !== undefined) this.bounce(other);
      if (other.robot && this.onTouch) {
        this.onTouch(other.robot, other._physijs.linearVelocity.length());
      }
    });
  }
  // The engine slows the ball down just before it reports a hit, so the last few
  // velocities are kept to know how fast it really came in
  rememberVelocity() {
    // Reports sent before a bounce took effect still contain the old direction
    if (this.staleReports > 0) {
      this.staleReports--;
      return;
    }
    const velocity = this.ballObj.ballMesh._physijs.linearVelocity.clone();
    if (velocity.y > BALL_LIMIT.up || velocity.length() > BALL_LIMIT.speed) {
      velocity.y = Math.min(velocity.y, BALL_LIMIT.up);
      velocity.clampLength(0, BALL_LIMIT.speed);
      this.ballObj.ballMesh.setLinearVelocity(velocity);
    }
    this.recentVelocities.push(velocity);
    if (this.recentVelocities.length > 4) this.recentVelocities.shift();
  }
  // Sends the ball off with a new velocity, whatever it was doing
  launch(velocity) {
    this.ballObj.ballMesh.setLinearVelocity(velocity);
    this.recentVelocities = [velocity.clone()];
    this.staleReports = 2;
  }
  // Mirrors the ball's velocity on a wall, post or beam (all of them are upright boxes)
  bounce(box) {
    const ball = this.ballObj.ballMesh;
    const { width, height, depth } = box.geometry.parameters;
    const half = new THREE.Vector3(width, height, depth).multiplyScalar(0.5);
    const nearest = ball.position.clone().clamp(
      box.position.clone().sub(half),
      box.position.clone().add(half)
    );
    const normal = ball.position.clone().sub(nearest).normalize();

    let incoming = null, speed = 0;
    this.recentVelocities.forEach((velocity) => {
      const approach = -velocity.dot(normal);
      if (approach > speed) {
        speed = approach;
        incoming = velocity;
      }
    });
    if (speed < 3) return; // resting or rolling along the wall

    const outgoing = incoming.clone().addScaledVector(normal, (1 + box.bounce) * speed);
    ball.setLinearVelocity(outgoing);
    if (this.onBounce) this.onBounce(speed);
    // Match the spin to the new direction, or the old spin drags the ball back
    ball.setAngularVelocity(new THREE.Vector3(outgoing.z / this.radius, 0, -outgoing.x / this.radius));
    this.recentVelocities = [outgoing];
    this.staleReports = 4;
  }
}

class gameController {
  static checkRobotPosition(robot, ballWrapper) {
    if (robot.robotObj.body.position.y < 0 || robot.isStuckOverturned()) {
      robot.respawn(ballWrapper.ballObj.ballMesh.position);
    }
  }
  static robotControlsInit(robot) {
    // Yellow drives with WASD, red with IJKL. Online there is only one player at the
    // keyboard, who can use both or the arrow keys.
    const wasd = { KeyW: "up", KeyA: "left", KeyS: "down", KeyD: "right" };
    const ijkl = { KeyI: "up", KeyJ: "left", KeyK: "down", KeyL: "right" };
    const all = { ...wasd, ...ijkl, ArrowUp: "up", ArrowLeft: "left", ArrowDown: "down", ArrowRight: "right" };
    const local = robot.robotNumber == 1 ? wasd : ijkl;
    const keysNow = () => (!Online.role ? local : Online.me === robot.robotNumber - 1 ? all : {});
    const typing = (ev) => ev.target.type === "text";
    document.addEventListener("keydown", (ev) => {
      const keys = keysNow();
      if (!keys[ev.code] || ev.repeat || ev.metaKey || ev.ctrlKey || typing(ev) || robot.isBot) return;
      robot.held.add(keys[ev.code]);
      robot.applyInput();
    });
    document.addEventListener("keyup", (ev) => {
      const keys = keysNow();
      if (keys[ev.code] && robot.held.delete(keys[ev.code])) robot.applyInput();
    });
    // A key released in another window never sends its keyup
    window.addEventListener("blur", () => {
      robot.held.clear();
      robot.applyInput();
    });
  }
}

class robotWrapper {
  constructor(rbx, rby, rbz, carId, robotNumber) {
    this.robotNumber = robotNumber;
    this.carId = carId; // a key of CARS, see garage.js
    this.robotObj = {};
    this.held = new Set(); // directions whose key is down
    this.stick = { drive: 0, steer: 0 }; // of a gamepad or the bot, from -1 to 1
    this.throttle = 0; // what keys and stick add up to
    this.isBot = false; // the bot's car does not listen to the keyboard
    this.inputEnabled = false;
    this.frozen = false; // see powerups.js
    this.turbo = false;
    this.crossed = false; // left and right swapped
    this.size = 1;
    this.grip = 1; // factor on the grip of the tyres
    this.spawn = [rbx, rby, rbz];
    this.createRobot(rbx, rby, rbz);
  }
  // Height of the body above the ground plane while the car stands on its wheels
  get rideHeight() {
    return 0.5 + 4.5 * this.size;
  }
  // Mass and motor strength follow the size
  get massFactor() {
    return this.size * this.size;
  }
  // Puts the car back at its starting place, facing the target
  respawn(target) {
    this.createRobot(this.spawn[0], this.rideHeight, this.spawn[2], target);
  }
  // Changes the car during play. It keeps its direction, and its speed unless stop is set.
  rebuild({ size = this.size, grip = this.grip, position, stop }) {
    const { body } = this.robotObj, forward = this.forward();
    const velocity = body._physijs.linearVelocity.clone(), from = position || body.position;
    this.size = size;
    this.grip = grip;
    // From the middle of the car to its furthest corner
    const reach = (CARS[this.carId].towBar ? 14 : 11) * size + 3;
    const roomX = ARENA.halfX - reach, roomZ = ARENA.halfZ - reach;
    const x = THREE.MathUtils.clamp(from.x, -roomX, roomX), z = THREE.MathUtils.clamp(from.z, -roomZ, roomZ);
    this.createRobot(x, Math.max(this.rideHeight, from.y), z, { x: x + forward.x * 10, z: z + forward.z * 10 });
    if (!stop && !this.frozen) this.setVelocity(velocity);
  }
  setVelocity(velocity) {
    ["body", "wheel_fl", "wheel_fr", "wheel_bl", "wheel_br"].forEach((name) =>
      this.robotObj[name].setLinearVelocity(velocity)
    );
  }
  // A sudden push, the same for heavy and light cars
  knock(change) {
    if (this.frozen) return;
    this.setVelocity(this.robotObj.body._physijs.linearVelocity.clone().add(change));
  }
  changeCar(carId) {
    if (carId === this.carId) return;
    this.carId = carId;
    this.respawn();
  }
  // What keys and stick ask for together, from -1 to 1
  controls() {
    const pressed = (direction) => (this.held.has(direction) ? 1 : 0);
    const both = (keys, stick) => THREE.MathUtils.clamp(keys + stick, -1, 1);
    return {
      drive: both(pressed("up") - pressed("down"), this.stick.drive),
      steer: both(pressed("left") - pressed("right"), this.stick.steer),
    };
  }
  // Held keys are remembered, so a key pressed during the countdown works at once
  setInputEnabled(enabled) {
    this.inputEnabled = enabled;
    this.applyInput();
  }
  // Position of the stick; only a real change goes to the physics engine
  setStick({ drive, steer }) {
    const step = (value) => Math.round(value * 20) / 20;
    if (step(drive) === this.stick.drive && step(steer) === this.stick.steer) return;
    this.stick = { drive: step(drive), steer: step(steer) };
    this.applyInput();
  }
  applyInput() {
    const { drive } = CARS[this.carId];
    const canDrive = this.inputEnabled && !this.frozen;
    const { drive: forward, steer } = canDrive ? this.controls() : { drive: 0, steer: 0 };
    const boost = this.turbo ? TURBO.speed : 1;
    this.throttle = forward;
    if (forward > 0) this.drive(drive.forwardSpeed * boost * forward);
    else if (forward < 0) this.drive(drive.reverseSpeed * boost * forward);
    else this.brake();
    this.steer(steer * (this.crossed ? -1 : 1));
  }
  setCrossed(on) {
    this.crossed = on;
    this.applyInput();
  }
  setTurbo(on) {
    this.turbo = on;
    this.applyInput();
  }
  // Stops the car on the spot; it cannot drive until it thaws
  setFrozen(on) {
    this.frozen = on;
    if (on) this.stopMoving();
    this.applyInput();
    Graphics.setFrozen(this.robotNumber - 1, on);
  }
  stopMoving() {
    const still = new THREE.Vector3();
    ["body", "wheel_fl", "wheel_fr", "wheel_bl", "wheel_br"].forEach((name) => {
      this.robotObj[name].setLinearVelocity(still);
      this.robotObj[name].setAngularVelocity(still);
    });
  }
  // Direction that the front of the car points to, along the ground
  forward() {
    return new THREE.Vector3(-1, 0, 0).applyQuaternion(this.robotObj.body.quaternion).setY(0).normalize();
  }
  // Extra push of the turbo. The tyres alone could not use more power.
  pushForward() {
    const direction = Math.sign(this.throttle);
    const { body } = this.robotObj, forward = this.forward();
    const limit = CARS[this.carId].drive.forwardSpeed * 2 * TURBO.speed;
    if (!direction || body.position.y > this.rideHeight + 3) return;
    if (body._physijs.linearVelocity.dot(forward) * direction > limit) return;
    body.applyCentralImpulse(forward.multiplyScalar(this.throttle * TURBO.push * (CARS[this.carId].mass + 3200) * this.massFactor));
  }
  // Turns the rear wheels at the given speed; negative is backwards
  drive(speed) {
    this.setRearMotors(speed, CARS[this.carId].drive.force);
  }
  brake() {
    this.setRearMotors(0, CARS[this.carId].drive.brakeForce);
  }
  setRearMotors(speed, force) {
    // Bigger wheels turn slower at the same speed, and need more strength
    speed /= this.size;
    force *= this.massFactor * this.size;
    [this.robotObj.wheel_bl_constraint, this.robotObj.wheel_br_constraint].forEach((constraint) => {
      constraint.configureAngularMotor(2, 1, 0, speed, force);
      constraint.enableAngularMotor(2);
    });
  }
  // direction: 1 = left, -1 = right, 0 = hold the front wheels straight, or in between
  steer(direction) {
    const { maxSteer, steerSpeed, steerForce } = CARS[this.carId].drive;
    // The wheels settle where the ground pushes back as hard as the motor, so a
    // stick that is half way needs half the strength
    const limit = Math.abs(direction) * maxSteer;
    [this.robotObj.wheel_fl_constraint, this.robotObj.wheel_fr_constraint].forEach((constraint) => {
      constraint.configureAngularMotor(1, -limit, limit, Math.sign(direction) * steerSpeed, steerForce * this.massFactor * this.size * Math.abs(direction));
      if (direction === 0) constraint.disableAngularMotor(1);
      else constraint.enableAngularMotor(1);
    });
  }
  // True once the car has been on its side or roof for 2 seconds, or has hung over the
  // edge of the floor in a goal, with its wheels in the air
  isStuckOverturned() {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.robotObj.body.quaternion);
    const hanging = this.robotObj.body.position.y < this.rideHeight - 1;
    if (up.y > 0.4 && !hanging) this.overturnedSince = null;
    else if (!this.overturnedSince) this.overturnedSince = performance.now();
    return Boolean(this.overturnedSince) && performance.now() - this.overturnedSince > 2000;
  }
  // Seconds until an overturned car resets, or null while it is upright
  overturnedTimeLeft() {
    if (!this.overturnedSince) return null;
    const passed = (performance.now() - this.overturnedSince) / 1000;
    return passed < 0.4 ? null : 2 - passed; // ignore short tumbles
  }
  // Takes the previous car out of the physics world before a respawn
  removeRobot() {
    ["wheel_fl", "wheel_fr", "wheel_bl", "wheel_br"].forEach((name) => {
      scene.removeConstraint(this.robotObj[name + "_constraint"]);
      scene.remove(this.robotObj[name]);
    });
    scene.remove(this.robotObj.body);
  }
  // target: the point that the front of the car faces, the centre by default
  createRobot(rbx, rby, rbz, target = { x: 0, z: 0 }) {
    if (this.robotObj.body) this.removeRobot();
    this.overturnedSince = null;
    const car = CARS[this.carId], { size } = this;
    const [length, height, width] = car.body.map((side) => side * size), mass = car.mass * this.massFactor;
    // The front of the car is its -x side
    const heading = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.atan2(target.z - rbz, rbx - target.x)
    );
    let robot_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      0.8,
      0.2
    );

    let wheel_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      car.grip * this.grip,
      0.2
    );
    let wheel_geometry = new THREE.CylinderGeometry(2 * size, 2 * size, size, 20);
    // ROBOT BODY
    this.robotObj.body = new Physijs.BoxMesh(
      new THREE.BoxGeometry(length, height, width),
      robot_material,
      mass
    );
    this.robotObj.body.position.set(rbx, rby, rbz);
    this.robotObj.body.quaternion.copy(heading);
    this.robotObj.body.receiveShadow = this.robotObj.body.castShadow = true;

    // ROBOT Tail
    if (car.towBar) {
      const tail = new Physijs.BoxMesh(new THREE.BoxGeometry(7 * size, size, size), robot_material, mass);
      tail.position.x = 10 * size;
      this.robotObj.body.add(tail);
    }

    // ROBOT TOP
    const cabin = new Physijs.BoxMesh(new THREE.BoxGeometry(...car.cabin.size.map((side) => side * size)), robot_material, mass);
    cabin.position.set(car.cabin.x * size, (height + car.cabin.size[1] * size) / 2, 0);
    // The rover's cabin floats 1 above the body, as it always did
    if (car.towBar) cabin.position.y += size;
    this.robotObj.body.add(cabin);

    // robot BODY FRONT, rounded
    const front = new Physijs.CylinderMesh(
      new THREE.CylinderGeometry(height / 2, height / 2, width, 10, 10, false, Math.PI, Math.PI),
      robot_material,
      200 * this.massFactor // mass
    );
    front.position.x = -length / 2;
    front.rotation.x = Math.PI / 2;
    this.robotObj.body.add(front);
  // Add the body once, with all its parts. A second add would leave an
  // invisible duplicate in the physics world.
  scene.add(this.robotObj.body);

    const createWheel = (name, x, z, steering) => {
      const wheel = new Physijs.CylinderMesh(wheel_geometry, wheel_material, 800 * this.massFactor);
      const position = new THREE.Vector3(x, -2.5, z).multiplyScalar(size)
        .applyQuaternion(heading)
        .add(this.robotObj.body.position);
      wheel.position.copy(position);
      wheel.quaternion.copy(heading).multiply(
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)
      );
      scene.add(wheel);

      const constraint = new Physijs.DOFConstraint(wheel, this.robotObj.body, position);
      // Joint axes follow the car (z = axle, y = steering), whichever way it faces
      constraint.axisa = { x: Math.PI / 2, y: 0, z: 0 };
      constraint.axisb = { x: 0, y: 0, z: 0 };
      scene.addConstraint(constraint);
      // A lower limit above the upper limit means that the axis turns freely
      constraint.setAngularLowerLimit({ x: 0, y: steering ? -Math.PI / 8 : 0, z: 1 });
      constraint.setAngularUpperLimit({ x: 0, y: steering ? Math.PI / 8 : 0, z: 0 });
      this.robotObj[name] = wheel;
      this.robotObj[name + "_constraint"] = constraint;
    };
    createWheel("wheel_fl", -4.5, 6, true);
    createWheel("wheel_fr", -4.5, -6, true);
    createWheel("wheel_bl", 4.5, 6, false);
    createWheel("wheel_br", 4.5, -6, false);
    ["body", "wheel_fl", "wheel_fr", "wheel_bl", "wheel_br"].forEach((name) => {
      this.robotObj[name].robot = this;
    });
    this.applyInput();
    Graphics.dressRobot(this.robotNumber, this.robotObj, this.carId, size);
  }
}

class skyboxWrapper {
  constructor(textureFileName, isSixSided) {
    this.skyboxObj = {};
    this.pathStringArray = null;
    this.materialArray = null;
    if(!isSixSided)
      this.createSkybox(textureFileName);
    else
      this.createSkyboxSixSides();
  }
  static createPathStrings(fileTypeString){
    const baseString = './images/skybox/';
    const sides = ["ft", "bk", "up", "dn", "rt", "lf"];
    const pathStringArray = sides.map((side) =>  `${baseString}${side}.${fileTypeString}`);
    return pathStringArray;
  }
  static createMaterialArray(texturePathArray){
    const materialArray = texturePathArray.map(image =>{
      const texture = new THREE.TextureLoader().load(image)
      return new THREE.MeshBasicMaterial({map: texture, side: THREE.DoubleSide});
    })
    return materialArray;
  }
  createSkybox(textureFileName) {
    this.skyboxObj.skyboxGeo = new THREE.BoxGeometry(1000, 1000, 1000);
    const filePathString = `./images/${textureFileName}.jpg`;
    this.skyboxObj.texture = new THREE.TextureLoader().load(filePathString);
    this.skyboxObj.material = new THREE.MeshBasicMaterial({
      map: this.skyboxObj.texture,
    });
    this.skyboxObj.material.side = THREE.DoubleSide;
    this.skyboxObj.mesh = new THREE.Mesh(
      this.skyboxObj.skyboxGeo,
      this.skyboxObj.material
      );
    this.skyboxObj.mesh.position.y = 500
    scene.add(this.skyboxObj.mesh);
  }
  createSkyboxSixSides(){
    this.pathStringArray = skyboxWrapper.createPathStrings('png');
    this.materialArray = skyboxWrapper.createMaterialArray(this.pathStringArray);
    this.skyboxObj.skyboxGeo = new THREE.BoxGeometry(10000, 1000, 10000);
    this.skyboxObj.mesh = new THREE.Mesh(
      this.skyboxObj.skyboxGeo,
      this.materialArray
      );
      this.skyboxObj.mesh.position.y = 500
    scene.add(this.skyboxObj.mesh);
  }
}

// TODO NOT FINISHED
class levelGeometry {
  constructor(groundTextureFileName) {
    this.loader = null;
    this.wall = {};
    this.ground = {};
    this.wall_material = null;
    this.ground_material = null;
    this.createGround(groundTextureFileName);
  }
  createGround(groundTextureFileName) {
    // GROUND
    this.ground_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      2,
      0.4
    );

    this.ground.plane = new Physijs.BoxMesh(
      new THREE.BoxGeometry(ARENA.halfX * 2, 1, ARENA.halfZ * 2),
      this.ground_material,
      0
    );
    this.ground.plane.receiveShadow = true;
    scene.add(this.ground.plane);
    // const groundTest = new levelGeometry('field');
    // GROUND - BORDERS
   const border_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      0.5,
      0
    );

    // Goal
    const goal_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      0.5,
      0
    );

    //light-gray-concrete-wall
    const pole_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      0.5,
      0
    );

    const { halfX, halfZ, goalHalf, wallHeight, poleX, poleZ, poleHeight } = ARENA;
    // The part of a name before the number tells Graphics.dressLevel() what to build
    const add = (name, size, position, material) => {
      const mesh = new Physijs.BoxMesh(new THREE.BoxGeometry(...size), material, 0);
      mesh.position.set(...position);
      scene.add(mesh);
      this.ground[name] = mesh;
    };
    const wallY = wallHeight / 2 + 0.5;
    [["east", 1], ["west", -1]].forEach(([name, side]) => {
      // Side wall, two floodlight poles and the arms that hold the lamps
      add(name + "_border", [2, wallHeight, halfZ * 2], [side * (halfX - 1), wallY, 0], border_material);
      [poleZ, -poleZ].forEach((z, i) => {
        add(`${name}_border_${i + 1}`, [5, poleHeight, 2], [side * poleX, poleHeight / 2, z], pole_material);
        add(`${name}_border_${i + 3}`, [20, 2.5, 2], [side * (poleX - 7.5), poleHeight, z], pole_material);
      });
    });
    [["north", -1], ["south", 1]].forEach(([name, side]) => {
      // Walls beside the goal, then posts and beams
      const z = side * (halfZ - 1), width = halfX - goalHalf;
      [-1, 1].forEach((end, i) => {
        const x = end * (goalHalf + width / 2);
        add(`${name}_border_${i + 1}`, [width, wallHeight, 2], [x, wallY, z], border_material);
        add(`${name}_border_${i + 3}`, [5, 50, 2], [end * goalHalf, 25, z], goal_material);
      });
      add(name + "_border_5", [goalHalf * 2 + 40, 5, 2], [0, 40, z], goal_material);
      add(name + "_border_6", [goalHalf * 2 + 80, 5, 2], [0, 50, z], goal_material);
    });

    Object.values(this.ground).forEach((mesh) => {
      if (mesh.material === border_material) mesh.bounce = BOUNCE.wall;
      if (mesh.material === goal_material) mesh.bounce = BOUNCE.goal;
      if (mesh.material === pole_material) mesh.bounce = BOUNCE.pole;
    });

    Graphics.dressLevel(this.ground);
  }
}

class poleLightWrapper {
  constructor(xCoordinate, yCoordinate, zCoordinate, lightColor, intensity) {
    // set intensity default 1
    intensity = typeof intensity !== "undefined" ? intensity : 1;

    this.poleLightObj = new THREE.SpotLight(lightColor, intensity);
    this.poleLightObj.position.set(xCoordinate, yCoordinate, zCoordinate);
    scene.add(this.poleLightObj);
    Graphics.createFloodlight(this.poleLightObj);
    // set spotlighthelper attribute
    this.spotLightHelper = null;
  }
  addSpotLightHelper() {
    this.spotLightHelper = new THREE.SpotLightHelper(this.poleLightObj);
    scene.add(this.spotLightHelper);
  }
}

class cameraWrapper{
  constructor(x, y, z, angle, scene, cameraNumber){
    this.x = x;
    this.y = y;
    this.z = z;
    this.angle = angle;
    this.scene = scene;
    this.cameraNumber = cameraNumber;
    this.camera = null;
    this.initCamera();
    this.initCamera()
  }
  initCamera(){
    this.camera = new THREE.PerspectiveCamera(
      35,
      window.innerWidth / window.innerHeight,
      10,
      5000
    );
    this.camera.position.set(this.x, this.y, this.z);
    this.camera.lookAt(this.scene.position);
    this.scene.add(this.camera);

  }
}

class coordinates{
  constructor(totalCoordinate){

  }
}