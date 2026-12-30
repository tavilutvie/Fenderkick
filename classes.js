// How much speed the ball keeps after hitting something (0 = none, 1 = all).
// Applied by ballWrapper.bounce(), because the physics engine's own restitution
// gives a different result on every hit.
const BOUNCE = { wall: 0.75, goal: 0.6, pole: 0.7 };

// Share of its speed the ball loses per second to the grass and the air
const BALL_DRAG = 0.2;

// Two cars that squeeze the ball could otherwise shoot it out of the arena
const BALL_LIMIT = { speed: 120, up: 45 };

class ballWrapper {
  constructor() {
    this.ballObj = {};
    this.createBall();
  }
  createBall() {
    if (this.ballObj.ballMesh) scene.remove(this.ballObj.ballMesh);
    this.ballObj.ball_material = Physijs.createMaterial(
      new THREE.MeshBasicMaterial(),
      0.1,
      1
    );
    this.ballObj.ballMesh = new Physijs.SphereMesh(
      new THREE.SphereGeometry(5, 18, 20),
      this.ballObj.ball_material,
      1 // mass
    );
    this.ballObj.ballMesh.position.x = 0;
    this.ballObj.ballMesh.position.y = 25;
    scene.add(this.ballObj.ballMesh);
    this.ballObj.ballMesh.setDamping(BALL_DRAG, BALL_DRAG);
    Graphics.dressBall(this.ballObj.ballMesh);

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
    ball.setAngularVelocity(new THREE.Vector3(outgoing.z / 5, 0, -outgoing.x / 5));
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
    // Yellow drives with WASD, red with IJKL
    const keys = robot.robotNumber == 1
      ? { KeyW: "up", KeyA: "left", KeyS: "down", KeyD: "right" }
      : { KeyI: "up", KeyJ: "left", KeyK: "down", KeyL: "right" };
    const typing = (ev) => ev.target.type === "text";
    document.addEventListener("keydown", (ev) => {
      if (!keys[ev.code] || ev.repeat || ev.metaKey || ev.ctrlKey || typing(ev)) return;
      robot.held.add(keys[ev.code]);
      robot.applyInput();
    });
    document.addEventListener("keyup", (ev) => {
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
    this.inputEnabled = false;
    this.spawn = [rbx, rby, rbz];
    this.createRobot(rbx, rby, rbz);
  }
  // Puts the car back at its starting place, facing the target
  respawn(target) {
    this.createRobot(...this.spawn, target);
  }
  changeCar(carId) {
    if (carId === this.carId) return;
    this.carId = carId;
    this.respawn();
  }
  // Held keys are remembered, so a key pressed during the countdown works at once
  setInputEnabled(enabled) {
    this.inputEnabled = enabled;
    this.applyInput();
  }
  applyInput() {
    const { drive } = CARS[this.carId];
    const pressed = (direction) => (this.inputEnabled && this.held.has(direction) ? 1 : 0);
    const forward = pressed("up") - pressed("down");
    if (forward > 0) this.drive(drive.forwardSpeed);
    else if (forward < 0) this.drive(-drive.reverseSpeed);
    else this.brake();
    this.steer(pressed("left") - pressed("right"));
  }
  // Turns the rear wheels at the given speed; negative is backwards
  drive(speed) {
    this.setRearMotors(speed, CARS[this.carId].drive.force);
  }
  brake() {
    this.setRearMotors(0, CARS[this.carId].drive.brakeForce);
  }
  setRearMotors(speed, force) {
    [this.robotObj.wheel_bl_constraint, this.robotObj.wheel_br_constraint].forEach((constraint) => {
      constraint.configureAngularMotor(2, 1, 0, speed, force);
      constraint.enableAngularMotor(2);
    });
  }
  // direction: 1 = left, -1 = right, 0 = hold the front wheels straight
  steer(direction) {
    const { maxSteer, steerSpeed, steerForce } = CARS[this.carId].drive;
    const limit = direction === 0 ? 0 : maxSteer;
    [this.robotObj.wheel_fl_constraint, this.robotObj.wheel_fr_constraint].forEach((constraint) => {
      constraint.configureAngularMotor(1, -limit, limit, direction * steerSpeed, steerForce);
      if (direction === 0) constraint.disableAngularMotor(1);
      else constraint.enableAngularMotor(1);
    });
  }
  // True once the car has been on its side or roof for 2 seconds
  isStuckOverturned() {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.robotObj.body.quaternion);
    if (up.y > 0.4) this.overturnedSince = null;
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
    const car = CARS[this.carId];
    const [length, height, width] = car.body;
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
      car.grip,
      0.2
    );
    let wheel_geometry = new THREE.CylinderGeometry(2, 2, 1, 20);
    // ROBOT BODY
    this.robotObj.body = new Physijs.BoxMesh(
      new THREE.BoxGeometry(length, height, width),
      robot_material,
      car.mass
    );
    this.robotObj.body.position.set(rbx, rby, rbz);
    this.robotObj.body.quaternion.copy(heading);
    this.robotObj.body.receiveShadow = this.robotObj.body.castShadow = true;

    // ROBOT Tail
    if (car.towBar) {
      const tail = new Physijs.BoxMesh(new THREE.BoxGeometry(7, 1, 1), robot_material, car.mass);
      tail.position.x = 10;
      this.robotObj.body.add(tail);
    }

    // ROBOT TOP
    const cabin = new Physijs.BoxMesh(new THREE.BoxGeometry(...car.cabin.size), robot_material, car.mass);
    cabin.position.set(car.cabin.x, (height + car.cabin.size[1]) / 2, 0);
    // The rover's cabin floats 1 above the body, as it always did
    if (car.towBar) cabin.position.y += 1;
    this.robotObj.body.add(cabin);

    // robot BODY FRONT, rounded
    const front = new Physijs.CylinderMesh(
      new THREE.CylinderGeometry(height / 2, height / 2, width, 10, 10, false, Math.PI, Math.PI),
      robot_material,
      200 // mass
    );
    front.position.x = -length / 2;
    front.rotation.x = Math.PI / 2;
    this.robotObj.body.add(front);
  // Add the body once, with all its parts. A second add would leave an
  // invisible duplicate in the physics world.
  scene.add(this.robotObj.body);

    const createWheel = (name, x, z, steering) => {
      const wheel = new Physijs.CylinderMesh(wheel_geometry, wheel_material, 800);
      const position = new THREE.Vector3(x, -rby / 2, z)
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
    Graphics.dressRobot(this.robotNumber, this.robotObj, this.carId);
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
      new THREE.BoxGeometry(200, 1, 200),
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

    const border_height = 20;
    const borderGeoOne = new THREE.BoxGeometry(2, border_height, 200);
    const borderGeoTwo = new THREE.BoxGeometry(40, border_height, 2);
    const borderGeoThree = new THREE.BoxGeometry(5, border_height + 30, 2);
    const borderGeoFour = new THREE.BoxGeometry(160, border_height - 15, 2);
    const borderGeoFive = new THREE.BoxGeometry(200, border_height - 15, 2);
    const borderGeoSix = new THREE.BoxGeometry(20, border_height - 17.5, 2);
    this.ground.east_border = new Physijs.BoxMesh(borderGeoOne, border_material, 0);
    this.ground.east_border.position.set(99, border_height / 2 + 0.5, 0);
    scene.add(this.ground.east_border);

    this.ground.east_border_1 = new Physijs.BoxMesh(
      borderGeoThree,
      pole_material,
      0
    );
    this.ground.east_border_1.position.set(95, border_height + 5, 75);
    scene.add(this.ground.east_border_1);

    this.ground.east_border_2 = new Physijs.BoxMesh(
      borderGeoThree,
      pole_material,
      0
    );
    this.ground.east_border_2.position.set(95, border_height + 5, -75);
    scene.add(this.ground.east_border_2);

    this.ground.east_border_3 = new Physijs.BoxMesh(borderGeoSix, pole_material, 0);
    this.ground.east_border_3.position.set(87.5, border_height * 2.5, 75);
    scene.add(this.ground.east_border_3);

    this.ground.east_border_4 = new Physijs.BoxMesh(borderGeoSix, pole_material, 0);
    this.ground.east_border_4.position.set(87.5, border_height * 2.5, -75);
    scene.add(this.ground.east_border_4);

    // GROUND - BORDERS - Top
    this.ground.west_border = new Physijs.BoxMesh(borderGeoOne, border_material, 0);
    this.ground.west_border.position.set(-99, border_height / 2 + 0.5, 0);
    scene.add(this.ground.west_border);

    this.ground.west_border_1 = new Physijs.BoxMesh(
      borderGeoThree,
      pole_material,
      0
    );
    this.ground.west_border_1.position.set(-95, border_height + 5, 75);
    scene.add(this.ground.west_border_1);

    this.ground.west_border_2 = new Physijs.BoxMesh(
      borderGeoThree,
      pole_material,
      0
    );
    this.ground.west_border_2.position.set(-95, border_height + 5, -75);
    scene.add(this.ground.west_border_2);

    this.ground.west_border_3 = new Physijs.BoxMesh(borderGeoSix, pole_material, 0);
    this.ground.west_border_3.position.set(-87.5, border_height * 2.5, 75);
    scene.add(this.ground.west_border_3);

    this.ground.west_border_4 = new Physijs.BoxMesh(borderGeoSix, pole_material, 0);
    this.ground.west_border_4.position.set(-87.5, border_height * 2.5, -75);
    scene.add(this.ground.west_border_4);

    // GROUND - BORDERS - Right
    this.ground.north_border_1 = new Physijs.BoxMesh(
      borderGeoTwo,
      border_material,
      0
    );
    this.ground.north_border_1.position.set(-80, border_height / 2 + 0.5, -99);
    scene.add(this.ground.north_border_1);

    this.ground.north_border_2 = new Physijs.BoxMesh(
      borderGeoTwo,
      border_material,
      0
    );
    this.ground.north_border_2.position.set(80, border_height / 2 + 0.5, -99);
    scene.add(this.ground.north_border_2);

    this.ground.north_border_3 = new Physijs.BoxMesh(
      borderGeoThree,
      goal_material,
      0
    );
    this.ground.north_border_3.position.set(60, border_height + 5, -99);
    scene.add(this.ground.north_border_3);

    this.ground.north_border_4 = new Physijs.BoxMesh(
      borderGeoThree,
      goal_material,
      0
    );
    this.ground.north_border_4.position.set(-60, border_height + 5, -99);
    scene.add(this.ground.north_border_4);

    this.ground.north_border_5 = new Physijs.BoxMesh(
      borderGeoFour,
      goal_material,
      0
    );
    this.ground.north_border_5.position.set(0, border_height + 20, -99);
    scene.add(this.ground.north_border_5);

    this.ground.north_border_6 = new Physijs.BoxMesh(
      borderGeoFive,
      goal_material,
      0
    );
    this.ground.north_border_6.position.set(0, border_height + 30, -99);
    scene.add(this.ground.north_border_6);

    // GROUND - BORDERS - Left
    this.ground.south_border_1 = new Physijs.BoxMesh(
      borderGeoTwo,
      border_material,
      0
    );
    this.ground.south_border_1.position.set(-80, border_height / 2 + 0.5, 99);
    scene.add(this.ground.south_border_1);

    this.ground.south_border_2 = new Physijs.BoxMesh(
      borderGeoTwo,
      border_material,
      0
    );
    this.ground.south_border_2.position.set(80, border_height / 2 + 0.5, 99);
    scene.add(this.ground.south_border_2);

    this.ground.south_border_3 = new Physijs.BoxMesh(
      borderGeoThree,
      goal_material,
      0
    );
    this.ground.south_border_3.position.set(60, border_height + 5, 99);
    scene.add(this.ground.south_border_3);

    this.ground.south_border_4 = new Physijs.BoxMesh(
      borderGeoThree,
      goal_material,
      0
    );
    this.ground.south_border_4.position.set(-60, border_height + 5, 99);
    scene.add(this.ground.south_border_4);

    this.ground.south_border_5 = new Physijs.BoxMesh(
      borderGeoFour,
      goal_material,
      0
    );
    this.ground.south_border_5.position.set(0, border_height + 20, 99);
    scene.add(this.ground.south_border_5);

    this.ground.south_border_6 = new Physijs.BoxMesh(
      borderGeoFive,
      goal_material,
      0
    );
    this.ground.south_border_6.position.set(0, border_height + 30, 99);
    scene.add(this.ground.south_border_6);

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