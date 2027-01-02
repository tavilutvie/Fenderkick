Physijs.scripts.worker = "/libs/physijs_worker.js";
Physijs.scripts.ammo = "/libs/ammo.js";
let render,
  renderer,
  scene,
  light,
  match;

let firstCamera, secondCamera, thirdCamera, fourthCamera;

function sceneInit() {
  renderer = Graphics.createRenderer();
  document.body.appendChild(renderer.domElement);

  scene = new Physijs.Scene();
  Graphics.setScene(scene);
  scene.setGravity(new THREE.Vector3(0, -100, 0));
  // camera = new THREE.PerspectiveCamera(
    //   35,
    //   window.innerWidth / window.innerHeight,
    //   1,
    //   10000 
    // );
    // camera.position.set(300, 0, 0);
    // camera.lookAt(scene.position);
    // camera.far = 10000000000;
    firstCamera = new cameraWrapper(350, 200, 0, null, scene, 1);
    // secondCamera = new cameraWrapper(0, 200,  -250, null, scene, 2);
    // thirdCamera = new cameraWrapper(-300, 100, 0, null, scene, 3);
    // fourthCamera = new cameraWrapper(0, 200, 250, null, scene, 4);
    
    // ORBIT CONTROLS
    // controls = new THREE.OrbitControls(firstCamera.camera, renderer.domElement);
  // controls.minPolarAngle = Math.PI * 0.3;
  // controls.maxPolarAngle = Math.PI * 0.4;
  // controls.target.set(0, 40, 0);
  // controls.enableZoom = true;
  // LIGHTS

  const firstLight = new poleLightWrapper(90, 50, -75, 0xffffff, 0.5);
  const secondLight = new poleLightWrapper(90, 50, 75, 0xffffff, 0.5);
  const thirdLight = new poleLightWrapper(-90, 50, 75, 0xffffff, 0.5);
  const fourthLight = new poleLightWrapper(-90, 50, -75, 0xffffff, 0.5);
  // spotLightHelper if needed
    // firstLight.addSpotLightHelper();
    // secondLight.addSpotLightHelper();
    // thirdLight.addSpotLightHelper();
    // fourthLight.addSpotLightHelper();
  // GROUND
  // initGroundsTemp();
  const groundObj = new levelGeometry();

  const robot1 = new robotWrapper(0, 5, ARENA.spawnZ, playerLook(0).carId, 1);
  const robot2 = new robotWrapper(0, 5, -ARENA.spawnZ, playerLook(1).carId, 2);

  // MOVEMENT
  gameController.robotControlsInit(robot1);
  gameController.robotControlsInit(robot2);

  // BALL

  const ball1 = new ballWrapper();

  // GUI NOT FINISHED
//   const obj = {
//     message: 'Hello World',
//     displayOutline: false,

//     maxSize: 6.0,
//     speed: 5,

//     height: 10,
//     noiseStrength: 10.2,
//     growthSpeed: 0.2,

//     type: 'three',

//     explode: function () {
//       alert('Bang!');
//     },

//     color0: "#ffae23", // CSS string
//     color1: [ 0, 128, 255 ], // RGB array
//     color2: [ 0, 128, 255, 0.3 ], // RGB with alpha
//     color3: { h: 350, s: 0.9, v: 0.3 } // Hue, saturation, value
// };
//   const gui = new dat.gui.GUI();
//   gui.remember(obj);
  
//   console.log('nyampe sini')
//   gui.add(obj, 'message');
//   gui.add(obj, 'displayOutline');
//   gui.add(obj, 'explode');

//   gui.add(obj, 'maxSize').min(-10).max(10).step(0.25);
//   gui.add(obj, 'height').step(5); // Increment amount
  
  // const cubeFolder = gui.addFolder("ball");
  // cubeFolder.add(ball1.ballObj.ballMesh.rotation, "x", 0, Math.PI * 2);
  // cubeFolder.add(ball1.ballObj.ballMesh.rotation, "y", 0, Math.PI * 2);
  // cubeFolder.add(ball1.ballObj.ballMesh.rotation, "z", 0, Math.PI * 2);
  // cubeFolder.open();
  // const cameraFolder = gui.addFolder("Camera");
  // cameraFolder.add(camera.position, "z", 0, 10);
  // cameraFolder.open();
  // SKY, REFLECTIONS AND POST PROCESSING
  Graphics.start(firstCamera.camera);

  match = new Match([robot1, robot2], ball1, firstCamera.camera);
  scene.addEventListener("update", function () {
    if (!match.physicsPaused) scene.simulate(undefined, 2);
    match.physicsStep();
  });

  requestAnimationFrame(render);
  scene.simulate();
}

let lastTime = 0;
render = function (now) {
  requestAnimationFrame(render);
  // Long gaps (a hidden tab) must not make the match clock jump
  const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (match.state === "loading" && loadingDone && Graphics.stats.frames > 5) {
    match.toMenu();
    UI.loaded();
    const invitation = new URLSearchParams(location.search).get("room");
    if (invitation) {
      // Only once: a reload later should not knock on an old door
      history.replaceState(null, "", location.pathname);
      UI.joinRoom(invitation);
    }
  }
  match.tick(dt);
  Graphics.render(now);
};

// LOADING
let loadingDone = false;
if (window.THREE && window.Physijs) {
  THREE.DefaultLoadingManager.onProgress = (url, loaded, total) => UI.loading(loaded / total);
  THREE.DefaultLoadingManager.onLoad = () => (loadingDone = true);
}
window.addEventListener("load", function () {
  // The pause lets the browser draw the loading screen before the heavy work
  setTimeout(function () {
    try {
      sceneInit();
    } catch (error) {
      console.error(error);
      UI.fatal("The 3D graphics could not start. Update your browser, or turn on hardware acceleration in its settings, then reload.");
    }
  }, 60);
});
