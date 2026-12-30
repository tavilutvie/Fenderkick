/*
 * Graphics layer for Fenderkick.
 *
 * Everything here is visual only. The Physijs meshes in classes.js stay as
 * invisible colliders, and the detailed models are attached to them.
 *
 *  1. Procedural instancing : grass, stadium seats, crowd
 *  2. PBR textures          : scanned albedo / normal / AO-roughness-metal maps + HDR sky lighting
 *  3. Planar reflections    : mirrored render of the scene, shown in puddles and wet ground
 *  4. Emissive bloom        : HDR lamps, LED boards and car lights
 *  5. Volumetric light      : ray-marched floodlight beams that respect shadows
 *  6. Color grading         : exposure, ACES tone mapping, lift/gamma/gain, split toning
 *
 * The quality level comes from the settings menu. Add ?quality=low or
 * ?quality=high to the URL to override it.
 */
const Graphics = (function () {
  const QUALITY = new URLSearchParams(location.search).get("quality") || Settings.get("quality");
  const LOW = QUALITY === "low";

  const SETTINGS = {
    grassClumps: LOW ? 30000 : 72000,
    seatRows: LOW ? 16 : 26,
    crowdFill: LOW ? 0.45 : 0.66,
    shadowSize: LOW ? 1024 : 2048,
    volumetricSteps: LOW ? 10 : 14,
    maxPixelRatio: { low: 1, high: 1.5 }[QUALITY] || 1.35, // auto leaves room for other programs
    exposure: 1.0,
    bloom: { strength: 0.48, radius: 0.65, threshold: 1.5 },
  };

  // Which cameras see what. Layer 0 is seen by every pass.
  const LAYER_MAIN_ONLY = 1; // too dense to draw again in the reflection
  const LAYER_HIDDEN = 31; // physics colliders

  const GROUND_Y = 0.5;
  const { halfX: HALF_X, halfZ: HALF_Z } = ARENA;
  const OUTER = { x: HALF_X + ARENA.margin, z: HALF_Z + ARENA.margin }; // edge of the asphalt
  const TRENCH_END = HALF_Z + ARENA.trench;

  const time = { value: 0 };
  const excitement = { value: 0 }; // 1 right after a goal, then fades
  const shared = {
    shade: { value: null }, // how much of each floodlight reaches a place on the pitch
    markings: { value: null }, // R = painted lines, G = standing water, B = uneven growth
    grassWidth: { value: 1 }, // wider blades make up for fewer of them
    reflection: { value: null },
    reflectionMatrix: { value: new THREE.Matrix4() },
    // Both cars, the ball and the extra ball: x, y, z, radius. Far away while not in use.
    pushers: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(9999, 0, 9999, 1)) },
    stadium: { value: 1 }, // brightness of the stands
  };

  // Floodlights and headlights, for shaders that do their own lighting
  const lampUniforms = {
    tShadow0: { value: null }, tShadow1: { value: null }, tShadow2: { value: null }, tShadow3: { value: null },
    uShadowMatrix: { value: [] },
    uLightPosition: { value: [] },
    uLightDirection: { value: [] },
    uLightColor: { value: [] },
    uBeamPosition: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uBeamDirection: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] },
  };
  const LAMP_GLSL = `
    #include <packing>
    uniform sampler2D tShadow0, tShadow1, tShadow2, tShadow3;
    uniform mat4 uShadowMatrix[4];
    uniform vec3 uLightPosition[4], uLightDirection[4], uLightColor[4];
    float lit(sampler2D map, mat4 matrix, vec3 p) {
      vec4 c = matrix * vec4(p, 1.0);
      c.xyz /= c.w;
      if (c.w <= 0.0 || any(lessThan(c.xy, vec2(0.0))) || any(greaterThan(c.xy, vec2(1.0)))) return 1.0;
      return step(c.z - 0.0008, unpackRGBAToDepth(texture2D(map, c.xy)));
    }
  `;

  // three.js works out every lamp for every pixel. Pixels that a lamp cannot reach
  // skip it here, which looks the same and matters a lot for the narrow headlights.
  function speedUpLighting() {
    const patch = (chunk, from, to) => {
      const source = THREE.ShaderChunk[chunk], start = source.indexOf(from[0]), end = source.indexOf(from[1], start);
      if (start < 0 || end < 0) return console.warn("Lighting: unexpected three.js shader", chunk);
      THREE.ShaderChunk[chunk] = source.slice(0, start) + to(source.slice(start, end)) + source.slice(end);
    };
    patch("lights_fragment_begin", ["getSpotDirectLightIrradiance(", "#pragma unroll_loop_end"], (loop) =>
      loop
        .replace("directLight );", "directLight );\nif ( directLight.visible && dot( geometry.normal, directLight.direction ) > 0.0 ) {")
        .replace("RE_Direct( directLight, geometry, material, reflectedLight );", "$&\n}")
    );
    // Soft shadow edges from 4 samples instead of 16
    patch("shadowmap_pars_fragment", ["vec2 texelSize = vec2( 1.0 ) / shadowMapSize;\n\t\t\tfloat dx = ", "#elif defined( SHADOWMAP_TYPE_VSM )"], () => `
      vec2 grid = shadowMapSize / 1.5;
      vec2 cell = shadowCoord.xy * grid - 0.5;
      vec2 f = fract( cell );
      vec4 box = ( floor( cell ).xyxy + vec4( 0.5, 0.5, 1.5, 1.5 ) ) / grid.xyxy;
      shadow = mix(
        mix( texture2DCompare( shadowMap, box.xy, shadowCoord.z ), texture2DCompare( shadowMap, box.zy, shadowCoord.z ), f.x ),
        mix( texture2DCompare( shadowMap, box.xw, shadowCoord.z ), texture2DCompare( shadowMap, box.zw, shadowCoord.z ), f.x ),
        f.y );
      `);
  }

  // Meshes with a simple version for the match cameras, which are far away
  const detailed = [];
  function setDetail(near) {
    detailed.forEach(({ mesh, close, far }) => (mesh.geometry = near ? close : far));
  }

  let renderer, scene, camera, pipeline;
  const lamps = [];
  const animated = [];

  // ---------------------------------------------------------------- helpers

  // Small seeded random generator, so the stadium looks the same on every load
  function makeRandom(seed) {
    return function () {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const random = makeRandom(20221225);

  function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  // Value noise with several octaves
  const lattice = Array.from({ length: 65536 }, () => random());
  function noise2(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const at = (i, j) => lattice[((i & 255) << 8) | (j & 255)];
    const top = at(xi, yi) * (1 - u) + at(xi + 1, yi) * u;
    const bottom = at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u;
    return top * (1 - v) + bottom * v;
  }
  function fbm(x, y, octaves) {
    let sum = 0, amplitude = 0.5, total = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amplitude * noise2(x, y);
      total += amplitude;
      amplitude *= 0.5;
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.2;
    }
    return sum / total;
  }

  function makeCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function mergeGeometries(list) {
    const merged = new THREE.BufferGeometry();
    const index = [];
    let vertices = 0;
    list.forEach((g) => {
      const count = g.attributes.position.count;
      for (let i = 0; i < (g.index ? g.index.count : count); i++) {
        index.push(vertices + (g.index ? g.index.getX(i) : i));
      }
      vertices += count;
    });
    Object.keys(list[0].attributes).forEach((name) => {
      const itemSize = list[0].attributes[name].itemSize;
      const array = new Float32Array(vertices * itemSize);
      let offset = 0;
      list.forEach((g) => {
        array.set(g.attributes[name].array, offset);
        offset += g.attributes[name].array.length;
      });
      merged.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
    });
    merged.setIndex(index);
    return merged;
  }

  // Joins the parts of a model that share a material. Every separate mesh is drawn up
  // to seven times per frame: four shadow maps, reflection, depth and picture.
  function joinParts(group) {
    const sets = new Map();
    group.children.filter((part) => part.isMesh && !part.children.length).forEach((part) => {
      part.updateMatrix();
      if (part.matrix.determinant() < 0) return; // mirrored parts would turn inside out
      const key = [part.material.uuid, part.castShadow, part.receiveShadow, part.layers.mask].join();
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(part);
    });
    sets.forEach((parts) => {
      if (parts.length < 2) return;
      const geometries = parts.map((part) => part.geometry.clone().applyMatrix4(part.matrix));
      const shared = Object.keys(geometries[0].attributes).filter((name) => geometries.every((g) => g.attributes[name]));
      geometries.forEach((g) =>
        Object.keys(g.attributes).forEach((name) => shared.includes(name) || g.deleteAttribute(name))
      );
      const joined = new THREE.Mesh(mergeGeometries(geometries), parts[0].material);
      joined.castShadow = parts[0].castShadow;
      joined.receiveShadow = parts[0].receiveShadow;
      joined.layers.mask = parts[0].layers.mask;
      parts.forEach((part) => {
        group.remove(part);
        part.geometry.dispose();
      });
      group.add(joined);
    });
  }

  // aoMap reads the second UV set
  function copyUv2(geometry) {
    geometry.setAttribute("uv2", new THREE.BufferAttribute(geometry.attributes.uv.array, 2));
    return geometry;
  }

  // A box whose texture keeps its real-world size on every face
  function texturedBox(width, height, depth, unitsPerTile, rotate) {
    const geometry = new THREE.BoxBufferGeometry(width, height, depth);
    const uv = geometry.attributes.uv;
    const sizes = [
      [depth, height], [depth, height],
      [width, depth], [width, depth],
      [width, height], [width, height],
    ];
    for (let face = 0; face < 6; face++) {
      for (let i = face * 4; i < face * 4 + 4; i++) {
        const u = (uv.getX(i) * sizes[face][0]) / unitsPerTile;
        const v = (uv.getY(i) * sizes[face][1]) / unitsPerTile;
        if (rotate) uv.setXY(i, v, u);
        else uv.setXY(i, u, v);
      }
    }
    return copyUv2(geometry);
  }

  // -------------------------------------------------------------- materials

  const textureLoader = new THREE.TextureLoader();

  function loadMap(file, isColor) {
    const texture = textureLoader.load("./images/pbr/" + file);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    if (isColor) texture.encoding = THREE.sRGBEncoding;
    return texture;
  }

  function pbrMaterial(name, options) {
    const arm = loadMap(name + "_arm.webp");
    return new THREE.MeshStandardMaterial(
      Object.assign(
        {
          map: loadMap(name + "_diff.webp", true),
          normalMap: loadMap(name + "_nor.webp"),
          aoMap: arm,
          roughnessMap: arm,
          metalnessMap: arm,
          roughness: 1,
          metalness: 1,
        },
        options
      )
    );
  }

  function emissiveMaterial(color, intensity) {
    return new THREE.MeshStandardMaterial({
      color: 0x000000,
      roughness: 0.4,
      emissive: color,
      emissiveIntensity: intensity,
    });
  }

  // Clear glass: what is behind it stays visible, with the reflections added on top.
  // Seen from a flat angle it reflects more and lets less through.
  function createWallGlass() {
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x8fc4c0, roughness: 0.06, metalness: 0, reflectivity: 0.6, envMapIntensity: 0.9,
      transparent: true, opacity: 0.07, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    glass.onBeforeCompile = function (shader) {
      const output = "gl_FragColor = vec4( outgoingLight, diffuseColor.a );";
      if (!shader.fragmentShader.includes(output)) console.warn("Wall glass: unexpected three.js shader");
      shader.fragmentShader = shader.fragmentShader.replace(
        output,
        `float flatness = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), 4.0);
        float cover = mix(diffuseColor.a, 0.4, flatness);
        vec3 mirrored = min(reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3(6.0));
        gl_FragColor = vec4((outgoingLight - reflectedLight.directSpecular - reflectedLight.indirectSpecular) * cover + mirrored, cover);`
      );
    };
    return glass;
  }

  let library = null;
  function materials() {
    if (library) return library;
    library = {
      wallGlass: createWallGlass(),
      wood: pbrMaterial("oak_wood_planks", { color: 0x86a4b4, roughness: 0.8, envMapIntensity: 0.45 }),
      metal: pbrMaterial("blue_metal_plate", { color: 0xd8dce4, metalness: 0.6, roughness: 0.8 }),
      stands: pbrMaterial("concrete_wall_008", { color: 0x3c424e, envMapIntensity: 0.3 }),
      trench: pbrMaterial("concrete_wall_008", { color: 0x4a4d55, side: THREE.BackSide }),
      darkMetal: new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.45, metalness: 0.8 }),
      chrome: new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.18, metalness: 1 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.82, metalness: 0 }),
      plastic: new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.55, metalness: 0.1 }),
      glass: new THREE.MeshPhysicalMaterial({
        color: 0x05070a, roughness: 0.05, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03,
      }),
      lamp: emissiveMaterial(0xfff1dc, 26),
      headlight: emissiveMaterial(0xdfeaff, 14),
      taillight: emissiveMaterial(0xff1a08, 7),
      exhaust: emissiveMaterial(0xff6a1a, 3),
      stripWhite: emissiveMaterial(0xa9ccff, 3.2),
    };
    return library;
  }

  // ------------------------------------------- pitch markings + water masks

  // World units covered by the mask texture, and its sharpness in pixels per unit
  const MASK_SIZE = { x: OUTER.x * 2 + 8, z: OUTER.z * 2 + 8 }, MASK_SCALE = 5.6;

  let waterAt = null;
  function createMasks() {
    // Water is smooth, so it is computed for every 4th pixel and interpolated
    const step = 4;
    const columns = Math.round((MASK_SIZE.x * MASK_SCALE) / step), rows = Math.round((MASK_SIZE.z * MASK_SCALE) / step);
    const width = columns * step, height = rows * step;
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.setTransform(width / MASK_SIZE.x, 0, 0, height / MASK_SIZE.z, width / 2, height / 2);
    ctx.strokeStyle = ctx.fillStyle = "#f00";
    ctx.lineWidth = 1.4;

    const lineX = HALF_X - 8, lineZ = HALF_Z - 6;
    const circle = (x, z, radius, fill) => {
      ctx.beginPath();
      ctx.arc(x, z, radius, 0, Math.PI * 2);
      if (fill) ctx.fill();
      else ctx.stroke();
    };
    const clipped = (x, z, w, h, draw) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, z, w, h);
      ctx.clip();
      draw();
      ctx.restore();
    };
    ctx.strokeRect(-lineX, -lineZ, lineX * 2, lineZ * 2);
    ctx.beginPath();
    ctx.moveTo(-lineX, 0);
    ctx.lineTo(lineX, 0);
    ctx.stroke();
    circle(0, 0, 40);
    circle(0, 0, 2, true);
    [-1, 1].forEach((side) => {
      // depth: how far a box reaches into the pitch
      const area = (halfWidth, depth) =>
        ctx.strokeRect(-halfWidth, side > 0 ? lineZ - depth : -lineZ, halfWidth * 2, depth);
      area(94, 56);
      area(70, 22);
      circle(0, side * (lineZ - 40), 1.7, true);
      clipped(-60, side > 0 ? 0 : -lineZ + 56, 120, lineZ - 56, () => circle(0, side * (lineZ - 40), 34));
      clipped(-lineX, -lineZ, lineX * 2, lineZ * 2, () => [-1, 1].forEach((end) => circle(end * lineX, side * lineZ, 9)));
    });

    const image = ctx.getImageData(0, 0, width, height);
    const data = image.data;
    const water = new Float32Array((columns + 1) * (rows + 1)), growth = new Float32Array(water.length);
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const x = (i / columns - 0.5) * MASK_SIZE.x;
        const z = (j / rows - 0.5) * MASK_SIZE.z;
        const onPitch = Math.abs(x) < HALF_X && Math.abs(z) < HALF_Z;
        // Turf is worn (so it holds more water) in the centre and at the goals
        const wear =
          Math.exp(-(x * x + z * z) / 1600) +
          Math.exp(-(x * x) / 1800 - Math.pow(Math.abs(z) - HALF_Z + 8, 2) / 260);
        const level = fbm(x * 0.035 + 40, z * 0.035 + 80, 5) + (onPitch ? wear * 0.07 : 0.07);
        water[j * (columns + 1) + i] = smoothstep(0.605, 0.67, level);
        growth[j * (columns + 1) + i] = noise2(x * 0.09 + 70, z * 0.09 + 70) * 0.6 + noise2(x * 0.4 + 170, z * 0.4 + 170) * 0.4;
      }
    }
    for (let y = 0; y < height; y++) {
      const fy = y / step, j = Math.floor(fy), ty = fy - j;
      for (let x = 0; x < width; x++) {
        const fx = x / step, i = Math.floor(fx), tx = fx - i;
        const a = j * (columns + 1) + i, below = a + columns + 1;
        const w0 = (1 - tx) * (1 - ty), w1 = tx * (1 - ty), w2 = (1 - tx) * ty, w3 = tx * ty;
        const at = (y * width + x) * 4;
        data[at + 1] = (water[a] * w0 + water[a + 1] * w1 + water[below] * w2 + water[below + 1] * w3) * 255;
        data[at + 2] = (growth[a] * w0 + growth[a + 1] * w1 + growth[below] * w2 + growth[below + 1] * w3) * 255;
      }
    }
    ctx.putImageData(image, 0, 0);

    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.anisotropy = 8;
    shared.markings.value = texture;
    // How wet the ground is at a place, 0 - 1
    waterAt = (x, z) =>
      water[Math.round((z / MASK_SIZE.z + 0.5) * rows) * (columns + 1) + Math.round((x / MASK_SIZE.x + 0.5) * columns)];
  }

  // GLSL shared by the turf and the grass blades, so that they always match
  const PITCH_GLSL = `
    uniform sampler2D uMasks;
    vec2 maskUv(vec2 xz) { return xz / vec2(${MASK_SIZE.x.toFixed(1)}, ${MASK_SIZE.z.toFixed(1)}) + 0.5; }
    uniform vec4 uPushers[4];
    // Soft shade where the ball and the cars touch the ground
    float contactShade(vec3 p) {
      float shade = 1.0;
      for (int i = 0; i < 4; i++) {
        float d = length(p.xz - uPushers[i].xz) / uPushers[i].w;
        float lift = max(0.0, uPushers[i].y - uPushers[i].w * 0.6 - 2.5);
        shade *= 1.0 - 0.72 * exp(-d * d * 2.2 - lift * 0.35);
      }
      return shade;
    }
    // -1 / +1 mowing stripes, 20 units wide
    float mowing(float z) { return smoothstep(-0.12, 0.12, sin(z * 0.15707963)) * 2.0 - 1.0; }
    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x),
                 mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
    }
  `;

  // ------------------------------------------------- 3. planar reflections

  // Adds puddles, a wet film and the mirrored scene to a PBR ground material
  function makeWetGround(material, options) {
    material.onBeforeCompile = function (shader) {
      shader.uniforms.uMasks = shared.markings;
      shader.uniforms.uReflection = shared.reflection;
      shader.uniforms.uReflectionMatrix = shared.reflectionMatrix;
      shader.uniforms.uPushers = shared.pushers;
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform mat4 uReflectionMatrix;
          varying vec3 vWorld;
          varying vec4 vReflectionUv;`
        )
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
          vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vReflectionUv = uReflectionMatrix * vec4(vWorld, 1.0);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          ${PITCH_GLSL}
          uniform sampler2D uReflection;
          uniform float uTime;
          varying vec3 vWorld;
          varying vec4 vReflectionUv;`
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          vec4 masks = texture2D(uMasks, maskUv(vWorld.xz));
          float puddle = masks.g;
          ${options.turf
            ? `float stripe = mowing(vWorld.z);
               float patches = masks.b;
               float luma = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
               diffuseColor.rgb = mix(vec3(0.045, 0.05, 0.018), vec3(0.075, 0.15, 0.03), patches) * (0.35 + luma * 3.2);
               diffuseColor.rgb *= 1.0 + stripe * 0.14;
               diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62), masks.r * 0.75);`
            : `puddle = max(puddle, 0.0);`}
          diffuseColor.rgb *= mix(1.0, 0.16, puddle);`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float wetness = max(puddle, ${options.film.toFixed(2)} * (0.6 + 0.4 * masks.b));
          roughnessFactor = mix(roughnessFactor, 0.06, puddle * puddle);
          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.55, wetness);`
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `float metalnessFactor = 0.0;`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          if (puddle > 0.0) {
            vec2 rippleA = vWorld.xz * 0.55 + vec2(uTime * 0.7, uTime * 0.45);
            vec2 rippleB = vWorld.xz * 1.3 - vec2(uTime * 0.6, -uTime * 0.8);
            vec2 ripple = vec2(vnoise(rippleA) + 0.5 * vnoise(rippleB),
                               vnoise(rippleA + 31.7) + 0.5 * vnoise(rippleB + 11.3)) - 0.75;
            vec3 flatNormal = normalize((viewMatrix * vec4(ripple.x * 0.035, 1.0, ripple.y * 0.035, 0.0)).xyz);
            // Flatten early, otherwise half-wet edges glitter
            normal = normalize(mix(normal, flatNormal, smoothstep(0.0, 0.3, puddle)));
          }`
        )
        // The ground mirrors the scene itself instead of the picture of the sky
        .replace("#include <lights_fragment_maps>", "")
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
          {
            float contact = contactShade(vWorld);
            reflectedLight.directDiffuse *= contact;
            reflectedLight.indirectDiffuse *= contact;
            vec3 worldNormal = inverseTransformDirection(normal, viewMatrix);
            vec2 uv = vReflectionUv.xy / vReflectionUv.w + worldNormal.xz * mix(0.05, 0.12, puddle);
            // Rough, merely damp ground reads a blurrier mip level than clear water
            vec3 mirrored = min(texture2D(uReflection, uv, mix(3.5, 0.3, puddle)).rgb, vec3(30.0));
            float fresnel = 0.04 + 0.96 * pow(1.0 - saturate(dot(geometry.normal, geometry.viewDir)), 5.0);
            float amount = mix(${options.filmReflect.toFixed(2)} * wetness, 1.0, puddle);
            reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular,
              mirrored * min(1.0, fresnel * 2.4 + 0.2), amount);
          }`
        );
    };
    return material;
  }

  // Renders the scene from below the ground plane, clipped at the plane
  function PlanarReflection(width, height) {
    const target = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      stencilBuffer: false,
    });
    const mirrorCamera = new THREE.PerspectiveCamera();
    const plane = new THREE.Plane();
    const clip = new THREE.Vector4();
    const q = new THREE.Vector4();
    const up = new THREE.Vector3(0, 1, 0);
    const point = new THREE.Vector3(0, GROUND_Y, 0);
    const look = new THREE.Vector3();

    shared.reflection.value = target.texture;

    this.target = target;
    this.setSize = (w, h) => target.setSize(w, h);
    this.render = function () {
      camera.updateMatrixWorld();
      mirrorCamera.position.copy(camera.position);
      mirrorCamera.position.y = 2 * GROUND_Y - camera.position.y;
      camera.getWorldDirection(look);
      look.y *= -1;
      mirrorCamera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      mirrorCamera.up.y *= -1;
      mirrorCamera.lookAt(look.add(mirrorCamera.position));
      mirrorCamera.updateMatrixWorld();
      mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);

      shared.reflectionMatrix.value
        .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
        .multiply(mirrorCamera.projectionMatrix)
        .multiply(mirrorCamera.matrixWorldInverse);

      // Oblique near plane (Lengyel), so nothing below the ground is mirrored
      plane.setFromNormalAndCoplanarPoint(up, point).applyMatrix4(mirrorCamera.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const e = mirrorCamera.projectionMatrix.elements;
      q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
      clip.multiplyScalar(2 / clip.dot(q));
      e[2] = clip.x;
      e[6] = clip.y;
      e[10] = clip.z + 1 - 0.003;
      e[14] = clip.w;

      // A target cannot be read while it is being drawn
      wetGrounds.forEach((mesh) => (mesh.visible = false));
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, mirrorCamera);
      wetGrounds.forEach((mesh) => (mesh.visible = true));
    };
  }
  const wetGrounds = [];

  // ---------------------------------------------------------------- stadium

  // The bowl follows a rounded rectangle around the pitch. `h` tells how far out a ring
  // is: 100 would touch the pitch. CORNER holds the middle points of the round corners.
  const CORNER_H = 115;
  const CORNER = { x: HALF_X + CORNER_H - 100, z: HALF_Z + CORNER_H - 100 };
  function ringPoints(h, cornerSteps) {
    const radius = h - CORNER_H;
    const points = [];
    let length = 0;
    for (let corner = 0; corner < 4; corner++) {
      const cx = corner === 0 || corner === 3 ? CORNER.x : -CORNER.x;
      const cz = corner < 2 ? CORNER.z : -CORNER.z;
      for (let i = 0; i <= cornerSteps; i++) {
        const angle = (corner + i / cornerSteps) * (Math.PI / 2);
        const nx = Math.cos(angle), nz = Math.sin(angle);
        const point = { x: cx + nx * radius, z: cz + nz * radius, nx, nz, length: 0 };
        if (points.length) {
          const last = points[points.length - 1];
          length += Math.hypot(point.x - last.x, point.z - last.z);
        }
        point.length = length;
        points.push(point);
      }
    }
    const first = points[0], last = points[points.length - 1];
    length += Math.hypot(first.x - last.x, first.z - last.z);
    points.push(Object.assign({}, first, { length }));
    return points;
  }

  // Strip between two rings; used for steps, parapets and LED boards
  function ringStrip(h0, y0, h1, y1, unitsPerTile, normal, vScale) {
    const a = ringPoints(h0, 10), b = ringPoints(h1, 10);
    const position = [], normals = [], uv = [];
    const width = vScale || Math.hypot(h1 - h0, y1 - y0) / unitsPerTile;
    const push = (p, y, v) => {
      position.push(p.x, y, p.z);
      normals.push(p.nx * normal[0], normal[1], p.nz * normal[0]);
      uv.push(p.length / unitsPerTile, v);
    };
    for (let i = 0; i < a.length - 1; i++) {
      push(a[i], y0, 0); push(b[i + 1], y1, width); push(a[i + 1], y0, 0);
      push(a[i], y0, 0); push(b[i], y1, width); push(b[i + 1], y1, width);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(position), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uv), 2));
    return copyUv2(geometry);
  }

  const FIRST_ROW = { h: 137, y: 13 };
  const ROW = { depth: 3.2, rise: 1.85 };

  function createStands() {
    const lib = materials();
    lib.stands.side = THREE.DoubleSide;
    const strips = [
      ringStrip(134, 0, 134, FIRST_ROW.y + 1.5, 24, [-1, 0]),
      ringStrip(134, FIRST_ROW.y + 1.5, 134.8, FIRST_ROW.y + 1.5, 24, [0, 1]),
      ringStrip(134.8, FIRST_ROW.y + 1.5, 134.8, FIRST_ROW.y, 24, [1, 0]),
      ringStrip(134.8, FIRST_ROW.y, FIRST_ROW.h, FIRST_ROW.y, 24, [0, 1]),
    ];
    for (let row = 0; row < SETTINGS.seatRows; row++) {
      const h = FIRST_ROW.h + row * ROW.depth;
      const y = FIRST_ROW.y + row * ROW.rise;
      strips.push(ringStrip(h, y, h + ROW.depth, y, 24, [0, 1]));
      strips.push(ringStrip(h + ROW.depth, y, h + ROW.depth, y + ROW.rise, 24, [-1, 0]));
    }
    scene.add(new THREE.Mesh(mergeGeometries(strips), lib.stands));
    createSeatsAndCrowd();
    createLedBoards();
    createSurroundings();
  }

  // Dark land around the stadium that fades into the haze, so it does not float in the sky
  function createSurroundings() {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, 1000, 0, Math.PI * 2, false);
    const x = OUTER.x - 2, z = OUTER.z - 2;
    shape.holes.push(new THREE.Path([[-x, -z], [-x, z], [x, z], [x, -z]].map((p) => new THREE.Vector2(...p))));
    const geometry = new THREE.ShapeBufferGeometry(shape, 32);
    const land = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec2 vPlace;
          void main() {
            vPlace = position.xy;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying vec2 vPlace;
          void main() {
            float away = length(max(abs(vPlace) - vec2(${OUTER.x.toFixed(1)}, ${OUTER.z.toFixed(1)}), 0.0));
            float fade = 1.0 - smoothstep(330.0, 620.0, away);
            gl_FragColor = vec4(0.010, 0.014, 0.024, fade);
          }`,
      })
    );
    land.rotation.x = -Math.PI / 2;
    land.renderOrder = -5;
    scene.add(land);
  }

  // Calls back for every seat position in the bowl, leaving gaps for aisles
  function forEachSeat(callback) {
    const spacing = 2.3, aisleEvery = 36, aisleWidth = 4.2;
    for (let row = 0; row < SETTINGS.seatRows; row++) {
      const h = FIRST_ROW.h + row * ROW.depth + 1.9;
      const y = FIRST_ROW.y + row * ROW.rise;
      const radius = h - CORNER_H;
      for (let side = 0; side < 4; side++) {
        const angle = (side * Math.PI) / 2;
        const cos = Math.round(Math.cos(angle)), sin = Math.round(Math.sin(angle));
        const [out, along] = side % 2 ? [CORNER.z + radius, CORNER.x] : [CORNER.x + radius, CORNER.z];
        for (let t = -along + 1.2; t < along; t += spacing) {
          if ((t + along + aisleEvery / 2) % aisleEvery < aisleWidth) continue;
          callback(cos * out - sin * t, y, sin * out + cos * t, angle);
        }
        const steps = Math.floor((radius * Math.PI) / 2 / spacing);
        const cx = (cos - sin) * CORNER.x, cz = (sin + cos) * CORNER.z;
        for (let i = 1; i < steps; i++) {
          const f = i / steps;
          if (Math.abs(f - 0.5) * steps * spacing < aisleWidth / 2) continue;
          const a = angle + (f * Math.PI) / 2;
          callback(cx + Math.cos(a) * radius, y, cz + Math.sin(a) * radius, a);
        }
      }
    }
  }

  function tagPart(geometry, part) {
    geometry.deleteAttribute("uv");
    const values = new Float32Array(geometry.attributes.position.count).fill(part);
    geometry.setAttribute("part", new THREE.BufferAttribute(values, 1));
    return geometry;
  }

  // The floodlights point at the pitch. The stands only get the light that
  // bounces off it, which fades towards the upper rows.
  function useSpillLight(shader) {
    shader.uniforms.uStadium = shared.stadium;
    shader.vertexShader = "uniform float uStadium;\n" + shader.vertexShader.replace(
      "#include <lights_lambert_vertex>",
      `vec3 seatPosition = (instanceMatrix * vec4(transformed, 1.0)).xyz;
      vec3 seatNormal = normalize(mat3(instanceMatrix) * objectNormal);
      vec3 toPitch = vec3(clamp(seatPosition.x, -${(HALF_X - 40).toFixed(1)}, ${(HALF_X - 40).toFixed(1)}), 16.0, clamp(seatPosition.z, -${(HALF_Z - 40).toFixed(1)}, ${(HALF_Z - 40).toFixed(1)})) - seatPosition;
      float pitchDistance = length(toPitch);
      float spill = saturate(dot(seatNormal, toPitch / pitchDistance) * 0.85 + 0.15);
      vLightFront = vec3(0.0);
      vIndirectFront = vec3(1.0, 0.93, 0.8) * spill * 26000.0 / (pitchDistance * pitchDistance);
      vIndirectFront += vec3(0.16, 0.21, 0.34) * (0.6 + 0.4 * seatNormal.y) * 3.0;
      vIndirectFront *= uStadium;`
    );
  }

  let paintCrowd = null;
  function createSeatsAndCrowd() {
    // Split into sectors, so that the ones behind the camera are not drawn
    const SECTORS = 12;
    const sectorOf = ([x, , z]) => Math.floor((Math.atan2(z, x) / (Math.PI * 2) + 1) * SECTORS) % SECTORS;
    const bySector = (list) => {
      list.sort((a, b) => sectorOf(a) - sectorOf(b));
      const parts = [];
      list.forEach((place, i) => {
        const last = parts[parts.length - 1];
        if (last && last.sector === sectorOf(place)) last.count++;
        else parts.push({ sector: sectorOf(place), start: i, count: 1 });
      });
      parts.forEach((part) => {
        const points = list.slice(part.start, part.start + part.count).map(([x, y, z]) => new THREE.Vector3(x, y + 3, z));
        part.bounds = new THREE.Sphere().setFromPoints(points);
        part.bounds.radius += 6;
      });
      return parts;
    };
    // Shares the shape, but has bounds of its own
    const sectorGeometry = (geometry, bounds) => {
      const copy = new THREE.BufferGeometry();
      Object.keys(geometry.attributes).forEach((name) => copy.setAttribute(name, geometry.attributes[name]));
      if (geometry.index) copy.setIndex(geometry.index);
      copy.boundingSphere = bounds;
      return copy;
    };
    const addToStands = (mesh) => {
      mesh.layers.set(LAYER_MAIN_ONLY);
      scene.add(mesh);
    };
    const seats = [];
    forEachSeat((x, y, z, angle) => seats.push([x, y, z, angle]));
    const seatSectors = bySector(seats);

    // Local +x points away from the pitch
    const seatGeometry = mergeGeometries([
      new THREE.BoxBufferGeometry(1.5, 0.25, 1.8).translate(0, 1.5, 0),
      new THREE.BoxBufferGeometry(0.25, 1.7, 1.8).translate(0.8, 2.3, 0),
    ].map((g) => { g.deleteAttribute("uv"); return g; }));
    const seatMaterial = new THREE.MeshLambertMaterial({ color: 0x0b1626 });
    seatMaterial.onBeforeCompile = useSpillLight;

    // Seated spectator: legs, torso, arms, head, hair
    const personGeometry = mergeGeometries([
      tagPart(new THREE.BoxBufferGeometry(1.5, 0.55, 1.1).translate(-0.45, 1.9, 0), 2),
      tagPart(new THREE.BoxBufferGeometry(0.5, 1.7, 1.0).translate(-1.1, 0.95, 0), 2),
      tagPart(new THREE.CylinderBufferGeometry(0.72, 0.55, 2.3, 6).scale(0.72, 1, 1).translate(0.25, 3.1, 0), 0),
      tagPart(new THREE.BoxBufferGeometry(0.4, 1.7, 0.36).rotateZ(-0.5).translate(-0.1, 3.0, 0.88), 0),
      tagPart(new THREE.BoxBufferGeometry(0.4, 1.7, 0.36).rotateZ(-0.5).translate(-0.1, 3.0, -0.88), 0),
      tagPart(new THREE.SphereBufferGeometry(0.52, 6, 5).scale(0.95, 1.15, 0.9).translate(0.1, 4.85, 0), 1),
      tagPart(new THREE.SphereBufferGeometry(0.56, 6, 3, 0, Math.PI * 2, 0, 1.7).scale(0.95, 0.9, 0.95).translate(0.24, 5.1, 0), 3),
    ]);

    // Only the sides that face the pitch
    const simpleSeat = mergeGeometries([
      new THREE.PlaneBufferGeometry(1.8, 1.7).rotateY(-Math.PI / 2).translate(0.67, 2.3, 0),
      new THREE.PlaneBufferGeometry(1.5, 1.8).rotateX(-Math.PI / 2).translate(0, 1.63, 0),
      new THREE.PlaneBufferGeometry(1.8, 0.25).rotateY(-Math.PI / 2).translate(-0.75, 1.5, 0),
    ].map((g) => { g.deleteAttribute("uv"); return g; }));

    // For the match cameras, where a person is about 10 pixels tall. Without the
    // faces that nobody can see: below, against the seat, and those without any area.
    const onlyVisible = (geometry) => {
      const { normal, position } = geometry.attributes, index = Array.from(geometry.index.array), kept = [];
      const corner = (i) => new THREE.Vector3().fromBufferAttribute(position, i);
      for (let i = 0; i < index.length; i += 3) {
        const face = index.slice(i, i + 3), hidden = normal.getY(face[0]) < -0.9 || normal.getX(face[0]) > 0.99;
        if (!hidden && new THREE.Triangle(...face.map(corner)).getArea() > 1e-6) kept.push(...face);
      }
      geometry.setIndex(kept);
      return geometry;
    };
    const simplePerson = mergeGeometries([
      tagPart(onlyVisible(new THREE.BoxBufferGeometry(1.7, 1.5, 1.1)).translate(-0.55, 1.45, 0), 2),
      tagPart(new THREE.CylinderBufferGeometry(0.85, 0.7, 2.3, 4, 1, true).rotateY(Math.PI / 4).scale(0.8, 1, 1.3).translate(0.2, 3.1, 0), 0),
      tagPart(new THREE.CylinderBufferGeometry(0.66, 0.5, 1.1, 4, 1, true).rotateY(Math.PI / 4).translate(0.1, 4.78, 0), 1),
      tagPart(onlyVisible(new THREE.ConeBufferGeometry(0.84, 0.65, 4, 1, true).rotateY(Math.PI / 4)).translate(0.16, 5.55, 0), 3),
    ]);

    const dummy = new THREE.Object3D();
    const people = [];
    seatSectors.forEach(({ start, count, bounds }) => {
      const [close, far] = [seatGeometry, simpleSeat].map((geometry) => sectorGeometry(geometry, bounds));
      const mesh = new THREE.InstancedMesh(close, seatMaterial, count);
      detailed.push({ mesh, close, far });
      for (let i = 0; i < count; i++) {
        const [x, y, z, angle] = seats[start + i];
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, -angle, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      addToStands(mesh);
    });
    seats.forEach(([x, y, z, angle]) => {
      // People sit in groups, not evenly spread out
      const fill = SETTINGS.crowdFill + (fbm(x * 0.05 + 9, z * 0.05 + y * 0.09, 3) - 0.5) * 1.1;
      if (random() < fill) people.push([x, y, z, angle]);
    });

    const shirt = new Float32Array(people.length * 3);
    const skin = new Float32Array(people.length * 3);
    const seed = new Float32Array(people.length);
    const crowdMaterial = new THREE.MeshLambertMaterial();
    const matrices = new Float32Array(people.length * 16);
    const crowdSectors = bySector(people);
    const neutral = [0x1b1d22, 0x2b3444, 0x8d9096, 0xc8c6c0, 0x3a2f2a, 0x20382c, 0x4a1f24, 0x5b6675];
    const skins = [0xf0c8a8, 0xd9a47c, 0xb97f56, 0x8a5a3a, 0x5b3a26, 0xe3b48f];
    const color = new THREE.Color(), grey = new THREE.Color(0.12, 0.12, 0.13);
    const clothes = people.map(() => ({}));
    people.forEach(([x, y, z, angle], i) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, -angle + (random() - 0.5) * 0.7, 0);
      const size = 0.88 + random() * 0.2;
      dummy.scale.set(size, size, size);
      dummy.updateMatrix();
      dummy.matrix.toArray(matrices, i * 16);
      // Supporters sit behind the goal of their team
      const loyalty = Math.min(0.5, 0.06 + Math.abs(z) / (HALF_Z * 4.2));
      if (random() < loyalty) clothes[i].player = z > 0 ? 0 : 1;
      else clothes[i].neutral = neutral[Math.floor(random() * neutral.length)];
      clothes[i].fade = 0.15 + random() * 0.3;
      clothes[i].brightness = 0.25 + random() * 0.5;
      color.setHex(skins[Math.floor(random() * skins.length)]).convertSRGBToLinear().multiplyScalar(0.7).toArray(skin, i * 3);
      seed[i] = random();
    });
    const shirts = [];
    crowdSectors.forEach(({ start, count, bounds }) => {
      const part = (values, size) =>
        new THREE.InstancedBufferAttribute(values.subarray(start * size, (start + count) * size), size);
      const attributes = { shirt: part(shirt, 3), skin: part(skin, 3), seed: part(seed, 1) };
      shirts.push(attributes.shirt);
      const [close, far] = [personGeometry, simplePerson].map((geometry) => {
        const copy = sectorGeometry(geometry, bounds);
        Object.keys(attributes).forEach((name) => copy.setAttribute(name, attributes[name]));
        return copy;
      });
      const mesh = new THREE.InstancedMesh(close, crowdMaterial, count);
      mesh.instanceMatrix = part(matrices, 16);
      detailed.push({ mesh, close, far });
      addToStands(mesh);
    });
    paintCrowd = function () {
      clothes.forEach(({ player, neutral, fade, brightness }, i) => {
        color.set(player === undefined ? neutral : teams[player].paint.color);
        color.convertSRGBToLinear().lerp(grey, fade).multiplyScalar(brightness).toArray(shirt, i * 3);
      });
      shirts.forEach((attribute) => (attribute.needsUpdate = true));
    };
    paintCrowd();

    crowdMaterial.onBeforeCompile = function (shader) {
      useSpillLight(shader);
      shader.uniforms.uExcitement = excitement;
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float uTime, uExcitement;
          attribute float part;
          attribute vec3 shirt;
          attribute vec3 skin;
          attribute float seed;
          varying vec3 vPersonColor;`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float upper = smoothstep(1.8, 5.0, position.y);
          float mood = step(0.72 - uExcitement * 0.6, seed);
          float jump = abs(sin(uTime * (3.0 + seed * 2.0) + seed * 40.0));
          transformed.y += mood * jump * (upper * 0.35 + uExcitement * 1.3);
          transformed.z += upper * sin(uTime * (0.6 + seed) + seed * 60.0) * 0.16;
          vec3 trousers = mix(vec3(0.012, 0.016, 0.03), vec3(0.06, 0.05, 0.045), fract(seed * 7.0));
          vec3 hair = mix(vec3(0.01, 0.008, 0.006), vec3(0.16, 0.09, 0.04), pow(fract(seed * 13.0), 4.0));
          vPersonColor = part < 0.5 ? shirt : part < 1.5 ? skin : part < 2.5 ? trousers : hair;
          // Cheap ambient occlusion: legs sit in the shade of the row in front
          vPersonColor *= mix(0.35, 1.0, smoothstep(0.5, 3.6, position.y));`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vPersonColor;")
        .replace("#include <color_fragment>", "diffuseColor.rgb *= vPersonColor;");
    };

    createCameraFlashes(people);
    stats.seats = seats.length;
    stats.people = people.length;
  }

  // Phones and camera flashes in the crowd
  function createCameraFlashes(people) {
    const count = LOW ? 120 : 320;
    const position = new Float32Array(count * 3), seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const [x, y, z, angle] = people[Math.floor(random() * people.length)];
      position.set([x - Math.cos(angle) * 1.4, y + 4.3, z - Math.sin(angle) * 1.4], i * 3);
      seed[i] = random();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
    const points = new THREE.Points(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: { uTime: time, uScale: flashScale, uExcitement: excitement },
        vertexShader: `
          uniform float uTime, uScale, uExcitement;
          attribute float seed;
          varying float vGlow;
          void main() {
            float phone = step(0.55, seed) * (0.9 + 0.3 * sin(uTime * 2.0 + seed * 90.0));
            float flash = pow(max(0.0, sin(uTime * (0.5 + seed) + seed * 200.0)), 180.0) * 9.0;
            flash += pow(max(0.0, sin(uTime * (5.0 + seed * 4.0) + seed * 90.0)), 60.0) * 9.0 * uExcitement;
            vGlow = phone * 1.3 + flash;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = max(1.0, uScale * 0.75 / -mv.z);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          varying float vGlow;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            if (d > 1.0 || vGlow < 0.05) discard;
            gl_FragColor = vec4(vec3(0.75, 0.88, 1.0) * vGlow * (1.0 - d * d), 1.0);
          }`,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
      })
    );
    points.layers.set(LAYER_MAIN_ONLY);
    points.frustumCulled = false;
    scene.add(points);
  }
  const flashScale = { value: 1000 };

  let drawBoards = null;
  const boardText = { names: ["Yellow", "Red"], goals: 5 };
  // Text, background and text colour of every panel
  function matchBoards() {
    const { names, goals } = boardText;
    const [first, second] = teams.map(({ paint }, player) => [names[player], paint.solid, paint.ink]);
    return [
      ["FENDERKICK", "#04102e", "#ffffff"],
      first,
      ["VS", "#05060a", "#ffffff"],
      second,
      ["CAR FOOTBALL", "#063a5c", "#bff0ff"],
      ["FIRST TO " + goals, "#05060a", "#ffd23c"],
    ];
  }
  function setBoards(names, goals) {
    Object.assign(boardText, { names, goals });
    drawBoards(matchBoards());
  }

  // The crowd jumps, cameras flash and the boards show the team's colour
  // side: the goal line where its show takes place, 1 (z+) or -1. Without it only the
  // crowd reacts.
  function celebrate(player, side) {
    excitement.value = 1;
    if (side) startParty(teams[player], side);
    const { solid, ink } = teams[player].paint;
    drawBoards(Array.from({ length: 6 }, () => ["GOAL!", solid, ink]));
  }

  // Animated LED perimeter boards
  function createLedBoards() {
    const canvas = makeCanvas(2048, 64);
    const ctx = canvas.getContext("2d");
    const texture = new THREE.CanvasTexture(canvas);
    // panels: [text, background, text colour]
    drawBoards = function (panels) {
      const width = canvas.width / panels.length;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "900 44px Arial, sans-serif";
      panels.forEach(([text, background, foreground], i) => {
        ctx.fillStyle = background;
        ctx.fillRect(i * width, 0, width + 1, 64);
        ctx.fillStyle = foreground;
        ctx.fillText(text.toUpperCase(), (i + 0.5) * width, 34, width - 24);
      });
      // LED pixel grid
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      for (let y = 0; y < 64; y += 4) ctx.fillRect(0, y, canvas.width, 1);
      for (let x = 0; x < canvas.width; x += 4) ctx.fillRect(x, 0, 1, 64);
      texture.needsUpdate = true;
    };
    drawBoards(matchBoards());

    texture.wrapS = THREE.RepeatWrapping;
    texture.encoding = THREE.sRGBEncoding;
    texture.anisotropy = 8;
    const total = ringPoints(133.7, 10).pop().length;
    texture.repeat.set(Math.round(total / 176) / (total / 176), 1);
    const board = new THREE.Mesh(
      ringStrip(133.7, 6.5, 133.7, 13, 176, [-1, 0], 1),
      new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide })
    );
    board.material.color.setScalar(2.1);
    scene.add(board);
    animated.push((t) => (texture.offset.x = (t * 0.012) % 1));
  }

  // ----------------------------------------------------------------- ground

  function createGround() {
    createMasks();
    const turfMaterial = makeWetGround(
      pbrMaterial("leafy_grass", { normalScale: new THREE.Vector2(1.3, 1.3), envMapIntensity: 0 }),
      { turf: true, film: 0.25, filmReflect: 0.12 }
    );
    const turfGeometry = new THREE.PlaneBufferGeometry(HALF_X * 2, HALF_Z * 2);
    const uv = turfGeometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * HALF_X * 0.09, uv.getY(i) * HALF_Z * 0.09);
    const turf = new THREE.Mesh(copyUv2(turfGeometry), turfMaterial);
    turf.rotation.x = -Math.PI / 2;
    turf.position.y = GROUND_Y;

    // Asphalt around the pitch, with a trench behind each goal
    const path = (points) => points.map(([x, z]) => new THREE.Vector2(x, z));
    const { x: ox, z: oz } = OUTER, t = ARENA.goalHalf - 2, ex = HALF_X, ez = HALF_Z, b = TRENCH_END;
    const shape = new THREE.Shape(path([[-ox, -oz], [ox, -oz], [ox, oz], [-ox, oz]]));
    shape.holes.push(new THREE.Path(path([
      [-ex, -ez], [-t, -ez], [-t, -b], [t, -b], [t, -ez], [ex, -ez],
      [ex, ez], [t, ez], [t, b], [-t, b], [-t, ez], [-ex, ez],
    ])));
    const apronGeometry = new THREE.ShapeBufferGeometry(shape);
    const apronUv = apronGeometry.attributes.uv;
    for (let i = 0; i < apronUv.count; i++) apronUv.setXY(i, apronUv.getX(i) / 38, apronUv.getY(i) / 38);
    const apron = new THREE.Mesh(
      copyUv2(apronGeometry),
      makeWetGround(pbrMaterial("asphalt_02", { color: 0xb4b8c4, envMapIntensity: 0 }), {
        turf: false, film: 0.75, filmReflect: 0.9,
      })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = GROUND_Y;

    [turf, apron].forEach((mesh) => {
      mesh.receiveShadow = true;
      mesh.renderOrder = 1; // after what stands on it, which saves work for hidden pixels
      wetGrounds.push(mesh);
      scene.add(mesh);
    });
    createGrass();
  }

  // ------------------------------------------- 1. procedural instancing

  let thinGrass;
  function createGrass() {
    // One clump is a handful of bent, tapered blades. From far away a blade is thinner
    // than a pixel, so fewer and wider ones with a single triangle give the same lawn.
    const createClump = (blades, wide, simple) => {
      const position = [], normal = [], along = [], index = [];
      for (let i = 0; i < blades; i++) {
        const angle = (i / blades) * Math.PI * 2 + random();
        const distance = 0.12 + random() * 0.55;
        const x = Math.cos(angle * 2.3) * distance, z = Math.sin(angle * 2.3) * distance;
        const height = 0.75 + random() * 0.55, width = (0.1 + random() * 0.05) * wide;
        const dx = Math.cos(angle), dz = Math.sin(angle);
        const bend = 0.2 + random() * 0.35;
        const at = (h, side) => [
          x + dx * width * side * (1 - h * 0.8) - dz * bend * h * h,
          height * h,
          z + dz * width * side * (1 - h * 0.8) + dx * bend * h * h,
        ];
        const corners = simple ? [[0, -1], [0, 1], [1, 0]] : [[0, -1], [0, 1], [0.55, 1], [0.55, -1], [1, 0]];
        const faces = simple ? [0, 1, 2] : [0, 1, 2, 0, 2, 3, 3, 2, 4];
        index.push(...faces.map((corner) => i * corners.length + corner));
        corners.forEach(([h, side]) => {
          position.push(...at(h, side));
          const n = new THREE.Vector3(-dz * 0.45, 1, dx * 0.45).normalize();
          normal.push(n.x, n.y, n.z);
          along.push(h);
        });
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(position), 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normal), 3));
      geometry.setIndex(index);
      geometry.setAttribute("along", new THREE.BufferAttribute(new Float32Array(along), 1));
      return geometry;
    };
    const blades = 7;
    const geometry = createClump(blades, 1, false);

    const count = SETTINGS.grassClumps;
    let planted = 0;
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    detailed.push({ mesh, close: geometry, far: createClump(3, 2.8, true) });
    const dummy = new THREE.Object3D();
    // Jittered grid: random looking, but without bald spots
    const w = HALF_X * 2 - 3, d = HALF_Z * 2 - 3;
    const columns = Math.round(Math.sqrt((count * w) / d)), rows = Math.floor(count / columns);
    // In mixed order, so that drawing only the first part of the list thins out the
    // whole pitch evenly
    const order = Uint32Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1, seed = 7; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const other = Math.floor((seed / 4294967296) * (i + 1));
      [order[i], order[other]] = [order[other], order[i]];
    }
    for (const i of order) {
      dummy.position.set(
        ((i % columns) + random()) * (w / columns) - w / 2,
        GROUND_Y,
        ((Math.floor(i / columns) % rows) + random()) * (d / rows) - d / 2
      );
      dummy.rotation.y = random() * Math.PI * 2;
      const size = 0.75 + random() * 0.5;
      dummy.scale.set(size, size * (0.8 + random() * 0.4), size);
      if (waterAt(dummy.position.x, dummy.position.z) > 0.62) continue; // under water
      dummy.updateMatrix();
      mesh.setMatrixAt(planted++, dummy.matrix);
    }
    mesh.count = planted;
    thinGrass = (share) => {
      mesh.count = Math.round(planted * share);
      shared.grassWidth.value = Math.pow(share, -0.7);
    };

    material.onBeforeCompile = function (shader) {
      shader.uniforms.uMasks = shared.markings;
      shader.uniforms.uTime = time;
      shader.uniforms.uPushers = shared.pushers;
      shader.uniforms.uShade = shared.shade;
      shader.uniforms.uWidth = shared.grassWidth;
      Object.assign(shader.uniforms, lampUniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          ${PITCH_GLSL}
          uniform float uTime, uWidth;
          uniform sampler2D uShade;
          uniform vec3 uLightPosition[4], uLightDirection[4], uLightColor[4];
          uniform vec3 uBeamPosition[2], uBeamDirection[2];
          // Blades are about a pixel wide, so lighting them per vertex is enough
          vec3 floodlight(int i, vec3 p, vec3 n, vec3 view) {
            vec3 toLight = uLightPosition[i] - p;
            float d = length(toLight);
            toLight /= d;
            float cone = smoothstep(${Math.cos(0.98).toFixed(4)}, ${Math.cos(0.98 * 0.45).toFixed(4)}, -dot(toLight, uLightDirection[i]));
            if (cone == 0.0) return vec3(0.0);
            float wrap = saturate(dot(n, toLight) * 0.8 + 0.2);
            float shine = pow(saturate(dot(n, normalize(toLight + view))), 24.0) * 0.45;
            return uLightColor[i] * cone * pow(d, -1.35) * (wrap + shine) * 0.3183;
          }
          attribute float along;
          varying vec3 vBlade;`
        )
        .replace(
          "#include <project_vertex>",
          `vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
          gl_Position = projectionMatrix * mvPosition;`
        )
        .replace(
          "#include <begin_vertex>",
          `// Work in world space, so that wind and wheels push every blade the same way
          vec3 root = instanceMatrix[3].xyz;
          vec3 transformed = (instanceMatrix * vec4(position, 1.0)).xyz;
          transformed.xz = root.xz + (transformed.xz - root.xz) * uWidth;
          vec4 masks = texture2D(uMasks, maskUv(root.xz));
          float stripe = mowing(root.z);
          float bendAmount = along * along;

          // Mower direction, then gusts of wind travelling over the pitch
          transformed.x += stripe * 0.32 * bendAmount;
          float gust = vnoise(root.xz * 0.045 + vec2(uTime * 0.9, uTime * 0.35));
          float flutter = sin(uTime * 5.0 + root.x * 1.7 + root.z * 2.3);
          transformed.xz += vec2(0.42, 0.18) * bendAmount * (gust * 0.9 + flutter * 0.08);

          // Cars and the ball flatten the grass (w = radius)
          for (int i = 0; i < 4; i++) {
            vec2 away = root.xz - uPushers[i].xz;
            float reach = 1.0 - smoothstep(uPushers[i].w * 0.6, uPushers[i].w, length(away));
            reach *= step(uPushers[i].y, uPushers[i].w + 2.0);
            transformed.xz += normalize(away + 0.001) * reach * bendAmount * 0.8;
            transformed.y = mix(transformed.y, root.y, reach * 0.65);
          }
          // Drowned in puddles
          transformed.y = mix(transformed.y, root.y - 0.4, smoothstep(0.15, 0.6, masks.g));

          float patches = masks.b;
          float tint = hash12(root.xz * 3.7);
          vec3 tip = mix(vec3(0.15, 0.25, 0.045), vec3(0.085, 0.235, 0.04), patches);
          tip = mix(tip, vec3(0.32, 0.28, 0.1), step(0.94, tint) * 0.7);
          tip *= (0.8 + 0.4 * tint) * (1.0 + stripe * 0.2);
          vBlade = mix(tip * 0.16, tip, smoothstep(0.0, 0.85, along));
          vBlade = mix(vBlade, vec3(0.75) * (0.4 + 0.6 * along), smoothstep(0.25, 0.7, masks.r) * 0.85);

          vec3 bladeNormal = normalize(mat3(instanceMatrix) * normal);
          bladeNormal = normalize(bladeNormal + vec3(stripe * 0.12, 0.0, 0.0));
          vec3 view = normalize(cameraPosition - transformed);
          vec4 shade = texture2D(uShade, root.xz / vec2(${(HALF_X * 2).toFixed(1)}, ${(HALF_Z * 2).toFixed(1)}) + 0.5);
          vec3 light = vec3(0.05, 0.07, 0.11);
          light += floodlight(0, transformed, bladeNormal, view) * shade.r;
          light += floodlight(1, transformed, bladeNormal, view) * shade.g;
          light += floodlight(2, transformed, bladeNormal, view) * shade.b;
          light += floodlight(3, transformed, bladeNormal, view) * shade.a;
          for (int i = 0; i < 2; i++) {
            vec3 fromBeam = transformed - uBeamPosition[i];
            float d = length(fromBeam);
            float cone = smoothstep(0.878, 0.995, dot(fromBeam / d, uBeamDirection[i]));
            light += vec3(0.86, 0.91, 1.0) * cone * 34.0 * pow(max(d, 2.0), -1.35) * saturate(1.0 - d / 90.0);
          }
          vBlade *= light * contactShade(root);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vBlade;")
        .replace("#include <color_fragment>", "diffuseColor.rgb = vBlade;");
    };
    mesh.frustumCulled = false;
    mesh.layers.set(LAYER_MAIN_ONLY);
    scene.add(mesh);
    stats.grassBlades = planted * blades;
  }

  // ------------------------------------------------------- walls and goals

  // Hides a physics box and puts a textured one in its place
  function dressBox(collider, kind) {
    const lib = materials();
    const { width, height, depth } = collider.geometry.parameters;
    const tile = { wood: 16, metal: 22 }[kind];
    const upright = kind === "wood" && height > width;
    const visual = new THREE.Mesh(texturedBox(width, height, depth, tile, upright), lib[kind]);
    visual.castShadow = visual.receiveShadow = true;
    hideCollider(collider);
    collider.add(visual);
  }

  // Puts glass panes in a steel frame in the place of a physics box
  function dressGlassWall(collider) {
    const lib = materials();
    const { width, height, depth } = collider.geometry.parameters;
    const { x, z } = collider.position;
    const alongZ = depth > width, length = Math.max(width, depth);
    const outward = Math.sign(alongZ ? x : z);
    // along: position along the wall, across: distance from its middle, outwards
    const add = (material, size, along, y, across) => {
      const [w, h, d] = size;
      const mesh = new THREE.Mesh(new THREE.BoxBufferGeometry(alongZ ? d : w, h, alongZ ? w : d), material);
      mesh.position.set(alongZ ? across * outward : along, y, alongZ ? along : across * outward);
      collider.add(mesh);
      return mesh;
    };
    // The pane is flush with the side that the ball bounces off
    const pane = add(lib.wallGlass, [length, height, 0.4], 0, 0, -0.8);
    pane.layers.set(LAYER_MAIN_ONLY); // not in the depth pass, or it would hide what is behind it
    const frame = [
      add(lib.darkMetal, [length, 1.0, 1.6], 0, 0.5 - height / 2, 0.1),
      add(lib.darkMetal, [length, 0.4, 1.0], 0, height / 2 - 0.2, -0.4),
    ];
    const panes = Math.round(length / 20);
    for (let i = 0; i <= panes; i++) {
      frame.push(add(lib.darkMetal, [0.5, height, 0.9], (i / panes - 0.5) * (length - 0.5), 0, 0));
    }
    frame.forEach((mesh) => (mesh.castShadow = mesh.receiveShadow = true));
    joinParts(collider);
    hideCollider(collider);
  }

  function hideCollider(collider) {
    collider.layers.set(LAYER_HIDDEN);
    collider.castShadow = collider.receiveShadow = false;
  }

  function dressLevel(ground) {
    Object.keys(ground).forEach((name) => {
      const mesh = ground[name];
      if (name === "plane") return hideCollider(mesh);
      const number = Number(name.split("_")[2] || 0);
      const isGoal = /north|south/.test(name) && number > 2;
      const isPole = /east|west/.test(name) && number > 0;
      if (isGoal || isPole) dressBox(mesh, isGoal ? "wood" : "metal");
      else dressGlassWall(mesh);
    });
    createGround();
    createStands();
    createGoalDetails();
  }

  function addStrip(width, height, depth, x, y, z, material) {
    const strip = new THREE.Mesh(new THREE.BoxBufferGeometry(width, height, depth), material);
    strip.position.set(x, y, z);
    scene.add(strip);
  }

  // Light strips of the goals at z+ and z-, in the colour of the player who defends them
  const goalStrips = [emissiveMaterial(0xffffff, 5), emissiveMaterial(0xffffff, 5)];
  let goalOwners = [0, 1], goalWarning = false;
  function paintGoals() {
    goalStrips.forEach((strip, goal) => {
      const { glow } = teams[goalOwners[goal]].paint;
      strip.emissive.setHex(glow[0]);
      strip.emissiveIntensity = glow[1];
    });
  }
  function setGoalOwners(owners) {
    if (owners[0] === goalOwners[0]) return;
    goalOwners = owners;
    paintGoals();
  }
  // Blinks while the goals are about to change back
  function warnGoals(on) {
    goalWarning = on;
  }
  animated.push((now) => {
    const blink = goalWarning && now % 0.4 < 0.2 ? 0.1 : 1;
    goalStrips.forEach((strip, goal) => (strip.emissiveIntensity = teams[goalOwners[goal]].paint.glow[1] * blink));
  });

  function createGoalDetails() {
    const lib = materials();
    paintGoals();
    // LED edge along the top of the side walls
    [-1, 1].forEach((side) => addStrip(0.5, 0.5, HALF_Z * 2 - 4, side * (HALF_X - 2.2), ARENA.wallHeight + 0.6, 0, lib.stripWhite));

    const netTexture = createNetTexture();
    [-1, 1].forEach((side) => {
      const strip = goalStrips[side > 0 ? 0 : 1];
      const lineZ = side * (HALF_Z - 1.8), inner = ARENA.goalHalf - 2.8;
      addStrip(inner * 2, 0.6, 0.6, 0, 37.2, lineZ, strip);
      [-inner, inner].forEach((x) => addStrip(0.6, 36, 0.6, x, 19, lineZ, strip));

      // Trench that swallows the ball after a goal
      const depth = ARENA.trench, edge = ARENA.goalHalf - 3;
      const trench = new THREE.Mesh(texturedBox(edge * 2 + 2, 16, depth, 26), lib.trench);
      trench.position.set(0, GROUND_Y - 8, side * (HALF_Z + depth / 2));
      scene.add(trench);
      addStrip(edge * 2 + 1, 0.4, 0.4, 0, -4, side * (TRENCH_END - 0.4), strip);

      // Net: sloped back and two sides
      const front = side * (HALF_Z + 0.5), back = side * (TRENCH_END - 1), top = 38, low = GROUND_Y;
      const quads = [
        [[-edge, top, front], [edge, top, front], [edge, low, back], [-edge, low, back]],
        [[-edge, top, front], [-edge, low, back], [-edge, low, front], [-edge, low, front]],
        [[edge, top, front], [edge, low, back], [edge, low, front], [edge, low, front]],
      ];
      quads.forEach((q, index) => {
        const position = [], uv = [];
        [0, 1, 2, 0, 2, 3].forEach((i) => {
          position.push(...q[i]);
          const across = index === 0 ? q[i][0] : q[i][2];
          uv.push(across / 24, (index === 0 && i > 1 ? -4 : q[i][1]) / 24);
        });
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(position), 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uv), 2));
        geometry.computeVertexNormals();
        const net = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            color: 0xd5dae2, alphaMap: netTexture, transparent: true, opacity: 0.6,
            side: THREE.DoubleSide, depthWrite: false, roughness: 0.8,
          })
        );
        net.layers.set(LAYER_MAIN_ONLY);
        scene.add(net);
      });
    });
  }

  function createNetTexture() {
    const canvas = makeCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2.2;
    for (let i = 0; i <= 256; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0); ctx.lineTo(i, 256);
      ctx.moveTo(0, i); ctx.lineTo(256, i);
      ctx.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  }

  // ----------------------------------------------------------- floodlights

  // Lights out: the floodlights fade to a rest of moonlight, the headlights get stronger
  const dimmers = [];
  let dark = false, brightness = 1;
  function setDark(on) {
    dark = on;
  }
  animated.push(() => {
    const goal = dark ? 0.045 : 1;
    if (brightness === goal) return;
    brightness += (goal - brightness) * 0.12;
    if (Math.abs(brightness - goal) < 0.002) brightness = goal;
    dimmers.forEach((dim) => dim(brightness));
    materials().lamp.emissiveIntensity = 26 * brightness;
    shared.stadium.value = 0.12 + 0.88 * brightness;
    headlights.forEach((beam) => {
      beam.intensity = HEADLIGHT * (3 - 2 * brightness);
      beam.distance = 90 * (2 - brightness);
    });
  });

  function createFloodlight(light) {
    const lib = materials();
    const sx = Math.sign(light.position.x), sz = Math.sign(light.position.z);
    // Just below the end of the pole's arm, so the arm does not block it
    light.position.set(sx * (ARENA.poleX - 17), ARENA.poleHeight - 3.4, sz * ARENA.poleZ);
    light.color.setHex(0xffe6c4);
    // Two strong and two weak lamps: four equal ones would erase the shadows
    light.intensity = sx * sz > 0 ? 3300 : 1500;
    light.decay = 1.35;
    light.distance = 700;
    light.angle = 0.98;
    light.penumbra = 0.55;
    light.target.position.set(sx * 20, 0, sz * 70);
    light.castShadow = true;
    light.shadow.mapSize.set(SETTINGS.shadowSize, SETTINGS.shadowSize);
    light.shadow.camera.near = 6;
    light.shadow.camera.far = 480;
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.12;
    light.shadow.autoUpdate = false; // the pipeline takes turns
    scene.add(light.target);
    lamps.push(light);
    lampUniforms.uShadowMatrix.value.push(light.shadow.matrix);
    lampUniforms.uLightPosition.value.push(light.position);
    lampUniforms.uLightDirection.value.push(light.target.position.clone().sub(light.position).normalize());
    const fullColor = light.color.clone().multiplyScalar(light.intensity), full = light.intensity;
    const uniform = fullColor.clone();
    lampUniforms.uLightColor.value.push(uniform);
    dimmers.push((level) => {
      light.intensity = full * level;
      uniform.copy(fullColor).multiplyScalar(level);
    });

    const head = new THREE.Group();
    const housing = new THREE.Mesh(new THREE.BoxBufferGeometry(9, 7, 1.6), lib.darkMetal);
    housing.position.z = -0.9;
    head.add(housing);
    for (let i = 0; i < 6; i++) {
      const bulb = new THREE.Mesh(new THREE.CylinderBufferGeometry(1.15, 1.15, 0.3, 16), lib.lamp);
      bulb.rotation.x = Math.PI / 2;
      bulb.position.set(((i % 3) - 1) * 2.8, i < 3 ? 1.6 : -1.6, 0);
      head.add(bulb);
    }
    joinParts(head);
    head.position.copy(light.position);
    head.lookAt(light.target.position);
    scene.add(head);
  }

  // ------------------------------------------------------------------- car

  let flakeTexture = null;
  function paintFlakes() {
    if (flakeTexture) return flakeTexture;
    const canvas = makeCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(256, 256);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = 128 + (random() - 0.5) * 70;
      image.data[i + 1] = 128 + (random() - 0.5) * 70;
      image.data[i + 2] = 255;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    flakeTexture = new THREE.CanvasTexture(canvas);
    flakeTexture.wrapS = flakeTexture.wrapT = THREE.RepeatWrapping;
    flakeTexture.repeat.set(0.5, 0.5);
    return flakeTexture;
  }

  function extrude(points, depth, bevel) {
    const shape = new THREE.Shape();
    points.forEach((p, i) => {
      if (i === 0) shape.moveTo(p[0], p[1]);
      else if (p.length === 4) shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
      else shape.lineTo(p[0], p[1]);
    });
    const geometry = new THREE.ExtrudeBufferGeometry(shape, {
      depth: depth - bevel * 2, bevelEnabled: true, bevelSize: bevel,
      bevelThickness: bevel, bevelSegments: 4, curveSegments: 10,
    });
    return geometry.translate(0, 0, -(depth - bevel * 2) / 2);
  }

  // The front of every car points to -x. A builder gets the kit of its player: the
  // materials in the player's colours and helpers that add parts to the car.
  // The wheels are at x = 4.5 and -4.5, z = 6 and -6, y = -2.5, with a radius of 2.
  const box = (w, h, d) => new THREE.BoxBufferGeometry(w, h, d);

  function createKit(car, colors) {
    const lib = materials();
    const add = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x || 0, y || 0, z || 0);
      mesh.castShadow = mesh.receiveShadow = true;
      car.add(mesh);
      return mesh;
    };
    // Round bar between two points
    const tube = (from, to, radius, material) => {
      const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
      const mesh = add(new THREE.CylinderBufferGeometry(radius, radius, a.distanceTo(b), 10), material);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
      return mesh;
    };
    const fenders = (material, radius, width) =>
      [-4.5, 4.5].forEach((x) => [-1, 1].forEach((s) => {
        const arch = new THREE.Shape();
        arch.absarc(0, 0, radius, 0.12, Math.PI - 0.12, false);
        arch.absarc(0, 0, 2.45, Math.PI - 0.12, 0.12, true);
        const geometry = new THREE.ExtrudeBufferGeometry(arch, {
          depth: width, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 2, curveSegments: 18,
        }).translate(0, 0, -width / 2);
        add(geometry, material, x, -2.5, s * 5.75);
      }));
    const exhaust = (x, y, z) => {
      add(new THREE.CylinderBufferGeometry(0.42, 0.42, 1.2, 14).rotateZ(Math.PI / 2), lib.chrome, x, y, z);
      add(new THREE.CylinderBufferGeometry(0.3, 0.3, 0.1, 12).rotateZ(Math.PI / 2), lib.exhaust, x + 0.6, y, z);
    };
    return { lib, add, tube, fenders, exhaust, ...colors };
  }

  function buildRover({ lib, add, fenders, exhaust, paint, trim, glow }) {
    // Body shell, chassis and skirts
    add(extrude([
      [-8.9, -1.1], [-9.3, 0.1, -8.4, 0.55], [-5.4, 1.5, -3.6, 1.75], [6.2, 1.75],
      [7.4, 1.6, 7.3, 0.4], [7.2, -1.1], [-8.9, -1.1],
    ], 9.6, 0.35), paint);
    add(box(14.6, 0.9, 8.6), lib.plastic, -0.4, -1.6, 0);
    add(box(6, 0.7, 10.4), lib.plastic, 0, -1.4, 0);
    add(box(1.2, 0.35, 10.2), lib.plastic, -9.1, -1.5, 0);
    add(box(0.5, 1.0, 5.2), lib.plastic, -9.0, -0.4, 0);

    // Centre stripe and hood vents
    add(box(3.2, 0.08, 2.4), trim, 5.4, 2.13, 0);
    [-1, 1].forEach((s) => add(box(1.5, 0.12, 1.3), lib.plastic, -4.6, 1.93, s * 2.6).rotation.z = 0.16);
    fenders(paint, 3.0, 1.6);

    // The cabin and mast fill the high box on top of the physics shape
    const profile = [[4.7, 1.9], [4.55, 2.4], [3.9, 3.9], [3.3, 4.9], [2.7, 5.25], [0, 5.3]];
    add(new THREE.LatheBufferGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 40), lib.glass);
    add(new THREE.TorusBufferGeometry(4.62, 0.22, 10, 40).rotateX(Math.PI / 2), lib.darkMetal, 0, 2.1, 0);
    add(new THREE.CylinderBufferGeometry(2.55, 2.75, 0.5, 32), paint, 0, 5.4, 0);
    add(new THREE.CylinderBufferGeometry(2.05, 2.05, 0.35, 32), glow, 0, 5.8, 0);
    add(new THREE.CylinderBufferGeometry(1.5, 2.1, 1.3, 24), lib.darkMetal, 0, 6.6, 0);
    add(new THREE.CylinderBufferGeometry(0.14, 0.32, 3.0, 10), lib.chrome, 0, 8.7, 0);
    add(new THREE.SphereBufferGeometry(0.42, 14, 10), glow, 0, 10.4, 0);

    // Lights, spoiler and exhausts
    [-1, 1].forEach((s) => {
      add(box(0.35, 0.5, 2.0), lib.headlight, -8.75, 0.25, s * 3.3).rotation.y = s * 0.18;
      add(box(0.2, 0.45, 2.8), lib.taillight, 7.62, 0.85, s * 3.0);
      add(box(0.9, 1.3, 0.25), lib.darkMetal, 6.6, 2.6, s * 3.2);
      add(box(2.4, 1.1, 0.2), lib.darkMetal, 7.0, 3.3, s * 5);
      exhaust(7.7, -0.9, s * 2.2);
    });
    add(box(2.1, 0.22, 10), paint, 7.0, 3.3, 0).rotation.z = 0.12;

    // Tow bar (the tail in the physics shape)
    add(new THREE.CylinderBufferGeometry(0.32, 0.45, 5.6, 14).rotateZ(-Math.PI / 2), lib.chrome, 10.4, 0, 0);
    add(new THREE.SphereBufferGeometry(0.62, 18, 14), lib.chrome, 13.1, 0, 0);
  }

  function buildRacer({ lib, add, fenders, exhaust, paint, trim, glow }) {
    // Low wedge; the stripes follow the same line, a little higher
    const shell = [
      [-8.9, -1.3], [-9.3, -0.7, -8.6, -0.45], [-5.2, 0.75, -3.0, 0.95], [5.8, 1.25],
      [7.9, 1.2, 7.9, 0.3], [7.5, -1.3], [-8.9, -1.3],
    ];
    add(extrude(shell, 9.4, 0.35), paint);
    [-1, 1].forEach((s) => add(extrude(shell, 1.3, 0.35), trim, -0.05, 0.07, s * 1.25));
    add(box(15.4, 0.5, 8.8), lib.plastic, -0.3, -1.75, 0);
    add(box(1.6, 0.18, 10.4), lib.plastic, -9.0, -1.75, 0);
    add(box(0.4, 0.5, 5.4), lib.plastic, -9.05, -1.1, 0);
    fenders(paint, 2.85, 1.5);

    // Side skirts with a light strip under the doors, and air intakes
    [-1, 1].forEach((s) => {
      add(box(5.2, 0.5, 1.2), lib.plastic, 0, -1.6, s * 5.0);
      add(box(4.6, 0.14, 0.14), glow, 0, -1.3, s * 5.6);
      add(box(2.0, 0.8, 0.3), lib.plastic, 1.2, 0.3, s * 4.72).rotation.z = 0.2;
    });

    // Teardrop canopy with a painted roof
    add(extrude([
      [-3.6, 1.0], [-1.2, 3.1, 1.0, 3.2], [3.6, 3.2, 6.2, 1.3], [-3.6, 1.0],
    ], 6.2, 0.6), lib.glass);
    add(extrude([[-0.3, 3.0], [1.0, 3.45, 2.6, 3.2], [2.8, 2.9], [-0.3, 2.9]], 5.2, 0.3), paint);
    add(box(1.8, 0.3, 0.7), glow, 1.2, 3.68, 0);

    // Lights, rear wing, diffuser and exhausts
    [-1, 1].forEach((s) => {
      add(box(1.9, 0.18, 0.5), lib.headlight, -7.5, 0.32, s * 3.4).rotation.set(0, s * 0.5, 0.3);
      add(box(0.7, 2.0, 0.25), lib.darkMetal, 7.0, 2.2, s * 2.8);
      add(box(2.6, 1.3, 0.2), paint, 7.3, 3.4, s * 5.2);
      add(box(1.4, 0.7, 0.15), lib.darkMetal, 7.6, -1.4, s * 1.2);
      add(box(1.4, 0.7, 0.15), lib.darkMetal, 7.6, -1.4, s * 3.2);
      exhaust(7.7, -0.6, s * 0.7);
    });
    add(box(2.3, 0.2, 10.4), trim, 7.2, 3.3, 0).rotation.z = 0.16;
    add(box(0.2, 0.3, 8.0), lib.taillight, 8.15, 0.5, 0);
  }

  function buildTruck({ lib, add, tube, fenders, paint, trim, glow }) {
    // Hood and lower body
    add(extrude([
      [-8.4, -1.6], [-9.0, -0.4, -8.8, 1.2], [-8.6, 2.1, -7.4, 2.15], [7.9, 2.15],
      [8.1, 2.1], [8.1, -1.6], [-8.4, -1.6],
    ], 9.2, 0.35), paint);
    add(box(15.6, 0.9, 8), lib.plastic, 0, -2.1, 0);
    [-1, 1].forEach((s) => add(box(12.4, 0.6, 0.1), trim, 0.6, 1.4, s * 4.62));
    add(box(3.4, 0.16, 3.4), trim, -6.4, 2.54, 0);
    fenders(lib.plastic, 3.2, 1.9);

    // Cab
    add(extrude([[-5.0, 2.4], [-3.4, 6.2], [1.0, 6.4], [1.5, 2.4], [-5.0, 2.4]], 7.8, 0.3), lib.glass);
    add(box(5.0, 0.55, 8.4), paint, -1.2, 6.9, 0);
    [-1, 1].forEach((s) => {
      add(box(6.6, 1.5, 0.35), paint, -1.6, 3.1, s * 4.0);
      add(box(0.55, 4.2, 0.4), paint, 1.3, 4.7, s * 3.95);
      add(box(0.45, 4.4, 0.4), paint, -4.25, 4.6, s * 3.95).rotation.z = -0.4;
      add(box(0.4, 1.1, 1.0), lib.plastic, -3.9, 4.0, s * 4.9);
    });
    add(box(0.5, 4.6, 8.0), paint, 1.6, 4.4, 0);

    // Loading bed
    add(box(6.0, 0.12, 7.6), lib.plastic, 5.1, 2.6, 0);
    [-1, 1].forEach((s) => add(box(6.6, 1.3, 0.5), paint, 5.0, 3.1, s * 4.3));
    add(box(0.5, 1.3, 9.1), paint, 8.2, 3.1, 0);
    add(new THREE.CylinderBufferGeometry(1.7, 1.7, 0.9, 24), lib.rubber, 5.2, 3.2, 0);
    add(new THREE.CylinderBufferGeometry(1.0, 1.0, 1.0, 20), lib.chrome, 5.2, 3.2, 0);

    // Grille, bull bar, stacks and lights
    add(box(0.3, 1.7, 5.0), lib.plastic, -9.1, 0.9, 0);
    [-0.6, 0.9, 2.2].forEach((y) => tube([-9.9, y, -4], [-9.9, y, 4], 0.24, lib.chrome));
    [-1, 1].forEach((s) => {
      [2.1, 4].forEach((z) => tube([-9.9, -1.2, s * z], [-9.9, 2.2, s * z], 0.24, lib.chrome));
      add(box(0.35, 1.0, 1.4), lib.headlight, -9.15, 1.0, s * 3.6);
      add(box(0.25, 1.1, 0.7), lib.taillight, 8.5, 1.3, s * 3.9);
      tube([2.5, 2.4, s * 3.7], [2.5, 7.9, s * 3.7], 0.36, lib.chrome);
      add(new THREE.CylinderBufferGeometry(0.26, 0.26, 0.1, 12), lib.exhaust, 2.5, 7.92, s * 3.7);
    });
    [-2.7, -0.9, 0.9, 2.7].forEach((z) => add(box(0.5, 0.6, 1.1), lib.headlight, -3.3, 7.55, z));
    add(box(0.7, 0.35, 7.4), glow, -2.0, 7.35, 0);
    add(box(0.4, 0.8, 9.4), lib.chrome, 8.7, -1.3, 0);
  }

  function buildBuggy({ lib, add, tube, fenders, paint, trim, glow }) {
    // Open tub with a short nose
    add(extrude([
      [-6.6, -1.2], [-7.2, -0.4, -6.0, 0.2], [-3.6, 1.2, -2.6, 1.2], [-2.2, 0.5], [3.0, 0.5],
      [3.5, 1.4], [5.8, 1.2], [6.2, -0.8], [5.2, -1.3], [-6.6, -1.2],
    ], 6.4, 0.35), paint);
    add(extrude([[-6.0, 0.3], [-3.6, 1.3, -2.7, 1.3], [-2.7, 1.0], [-6.0, 0.0]], 1.8, 0.3), trim, 0, 0.12, 0);
    add(box(12, 0.5, 6), lib.plastic, 0, -1.7, 0);
    fenders(paint, 2.8, 1.5);

    // Roll cage
    const bar = (a, b) => tube(a, b, 0.24, trim);
    [-1, 1].forEach((s) => {
      const z = s * 3.1;
      bar([-2.7, 1.2, z], [-1.0, 5.6, z]);
      bar([-1.0, 5.6, z], [2.8, 5.8, z]);
      bar([2.8, 5.8, z], [5.4, 1.4, z]);
      bar([2.8, 5.8, z], [2.8, 0.8, z]);
      bar([-2.4, 2.2, z], [2.8, 2.6, z]);
      bar([-1.0, 5.6, z], [2.8, 5.8, -z]);
      tube([-4.5, -1.0, s * 3.2], [-4.5, -2.4, s * 5.4], 0.22, lib.darkMetal);
      tube([4.5, -1.0, s * 3.2], [4.5, -2.4, s * 5.4], 0.22, lib.darkMetal);
      tube([-4.5, 0.6, s * 3.0], [-4.5, -1.9, s * 5.2], 0.3, lib.chrome);
      tube([4.5, 0.9, s * 3.0], [4.5, -1.9, s * 5.2], 0.3, lib.chrome);
      // Round lamps on the nose
      add(new THREE.CylinderBufferGeometry(0.8, 0.65, 0.7, 20).rotateZ(Math.PI / 2), lib.darkMetal, -6.1, 1.1, s * 2.1);
      add(new THREE.CylinderBufferGeometry(0.62, 0.62, 0.1, 20).rotateZ(Math.PI / 2), lib.headlight, -6.5, 1.1, s * 2.1);
      add(box(0.2, 0.5, 1.0), lib.taillight, 6.55, 0.6, s * 2.4);
      tube([4.6, 1.6, s * 1.4], [7.2, 2.6, s * 1.4], 0.34, lib.chrome);
    });
    [[-1.0, 5.6], [2.8, 5.8], [-2.7, 1.2]].forEach(([x, y]) => bar([x, y, -3.1], [x, y, 3.1]));
    add(box(0.5, 0.45, 4.6), glow, -1.0, 6.05, 0);

    // Driver, seat and engine
    add(box(0.7, 3.0, 2.8), lib.plastic, 2.0, 2.0, 0).rotation.z = -0.15;
    add(new THREE.CylinderBufferGeometry(0.8, 1.1, 2.0, 14), lib.rubber, 1.0, 2.0, 0);
    add(new THREE.SphereBufferGeometry(0.95, 24, 18), paint, 0.9, 3.7, 0);
    add(box(0.5, 0.5, 1.3), lib.glass, 0.2, 3.75, 0);
    add(new THREE.TorusBufferGeometry(0.7, 0.12, 8, 20).rotateY(Math.PI / 2), lib.plastic, -1.0, 2.0, 0);
    add(box(2.2, 1.3, 2.6), lib.darkMetal, 4.5, 2.0, 0);
    [-0.6, 0.6].forEach((z) => add(new THREE.CylinderBufferGeometry(0.4, 0.4, 0.7, 14), lib.chrome, 4.3, 2.9, z));

    // Antenna
    tube([5.6, 1.4, 2.4], [6.2, 8.0, 2.4], 0.07, lib.chrome);
    add(new THREE.SphereBufferGeometry(0.35, 12, 10), glow, 6.2, 8.1, 2.4);
  }

  const CAR_MODELS = {
    rover: { build: buildRover, beam: [-9.4, 0.6], wheelWidth: 1 },
    racer: { build: buildRacer, beam: [-9.2, 0.3], wheelWidth: 1.15 },
    truck: { build: buildTruck, beam: [-10.2, 1.0], wheelWidth: 1.5 },
    buggy: { build: buildBuggy, beam: [-7, 1.1], wheelWidth: 1.35 },
  };

  // Everything that has the colours of a player. Changing the colours of these
  // materials recolours the car, its goal and its supporters without rebuilding them.
  const teams = [0, 1].map((player) => ({ ...playerLook(player), colors: null }));

  function teamColors(player) {
    const team = teams[player];
    if (!team.colors) {
      team.colors = {
        paint: new THREE.MeshPhysicalMaterial({
          clearcoat: 1, clearcoatRoughness: 0.05, normalMap: paintFlakes(),
        }),
        trim: new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 1 }),
        rim: new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.7 }),
        glow: emissiveMaterial(0xffffff, 5),
      };
      paintTeam(player);
    }
    return team.colors;
  }

  // tint: how much of the colour is left; bare metal needs more of it
  const FINISH_LOOKS = {
    gloss: { metalness: 0.35, roughness: 0.38, clearcoat: 1, flakes: 0.18, tint: 0.55 },
    matte: { metalness: 0, roughness: 0.92, clearcoat: 0.001, flakes: 0, tint: 0.5 },
    metallic: { metalness: 0.85, roughness: 0.34, clearcoat: 1, flakes: 0.75, tint: 0.8 },
    chrome: { metalness: 1, roughness: 0.05, clearcoat: 1, flakes: 0, tint: 0.95 },
  };

  function paintTeam(player) {
    const { paint, colors, finish } = teams[player];
    const { flakes, tint, ...surface } = FINISH_LOOKS[finish];
    Object.assign(colors.paint, surface);
    colors.paint.normalScale.setScalar(flakes);
    const color = new THREE.Color(paint.color).convertSRGBToLinear();
    const trim = new THREE.Color(paint.trim).convertSRGBToLinear();
    colors.paint.color.copy(color).multiplyScalar(tint);
    colors.trim.color.copy(trim).multiplyScalar(0.7);
    // Dark trim still needs rims that stand out from the tyres
    colors.rim.color.copy(trim).lerp(new THREE.Color(0.55, 0.58, 0.62), 0.35);
    colors.glow.emissive.setHex(paint.glow[0]);
    colors.glow.emissiveIntensity = paint.glow[1];
    paintGoals();
  }

  // looks: the results of playerLook()
  function setLooks(looks) {
    looks.forEach((look, player) => {
      Object.assign(teams[player], look);
      teamColors(player);
      paintTeam(player);
    });
    paintCrowd();
    if (excitement.value === 0) drawBoards(matchBoards());
  }

  // Tyre with tread blocks and a five spoke rim. The axle is the y axis.
  function buildWheel(rim) {
    const lib = materials();
    const wheel = new THREE.Group();
    const add = (geometry, material, cast) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = Boolean(cast);
      mesh.receiveShadow = true;
      wheel.add(mesh);
    };
    const tyre = [[1.35, -0.62], [1.8, -0.66], [1.95, -0.48], [1.97, 0], [1.95, 0.48], [1.8, 0.66], [1.35, 0.62]];
    add(new THREE.LatheBufferGeometry(tyre.map(([r, y]) => new THREE.Vector2(r, y)), 36), lib.rubber, true);
    const tread = [], spokes = [];
    for (let i = 0; i < 26; i++) {
      const g = new THREE.BoxBufferGeometry(0.12, 0.42, 0.26);
      g.translate(1.98, i % 2 ? 0.3 : -0.3, 0).rotateY((i / 26) * Math.PI * 2);
      tread.push(g);
    }
    add(mergeGeometries(tread), lib.rubber, true);
    [-1, 1].forEach((side) => {
      for (let i = 0; i < 5; i++) {
        const g = new THREE.BoxBufferGeometry(1.25, 0.14, 0.34);
        g.translate(0.72, side * 0.48, 0).rotateY((i / 5) * Math.PI * 2);
        spokes.push(g);
      }
      spokes.push(new THREE.CylinderBufferGeometry(0.34, 0.34, 0.2, 14).translate(0, side * 0.52, 0));
      const lip = new THREE.TorusBufferGeometry(1.36, 0.09, 8, 32).rotateX(Math.PI / 2).translate(0, side * 0.56, 0);
      spokes.push(lip);
    });
    add(mergeGeometries(spokes), rim);
    add(new THREE.CylinderBufferGeometry(1.36, 1.36, 0.6, 28), lib.darkMetal);
    joinParts(wheel);
    return wheel;
  }

  const headlights = [];
  const carVisuals = [];
  const tracked = [];

  const HEADLIGHT = 260;
  function createHeadlight() {
    const beam = new THREE.SpotLight(0xdce8ff, HEADLIGHT, 90, 0.5, 0.8, 1.35);
    beam.target.position.set(-40, -7, 0);
    return beam;
  }

  // Attaches the visuals to a robot. After a respawn the same visuals are moved to the
  // new colliders; only the body is built again, and only for another type of car.
  function dressRobot(number, parts, carId, size) {
    const player = number - 1, colors = teamColors(player);
    if (!carVisuals[player]) {
      carVisuals[player] = { wheels: [0, 1, 2, 3].map(() => buildWheel(colors.rim)), shownSize: size };
      headlights[player] = createHeadlight();
    }
    const visuals = carVisuals[player];
    if (visuals.carId !== carId) {
      if (visuals.body) visuals.body.traverse((part) => part.isMesh && part.geometry.dispose());
      const model = CAR_MODELS[carId], beam = headlights[player];
      visuals.carId = carId;
      visuals.body = new THREE.Group();
      model.build(createKit(visuals.body, colors));
      joinParts(visuals.body);
      beam.position.set(model.beam[0], model.beam[1], 0);
      visuals.body.add(beam, beam.target);
      visuals.wheelWidth = model.wheelWidth;
    }
    visuals.size = size;
    scaleCar(visuals);
    parts.body.traverse((object) => object._physijs && hideCollider(object));
    parts.body.add(visuals.body);
    [parts.wheel_fl, parts.wheel_fr, parts.wheel_bl, parts.wheel_br].forEach((collider, i) => {
      hideCollider(collider);
      collider.add(visuals.wheels[i]);
    });
    tracked[number] = { object: parts.body, radius: 8.5 * size };
  }
  function scaleCar({ body, wheels, wheelWidth, shownSize }) {
    body.scale.setScalar(shownSize);
    wheels.forEach((wheel) => wheel.scale.set(shownSize, shownSize * wheelWidth, shownSize));
  }
  // A car grows and shrinks smoothly, while its physics changes at once
  animated.push(() =>
    carVisuals.forEach((visuals) => {
      if (visuals.shownSize === visuals.size) return;
      visuals.shownSize += (visuals.size - visuals.shownSize) * 0.16;
      if (Math.abs(visuals.size - visuals.shownSize) < 0.004) visuals.shownSize = visuals.size;
      scaleCar(visuals);
    })
  );

  // ------------------------------------------------------------------ ball

  // Classic 32 panel football, computed from the 12 pentagon and 20 hexagon centres
  let ballPanels = null;
  function findBallPanels() {
    if (ballPanels) return ballPanels;
    const phi = (1 + Math.sqrt(5)) / 2;
    const centres = [];
    [[0, 1, phi], [1, phi, 0], [phi, 0, 1]].forEach(([a, b, c]) => {
      [1, -1].forEach((s) => [1, -1].forEach((t) => {
        const v = a === 0 ? [0, s * b, t * c] : b === 0 ? [s * a, 0, t * c] : [s * a, t * b, 0];
        centres.push({ v: new THREE.Vector3(...v).normalize(), pentagon: true });
      }));
    });
    const inverse = 1 / phi;
    [1, -1].forEach((s) => [1, -1].forEach((t) => {
      [1, -1].forEach((u) => centres.push({ v: new THREE.Vector3(s, t, u).normalize() }));
      centres.push({ v: new THREE.Vector3(0, s * inverse, t * phi).normalize() });
      centres.push({ v: new THREE.Vector3(s * inverse, t * phi, 0).normalize() });
      centres.push({ v: new THREE.Vector3(s * phi, 0, t * inverse).normalize() });
    }));

    const width = 1024, height = 512;
    const heights = new Float32Array(width * height), pentagon = new Uint8Array(width * height);
    const dir = new THREE.Vector3();
    for (let y = 0; y < height; y++) {
      const theta = ((y + 0.5) / height) * Math.PI;
      for (let x = 0; x < width; x++) {
        const p = ((x + 0.5) / width) * Math.PI * 2;
        dir.set(-Math.cos(p) * Math.sin(theta), Math.cos(theta), Math.sin(p) * Math.sin(theta));
        let best = -9, second = -9, isPentagon = false;
        for (let i = 0; i < 32; i++) {
          const c = centres[i];
          // The offset makes pentagons smaller than hexagons, as on a real ball
          const d = dir.dot(c.v) - (c.pentagon ? 0.018 : 0);
          if (d > best) { second = best; best = d; isPentagon = Boolean(c.pentagon); }
          else if (d > second) second = d;
        }
        const i = y * width + x;
        heights[i] = smoothstep(0, 0.02, best - second);
        pentagon[i] = isPentagon ? 1 : 0;
      }
    }
    ballPanels = { width, height, heights, pentagon };
    return ballPanels;
  }

  // hexagon, pentagon: colours from 0 to 255, or a function of the place on the ball
  // (0 - 1 around it, 0 - 1 from pole to pole). seam: light from between the panels.
  const BEACH = [[214, 52, 20], [225, 224, 218], [24, 92, 206], [225, 224, 218], [240, 168, 10], [225, 224, 218]];
  const beach = (around, down) => BEACH[down < 0.07 || down > 0.93 ? 1 : Math.floor(around * 6) % 6];
  const BALL_LOOKS = {
    classic: { hexagon: [196, 196, 196], pentagon: [18, 18, 18] },
    beach: { hexagon: beach, pentagon: beach, surface: { roughness: 0.25, clearcoat: 1 } },
    neon: { hexagon: [44, 52, 72], pentagon: [16, 20, 32], seam: [0x12e4ff, 5] },
    lava: { hexagon: [58, 34, 28], pentagon: [26, 14, 12], seam: [0xff3204, 9], surface: { roughness: 0.75, clearcoat: 0.1 } },
    gold: { hexagon: [255, 196, 76], pentagon: [176, 104, 22], surface: { metalness: 1, roughness: 0.2, clearcoat: 0.6 } },
  };

  function createBallMaterial(id) {
    const { width, height, heights, pentagon } = findBallPanels();
    const look = BALL_LOOKS[id];
    const color = makeCanvas(width, height), normal = makeCanvas(width, height), light = makeCanvas(width, height);
    const cc = color.getContext("2d"), nc = normal.getContext("2d");
    const lc = light.getContext("2d"), li = lc.createImageData(width, height);
    const ci = cc.createImageData(width, height), ni = nc.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const dirt = 0.9 + 0.1 * noise2(x * 0.05, y * 0.05);
        const panel = pentagon[i] ? look.pentagon : look.hexagon;
        const [r, g, b] = typeof panel === "function" ? panel(x / width, y / height) : panel;
        const shade = (0.35 + 0.65 * heights[i]) * dirt;
        ci.data.set([r * shade, g * shade, b * shade, 255], i * 4);
        const gap = (1 - heights[i]) * 255;
        li.data.set([gap, gap, gap, 255], i * 4);
        const left = heights[y * width + ((x + width - 1) % width)], right = heights[y * width + ((x + 1) % width)];
        const upper = heights[Math.max(0, y - 1) * width + x], lower = heights[Math.min(height - 1, y + 1) * width + x];
        const nx = (left - right) * 1.6, ny = (lower - upper) * 1.6;
        const l = 1 / Math.hypot(nx, ny, 1);
        ni.data.set([(nx * l * 0.5 + 0.5) * 255, (ny * l * 0.5 + 0.5) * 255, (l * 0.5 + 0.5) * 255, 255], i * 4);
      }
    }
    cc.putImageData(ci, 0, 0);
    nc.putImageData(ni, 0, 0);
    const map = new THREE.CanvasTexture(color), normalMap = new THREE.CanvasTexture(normal);
    map.encoding = THREE.sRGBEncoding;
    map.anisotropy = normalMap.anisotropy = 8;
    map.wrapS = normalMap.wrapS = THREE.RepeatWrapping;
    const material = new THREE.MeshPhysicalMaterial({
      map, normalMap, roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.22, ...look.surface,
    });
    if (look.seam) {
      lc.putImageData(li, 0, 0);
      material.emissiveMap = new THREE.CanvasTexture(light);
      material.emissiveMap.wrapS = THREE.RepeatWrapping;
      material.emissive.setHex(look.seam[0]);
      material.emissiveIntensity = look.seam[1];
    }
    return material;
  }

  const ballVisuals = [];
  const ballMaterials = {}; // each one is made when it is first used
  let ballLook = null;
  function ballMaterial() {
    if (!ballLook) ballLook = Shop.chosen("ball", 0);
    if (!ballMaterials[ballLook]) ballMaterials[ballLook] = createBallMaterial(ballLook);
    return ballMaterials[ballLook];
  }
  function setBall(id) {
    if (id === ballLook) return;
    ballLook = id;
    ballVisuals.forEach(({ visual }) => (visual.material = ballMaterial()));
  }
  // number: 0 for the match ball, 1 for the extra ball
  function dressBall(collider, radius, number) {
    if (!ballVisuals[number]) {
      const visual = new THREE.Mesh(new THREE.SphereBufferGeometry(5, 64, 40), ballMaterial());
      visual.castShadow = visual.receiveShadow = true;
      ballVisuals[number] = { visual, shown: radius };
    }
    const ball = ballVisuals[number];
    hideCollider(collider);
    collider.add(ball.visual);
    ball.radius = radius;
    ball.visual.scale.setScalar(ball.shown / 5);
    tracked[number ? 3 : 0] = { object: collider, radius };
  }
  function removeBall(number) {
    delete tracked[number ? 3 : 0];
    shared.pushers.value[number ? 3 : 0].set(9999, 0, 9999, 1);
  }
  animated.push(() =>
    ballVisuals.forEach((ball) => {
      if (ball.shown === ball.radius) return;
      ball.shown += (ball.radius - ball.shown) * 0.16;
      if (Math.abs(ball.radius - ball.shown) < 0.02) ball.shown = ball.radius;
      ball.visual.scale.setScalar(ball.shown / 5);
    })
  );

  // -------------------------------------------------------------- power-ups

  // Thin film that shimmers like soap, brightest at its rim
  const BUBBLE_VERTEX = `
    uniform float uTime, uSeed;
    varying vec3 vNormalView, vView, vPlace;
    void main() {
      vPlace = normal;
      // The skin wobbles a little
      float wobble = sin(uTime * 2.3 + uSeed + position.y * 0.9) * sin(uTime * 1.7 + position.x * 0.8 + position.z * 0.6);
      vec4 view = modelViewMatrix * vec4(position * (1.0 + wobble * 0.025), 1.0);
      vNormalView = normalize(normalMatrix * normal);
      vView = normalize(-view.xyz);
      gl_Position = projectionMatrix * view;
    }`;
  const BUBBLE_FRAGMENT = `
    uniform float uTime, uSeed, uFade;
    uniform vec3 uColor;
    varying vec3 vNormalView, vView, vPlace;
    void main() {
      float facing = clamp(abs(dot(normalize(vNormalView), normalize(vView))), 0.0, 1.0);
      float rim = pow(1.0 - facing, 2.4);
      float film = facing * 5.0 + vPlace.y * 2.2 + sin(vPlace.x * 3.0 + uTime * 0.7 + uSeed) * 0.8;
      vec3 rainbow = 0.5 + 0.5 * cos(6.2832 * (film * 0.35 + vec3(0.0, 0.33, 0.67)));
      vec3 color = uColor * (0.10 + rim * 2.6) + rainbow * (0.05 + rim * 0.5);
      // Window-like highlight at the upper left
      float shine = smoothstep(0.955, 0.985, dot(normalize(vNormalView), normalize(vec3(-0.5, 0.62, 0.6))));
      color += vec3(2.4) * shine;
      gl_FragColor = vec4(color * uFade, 1.0);
    }`;
  const bubbleGeometry = new THREE.SphereBufferGeometry(7, 40, 28);
  const iconTextures = {};
  function iconTexture(power) {
    if (iconTextures[power.name]) return iconTextures[power.name];
    const canvas = makeCanvas(128, 128);
    const ctx = canvas.getContext("2d");
    ctx.scale(128 / 28, 128 / 28);
    ctx.translate(2, 2);
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.6;
    const path = new Path2D(power.icon);
    ctx.strokeStyle = "rgba(4, 7, 14, 0.85)";
    ctx.stroke(path);
    ctx.fillStyle = "#fff";
    ctx.fill(path);
    const texture = new THREE.CanvasTexture(canvas);
    texture.encoding = THREE.sRGBEncoding;
    texture.anisotropy = 4;
    return (iconTextures[power.name] = texture);
  }

  // Soft ring of light on the grass, used under bubbles and cars
  function createGlowRing(radius) {
    const ring = new THREE.Mesh(
      new THREE.PlaneBufferGeometry(radius * 2, radius * 2),
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color() }, uFade: { value: 1 } },
        vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `
          varying vec2 vUv;
          uniform vec3 uColor;
          uniform float uFade;
          void main() {
            float d = length(vUv - 0.5) * 2.0;
            float band = smoothstep(0.5, 0.78, d) * (1.0 - smoothstep(0.8, 1.0, d));
            gl_FragColor = vec4(uColor * (band * 1.5 + (1.0 - smoothstep(0.0, 1.0, d)) * 0.3) * uFade, 1.0);
          }`,
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.layers.set(LAYER_MAIN_ONLY);
    return ring;
  }

  const bubbles = new Set();
  function createBubble(power, x, z) {
    const color = new THREE.Color(power.color).convertSRGBToLinear();
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const skin = new THREE.Mesh(bubbleGeometry, new THREE.ShaderMaterial({
      uniforms: { uTime: time, uSeed: { value: Math.random() * 20 }, uFade: { value: 1 }, uColor: { value: color } },
      vertexShader: BUBBLE_VERTEX, fragmentShader: BUBBLE_FRAGMENT,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(power), depthWrite: false }));
    icon.material.color.copy(color).lerp(new THREE.Color(1, 1, 1), 0.45).multiplyScalar(1.5);
    icon.scale.set(8, 8, 1);
    icon.renderOrder = 1;
    skin.renderOrder = 2;
    const ring = createGlowRing(8);
    ring.position.y = GROUND_Y + 0.9;
    ring.material.uniforms.uColor.value.copy(color);
    [skin, icon].forEach((part) => part.layers.set(LAYER_MAIN_ONLY));
    group.add(skin, icon, ring);
    scene.add(group);

    const born = time.value, phase = Math.random() * 6;
    let popped = 0;
    const visual = {
      object: group,
      update(now) {
        const age = now - born;
        // Grows with a small overshoot, then bobs up and down
        const grow = Math.min(1, age / 0.5);
        const size = 1 + 2.7 * Math.pow(grow - 1, 3) + 1.7 * Math.pow(grow - 1, 2);
        const height = 10 + Math.sin(now * 1.8 + phase) * 1.1;
        skin.position.y = icon.position.y = height;
        skin.scale.setScalar(Math.max(0.01, size));
        icon.scale.set(8 * size, 8 * size, 1);
        if (popped) {
          const t = (now - popped) / 0.32;
          if (t >= 1) return visual.remove();
          skin.scale.setScalar(1 + t * 0.9);
          icon.scale.setScalar(8 * (1 + t * 0.7));
          icon.position.y = height + t * 9;
          icon.material.opacity = 1 - t;
          skin.material.uniforms.uFade.value = ring.material.uniforms.uFade.value = (1 - t) * (1 - t) * 1.8;
        }
      },
      pop() { popped = time.value; },
      remove() {
        bubbles.delete(visual);
        scene.remove(group);
        [skin.material, icon.material, ring.material, ring.geometry].forEach((thing) => thing.dispose());
      },
    };
    visual.update(born);
    bubbles.add(visual);
    return visual;
  }
  animated.push((now) => bubbles.forEach((bubble) => bubble.update(now)));

  // Ring around a car with an active power; color null removes it
  function setAura(player, color) {
    const visuals = carVisuals[player];
    if (!visuals.aura) {
      visuals.aura = createGlowRing(13);
      scene.add(visuals.aura);
      animated.push((now) => {
        const { x, y, z } = tracked[player + 1].object.position;
        visuals.aura.position.set(x, Math.max(GROUND_Y + 1, y - 3.4 * visuals.size), z);
        visuals.aura.scale.setScalar(visuals.shownSize);
        visuals.aura.material.uniforms.uFade.value = 1.1 + 0.35 * Math.sin(now * 9);
      });
    }
    visuals.aura.visible = Boolean(color);
    if (color) visuals.aura.material.uniforms.uColor.value.set(color).convertSRGBToLinear();
  }

  // Ring that runs outwards over the grass
  function createShockwave(x, z, color, reach) {
    const ring = createGlowRing(1), born = time.value;
    ring.material.uniforms.uColor.value.set(color).convertSRGBToLinear();
    ring.position.set(x, GROUND_Y + 1.6, z);
    scene.add(ring);
    const wave = {
      update(now) {
        const t = (now - born) / 0.55;
        if (t >= 1) {
          bubbles.delete(wave);
          scene.remove(ring);
          ring.geometry.dispose();
          ring.material.dispose();
          return;
        }
        ring.scale.setScalar(6 + (reach - 6) * (1 - (1 - t) * (1 - t)));
        ring.material.uniforms.uFade.value = 2.6 * (1 - t);
      },
    };
    wave.update(born);
    bubbles.add(wave);
  }

  // Block of ice around a car
  function setFrozen(player, frozen) {
    const visuals = carVisuals[player];
    if (!visuals.ice) {
      visuals.ice = new THREE.Mesh(
        new THREE.IcosahedronBufferGeometry(1, 1).scale(12.5, 9.5, 9.5),
        new THREE.MeshPhysicalMaterial({
          color: 0x2f86b0, roughness: 0.45, metalness: 0, reflectivity: 0.2, flatShading: true, emissive: 0x1c6f99, emissiveIntensity: 0.35,
          transparent: true, opacity: 0.42, depthWrite: false,
        })
      );
      visuals.ice.position.y = 1.5;
      visuals.ice.layers.set(LAYER_MAIN_ONLY);
    }
    visuals.ice.visible = frozen;
    visuals.body.add(visuals.ice);
  }

  // Glowing hexagons in the colour of the team, between two bright posts
  function dressBarrier(player, collider) {
    hideCollider(collider);
    const { width, height } = collider.geometry.parameters;
    const { glow } = teams[player].paint;
    const pane = new THREE.Mesh(
      new THREE.PlaneBufferGeometry(width, height),
      new THREE.ShaderMaterial({
        uniforms: { uTime: time, uBorn: { value: time.value }, uColor: { value: new THREE.Color(glow[0]).multiplyScalar(glow[1] * 0.4) } },
        vertexShader: "varying vec2 vPlace; void main() { vPlace = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `
          varying vec2 vPlace;
          uniform float uTime, uBorn;
          uniform vec3 uColor;
          float edge(vec2 p) {
            const vec2 s = vec2(1.0, 1.7320508);
            vec4 c = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
            vec4 h = vec4(p - c.xy * s, p - (c.zw + 0.5) * s);
            vec2 q = abs(dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw);
            return 0.5 - max(dot(q, s * 0.5), q.x);
          }
          void main() {
            float line = 1.0 - smoothstep(0.02, 0.07, edge(vPlace / 7.0));
            float wave = 0.6 + 0.4 * sin(vPlace.x * 0.12 + vPlace.y * 0.2 - uTime * 4.0);
            float open = smoothstep(0.0, 0.35, uTime - uBorn);
            gl_FragColor = vec4(uColor * (0.13 + line * wave) * open, 1.0);
          }`,
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      })
    );
    pane.layers.set(LAYER_MAIN_ONLY);
    collider.add(pane);
    [-1, 1].forEach((end) => {
      const post = new THREE.Mesh(new THREE.BoxBufferGeometry(1, height, 1), teamColors(player).glow);
      post.position.x = (end * (width - 1)) / 2;
      collider.add(post);
    });
  }

  // ---------------------------------------------------------- trails and shows

  // A ribbon of light behind each car. The newest point is the first one.
  const TRAIL = { points: 48, seconds: 1.1, step: 1.5, width: 4.2 };
  const TRAIL_STYLE = { neon: 0, fire: 1, rainbow: 2 };
  const trails = [];
  function createTrail() {
    const count = TRAIL.points;
    const position = new Float32Array(count * 6), age = new Float32Array(count * 2), side = new Float32Array(count * 2);
    const index = [];
    for (let i = 0; i < count; i++) {
      side.set([-1, 1], i * 2);
      if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("age", new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("side", new THREE.BufferAttribute(side, 1));
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: { uTime: time, uStyle: { value: 0 }, uColor: { value: new THREE.Color() } },
        vertexShader: `
          attribute float age, side;
          varying float vAge, vSide;
          void main() {
            vAge = age;
            vSide = side;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          varying float vAge, vSide;
          uniform float uTime, uStyle;
          uniform vec3 uColor;
          void main() {
            float edge = 1.0 - abs(vSide), left = 1.0 - vAge;
            vec3 color = uColor * (0.45 + 1.5 * smoothstep(0.55, 1.0, edge));
            if (uStyle > 1.5) {
              // Stripes side by side, like a real rainbow
              float hue = (vSide * 0.5 + 0.5) * 0.78;
              color = clamp(abs(fract(hue + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
              color = color * color * 1.5;
              edge = smoothstep(0.0, 0.16, edge) * 0.8;
            } else if (uStyle > 0.5) {
              float flicker = 0.7 + 0.3 * sin(vAge * 34.0 - uTime * 30.0 + sin(vSide * 6.0 + uTime * 13.0) * 2.0);
              float heat = clamp(edge * 1.25 * left * flicker, 0.0, 1.0);
              color = mix(vec3(1.3, 0.05, 0.0), vec3(3.2, 1.1, 0.12), heat);
              edge *= flicker;
            }
            gl_FragColor = vec4(color * edge * left * left, 1.0);
          }`,
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      })
    );
    mesh.frustumCulled = false;
    mesh.layers.set(LAYER_MAIN_ONLY);
    scene.add(mesh);
    return { mesh, points: [] };
  }
  function updateTrail(player, now) {
    const visuals = carVisuals[player], style = TRAIL_STYLE[teams[player].trail];
    if (style === undefined || !visuals) {
      if (trails[player]) {
        trails[player].mesh.visible = false;
        trails[player].points = [];
      }
      return;
    }
    const trail = trails[player] || (trails[player] = createTrail());
    const { mesh } = trail, { object } = tracked[player + 1];
    const { uStyle, uColor } = mesh.material.uniforms, [glow, strength] = teams[player].paint.glow;
    uStyle.value = style;
    uColor.value.setHex(glow).multiplyScalar(strength * 0.5);

    const back = new THREE.Vector3(1, 0, 0).applyQuaternion(object.quaternion).setY(0).normalize();
    const rear = object.position.clone().addScaledVector(back, 7 * visuals.shownSize);
    rear.y = Math.max(GROUND_Y + 1.2, object.position.y - 1.5 * visuals.shownSize);
    let { points } = trail;
    // In the shop the car stands still, so show what the trail would look like
    if (UI.showcase() === "trail-" + player) {
      points = Array.from({ length: TRAIL.points }, (_, i) => {
        const sway = Math.sin(i * 0.16 - now * 3) * i * 0.05;
        return { x: rear.x + back.x * i - back.z * sway, y: rear.y, z: rear.z + back.z * i + back.x * sway, born: now - (i / TRAIL.points) * TRAIL.seconds };
      });
      trail.points = [];
    } else {
      const last = points[0];
      const moved = last ? Math.hypot(rear.x - last.x, rear.z - last.z) : Infinity;
      if (moved > 30) points.length = 0; // back at the start, or swapped
      if (moved > TRAIL.step) points.unshift({ x: rear.x, y: rear.y, z: rear.z, born: now });
      while (points.length && (points.length > TRAIL.points - 1 || now - points[points.length - 1].born > TRAIL.seconds)) points.pop();
      // The first point always sticks to the car
      points = [{ x: rear.x, y: rear.y, z: rear.z, born: now }, ...points];
    }
    mesh.visible = points.length > 1;
    if (!mesh.visible) return;

    const { position, age } = mesh.geometry.attributes;
    points.forEach((point, i) => {
      const next = points[Math.min(points.length - 1, i + 1)], previous = points[Math.max(0, i - 1)];
      const dx = previous.x - next.x, dz = previous.z - next.z, length = Math.hypot(dx, dz) || 1;
      const old = Math.min(1, (now - point.born) / TRAIL.seconds);
      const width = TRAIL.width * visuals.shownSize * (style === 1 ? 1.1 - old * 0.7 : 1);
      const ax = (-dz / length) * width, az = (dx / length) * width;
      position.array.set([point.x - ax, point.y, point.z - az, point.x + ax, point.y, point.z + az], i * 6);
      age.array.set([old, old], i * 2);
    });
    position.needsUpdate = age.needsUpdate = true;
    mesh.geometry.setDrawRange(0, (points.length - 1) * 6);
  }
  animated.push((now) => [0, 1].forEach((player) => updateTrail(player, now)));

  // Goal shows. Every particle flies on its own; the graphics card works out where it
  // is from its start, speed and age, so a show costs almost nothing.
  const PARTY_SECONDS = 5;
  let party = null;
  function createParty() {
    const count = LOW ? 500 : 1100;
    const geometry = new THREE.BufferGeometry();
    // start = place and birth, speed = velocity and life, look = colour and size
    ["start", "speed", "look"].forEach((name) => geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * 4), 4)));
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const points = new THREE.Points(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: { uTime: time, uBorn: { value: -99 }, uDrag: { value: 1 }, uFall: { value: 10 }, uPaper: { value: 0 }, uSize: { value: 1 } },
        vertexShader: `
          uniform float uTime, uBorn, uDrag, uFall, uPaper, uSize;
          attribute vec4 start, speed, look;
          varying vec3 vColor;
          varying float vTurn;
          void main() {
            float t = uTime - uBorn - start.w, life = t / speed.w;
            float glide = (1.0 - exp(-uDrag * t)) / uDrag;
            vec3 place = start.xyz + speed.xyz * glide;
            // Paper soon falls at a steady speed, sparks go faster and faster
            place.y -= uPaper > 0.5 ? uFall * (t - glide) : 0.5 * uFall * t * t;
            float spin = start.x * 7.0 + start.w * 50.0 + speed.x;
            place.xz += uPaper * vec2(sin(t * 2.6 + spin), cos(t * 2.1 + spin)) * 2.5 * min(1.0, t);
            place.y = max(place.y, 1.2);
            vTurn = t * 5.0 + spin;
            float fade = uPaper > 0.5 ? 1.0 - smoothstep(0.8, 1.0, life) : (1.0 - life) * (1.0 - life);
            vColor = look.rgb * fade;
            vec4 mv = modelViewMatrix * vec4(place, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = max(1.5, look.w * uSize * projectionMatrix[1][1] / -mv.z);
            if (t < 0.0 || life > 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }`,
        fragmentShader: `
          uniform float uPaper;
          varying vec3 vColor;
          varying float vTurn;
          void main() {
            vec2 p = gl_PointCoord - 0.5;
            if (uPaper > 0.5) {
              // A turning rectangle
              float c = cos(vTurn * 0.6), s = sin(vTurn * 0.6);
              p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
              if (abs(p.x) > 0.36 || abs(p.y) > 0.24 * abs(cos(vTurn)) + 0.03) discard;
              gl_FragColor = vec4(vColor * (0.6 + 0.4 * abs(cos(vTurn))), 1.0);
            } else {
              float d = length(p) * 2.0;
              if (d > 1.0) discard;
              gl_FragColor = vec4(vColor * (1.0 - d) * (1.0 - d), 1.0);
            }
          }`,
        transparent: true, depthWrite: false,
      })
    );
    points.frustumCulled = false;
    points.layers.set(LAYER_MAIN_ONLY);
    points.visible = false;
    scene.add(points);
    animated.push((now) => (points.visible = now - points.material.uniforms.uBorn.value < PARTY_SECONDS));
    return { points, count };
  }

  function startParty({ party: kind, paint }, side) {
    if (kind === "crowd" || REDUCED_MOTION.matches) return;
    if (!party) party = createParty();
    const { points, count } = party, { uniforms } = points.material, { start, speed, look } = points.geometry.attributes;
    const paper = kind === "confetti";
    const team = new THREE.Color(paint.color).convertSRGBToLinear(), light = new THREE.Color(paint.glow[0]);
    const cream = new THREE.Color(0.9, 0.85, 0.7), gold = new THREE.Color(1, 0.55, 0.12), line = side * HALF_Z;
    const between = (low, high) => low + Math.random() * (high - low);
    const put = (i, [x, y, z, delay], [vx, vy, vz, life], color, strength, size) => {
      start.array.set([x, y, z, delay], i * 4);
      speed.array.set([vx, vy, vz, life], i * 4);
      look.array.set([color.r * strength, color.g * strength, color.b * strength, size], i * 4);
    };
    // Any direction, equally likely
    const direction = () => {
      const y = between(-1, 1), angle = between(0, Math.PI * 2), flat = Math.sqrt(1 - y * y);
      return [flat * Math.cos(angle), y, flat * Math.sin(angle)];
    };
    const bursts = Array.from({ length: 7 }, (_, i) => ({
      place: [between(-75, 75), between(62, 100), line - side * between(0, 45)], delay: i * 0.38 + between(0, 0.15), color: [light, light, gold][i % 3], power: between(42, 62),
    }));
    for (let i = 0; i < count; i++) {
      if (paper) {
        const end = i % 2 ? 1 : -1;
        put(i, [end * (ARENA.goalHalf + 12), 4, line - side * 8, between(0, 0.5)],
          [-end * between(8, 95), between(70, 165), -side * between(5, 90), between(3, 4.4)], [team, team, cream][i % 3], 1, between(1.6, 2.6));
      } else if (kind === "sparks") {
        put(i, [between(-1, 1) * ARENA.goalHalf, 2, line - side * 4, between(0, 2.6)],
          [between(-7, 7), between(30, 62), -side * between(0, 12), between(0.9, 1.7)], gold, between(3, 9), between(1.2, 2.2));
      } else {
        const { place, delay, color, power } = bursts[i % 7], [x, y, z] = direction(), force = power * between(0.82, 1);
        put(i, [...place, delay], [x * force, y * force, z * force, between(1.1, 1.9)], color, between(1.5, 4.5), between(1.8, 3));
      }
    }
    [start, speed, look].forEach((attribute) => (attribute.needsUpdate = true));
    const { blending } = points.material;
    points.material.blending = paper ? THREE.NormalBlending : THREE.AdditiveBlending;
    if (blending !== points.material.blending) points.material.needsUpdate = true;
    uniforms.uPaper.value = paper ? 1 : 0;
    uniforms.uDrag.value = paper ? 1.5 : kind === "sparks" ? 0.3 : 1.9;
    uniforms.uFall.value = paper ? 26 : kind === "sparks" ? 48 : 9;
    uniforms.uSize.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y / 2;
    uniforms.uBorn.value = time.value;
    points.visible = true;
  }

  // Draws every power-up effect behind the loading screen, tiny. Otherwise the
  // game would freeze for a moment when the first one appears in a match.
  let warmUp = null;
  function startWarmUp() {
    const group = new THREE.Group();
    const samples = Object.values(POWERS).map((power) => createBubble(power, 0, 0));
    samples.forEach((bubble) => group.add(bubble.object));
    const shield = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    dressBarrier(0, shield);
    group.add(shield);
    // The trails and goal shows as well, whatever the players have chosen
    trails[0] = createTrail();
    party = createParty();
    const { mesh } = trails[0], { points } = party;
    const extras = [new THREE.Mesh(mesh.geometry, mesh.material), new THREE.Points(points.geometry, points.material)];
    extras.forEach((object) => {
      object.layers.set(LAYER_MAIN_ONLY);
      group.add(object);
    });
    group.scale.setScalar(0.001);
    group.position.y = 20;
    group.traverse((object) => (object.frustumCulled = false));
    scene.add(group);
    setAura(0, "#ffffff");
    [0, 1].forEach((player) => setFrozen(player, true));
    let frames = 0;
    warmUp = function () {
      // The sky changes the shaders, so wait for it
      if (stats.sky && ++frames < 3) return;
      if (!stats.sky && stats.frames < 600) return;
      warmUp = null;
      setAura(0, null);
      [0, 1].forEach((player) => setFrozen(player, false));
      // Not disposed: three.js would throw the finished shaders away
      samples.forEach((bubble) => bubbles.delete(bubble));
      scene.remove(group);
    };
  }

  // ------------------------------------------------- sky and image lighting

  const SKY_COLOR = [0.46, 0.58, 0.6];
  function createSky() {
    const generator = new THREE.PMREMGenerator(renderer);
    generator.compileEquirectangularShader();
    new THREE.RGBELoader()
      .setDataType(THREE.HalfFloatType)
      .load("./images/pbr/belfast_sunset_puresky.hdr", (texture) => {
        texture.mapping = THREE.EquirectangularReflectionMapping;
        texture.wrapS = THREE.RepeatWrapping;
        const sky = new THREE.Mesh(
          new THREE.SphereBufferGeometry(2400, 48, 24),
          new THREE.MeshBasicMaterial({ map: texture, side: THREE.BackSide, depthWrite: false, fog: false })
        );
        sky.material.color.fromArray(SKY_COLOR);
        // Tall windows show the sky next to the sun. Without a limit its glow would cover the whole picture.
        sky.material.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
            diffuseColor.rgb *= min(1.0, 1.4 / max(1e-4, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b))));`);
        };
        sky.rotation.y = Math.PI / 4; // keeps the sun disc itself out of all four views
        sky.renderOrder = 2; // last, only where nothing else is
        sky.frustumCulled = false;
        scene.add(sky);
        scene.environment = generator.fromEquirectangular(texture).texture;
        generator.dispose();
        stats.sky = true;
      });
    // Soft bounce light, so that shadows are never completely black
    scene.add(new THREE.HemisphereLight(0x6f86b8, 0x1c1e24, 0.9));
  }

  // -------------------------------------------------------- post processing

  const FULLSCREEN_VERTEX = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

  function fullscreenPass(fragmentShader, uniforms, defines) {
    const material = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX, fragmentShader, uniforms, defines: defines || {},
      depthTest: false, depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneBufferGeometry(2, 2), material);
    quad.frustumCulled = false;
    const quadScene = new THREE.Scene();
    quadScene.add(quad);
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    return {
      uniforms: material.uniforms,
      render(target) {
        renderer.setRenderTarget(target);
        renderer.render(quadScene, quadCamera);
      },
    };
  }

  // 5. Marches through the air above the pitch and adds up the light of the
  //    four floodlights, using their shadow maps so that objects cut the beams
  const VOLUMETRIC_FRAGMENT = `
    #include <common>
    ${LAMP_GLSL}
    varying vec2 vUv;
    uniform sampler2D tDepth;
    uniform mat4 uInverseViewProjection;
    uniform vec3 uCamera;
    uniform float uConeCos, uPenumbraCos, uDecay, uTime, uDensity;

    float hash(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.zyx + 31.32);
      return fract((p.x + p.y) * p.z);
    }
    float noise3(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
        mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    float beam(int i, vec3 p, vec3 ray, vec3 position, vec3 direction) {
      vec3 toPoint = p - position;
      float d = length(toPoint);
      toPoint /= d;
      float cone = smoothstep(uConeCos, uPenumbraCos, dot(toPoint, direction));
      if (cone == 0.0) return 0.0;
      // Mist scatters light mostly forwards (Henyey-Greenstein, g = 0.45)
      float g = 0.45;
      float phase = (1.0 - g * g) / pow(1.0 + g * g + 2.0 * g * dot(ray, toPoint) * -1.0, 1.5) * 0.0796;
      return cone * phase * pow(max(d, 5.0), -uDecay);
    }
    float mist(vec3 p) {
      return exp(-p.y / 42.0) * (0.45 + 1.1 * noise3(p * 0.035 + vec3(uTime * 0.12, -uTime * 0.03, uTime * 0.07)));
    }
    void main() {
      float depth = texture2D(tDepth, vUv).x;
      vec4 world = uInverseViewProjection * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
      world.xyz /= world.w;
      vec3 ray = world.xyz - uCamera;
      float sceneDistance = length(ray);
      ray /= sceneDistance;

      // Only the volume around the arena contains lit mist
      vec3 inverseRay = 1.0 / ray;
      vec3 a = (vec3(-${OUTER.x.toFixed(1)}, 0.0, -${OUTER.z.toFixed(1)}) - uCamera) * inverseRay;
      vec3 b = (vec3(${OUTER.x.toFixed(1)}, 84.0, ${OUTER.z.toFixed(1)}) - uCamera) * inverseRay;
      vec3 lo = min(a, b), hi = max(a, b);
      float start = max(max(max(lo.x, lo.y), lo.z), 0.0);
      float end = min(min(min(hi.x, hi.y), hi.z), sceneDistance);
      if (end <= start) { gl_FragColor = vec4(0.0); return; }

      float stepSize = (end - start) / float(STEPS);
      // Interleaved gradient noise hides the steps; the blur afterwards removes it
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      vec3 sum = vec3(0.0);
      for (int s = 0; s < STEPS; s++) {
        vec3 p = uCamera + ray * (start + (float(s) + jitter) * stepSize);
        vec3 light = vec3(0.0);
        float glow;
        glow = beam(0, p, ray, uLightPosition[0], uLightDirection[0]);
        if (glow > 0.0) light += uLightColor[0] * glow * lit(tShadow0, uShadowMatrix[0], p);
        glow = beam(1, p, ray, uLightPosition[1], uLightDirection[1]);
        if (glow > 0.0) light += uLightColor[1] * glow * lit(tShadow1, uShadowMatrix[1], p);
        glow = beam(2, p, ray, uLightPosition[2], uLightDirection[2]);
        if (glow > 0.0) light += uLightColor[2] * glow * lit(tShadow2, uShadowMatrix[2], p);
        glow = beam(3, p, ray, uLightPosition[3], uLightDirection[3]);
        if (glow > 0.0) light += uLightColor[3] * glow * lit(tShadow3, uShadowMatrix[3], p);
        if (light.r > 0.0) sum += light * mist(p) * stepSize;
      }
      gl_FragColor = vec4(sum * uDensity, 1.0);
    }`;

  const BLUR_FRAGMENT = `
    varying vec2 vUv;
    uniform sampler2D tInput;
    uniform vec2 uStep;
    void main() {
      vec3 c = texture2D(tInput, vUv).rgb * 0.227027;
      c += (texture2D(tInput, vUv + uStep * 1.3846).rgb + texture2D(tInput, vUv - uStep * 1.3846).rgb) * 0.3162162;
      c += (texture2D(tInput, vUv + uStep * 3.2308).rgb + texture2D(tInput, vUv - uStep * 3.2308).rgb) * 0.0702703;
      gl_FragColor = vec4(c, 1.0);
    }`;

  // 4. Bloom: the bright parts of the picture, blurred at five sizes. The offsets lie
  //    between two pixels, so that every sample reads both of them at once.

  // Reads all 4 x 4 pixels it stands for (in pairs), so that a glint does not flicker
  // as it moves. Brighter samples weigh less: a lamp is bright all over and keeps its
  // glow, but a tiny glint or a thin bright edge does not outshine everything else.
  const BRIGHT_FRAGMENT = `
    varying vec2 vUv;
    uniform sampler2D tScene, tBeams;
    uniform vec2 uTexel;
    vec4 glow(vec2 offset, vec3 beams) {
      vec3 color = clamp(texture2D(tScene, vUv + offset * uTexel).rgb + beams, 0.0, 60.0);
      float luma = dot(color, vec3(0.299, 0.587, 0.114));
      color *= smoothstep(${SETTINGS.bloom.threshold.toFixed(2)}, ${(SETTINGS.bloom.threshold + 0.01).toFixed(2)}, luma);
      return vec4(color, 1.0) / (1.0 + luma);
    }
    void main() {
      vec3 beams = texture2D(tBeams, vUv).rgb;
      vec4 sum = glow(vec2(-1.0, -1.0), beams) + glow(vec2(1.0, -1.0), beams)
               + glow(vec2(-1.0, 1.0), beams) + glow(vec2(1.0, 1.0), beams);
      gl_FragColor = vec4(sum.rgb / sum.a, 1.0);
    }`;

  // Looks down on the pitch, at the height of the grass
  const SHADE_FRAGMENT = `
    ${LAMP_GLSL}
    varying vec2 vUv;
    void main() {
      vec3 p = vec3((vUv.x - 0.5) * ${(HALF_X * 2).toFixed(1)}, ${(GROUND_Y + 0.9).toFixed(1)}, (vUv.y - 0.5) * ${(HALF_Z * 2).toFixed(1)});
      gl_FragColor = vec4(lit(tShadow0, uShadowMatrix[0], p), lit(tShadow1, uShadowMatrix[1], p),
                          lit(tShadow2, uShadowMatrix[2], p), lit(tShadow3, uShadowMatrix[3], p));
    }`;

  function bloomBlurFragment(radius) {
    const weights = Array.from({ length: radius }, (_, i) => Math.exp((-0.5 * i * i) / (radius * radius)));
    const sum = weights.reduce((a, b) => a + 2 * b, -weights[0]);
    const lines = [`vec3 c = texture2D(tInput, vUv).rgb * ${(weights[0] / sum).toFixed(6)};`];
    for (let i = 1; i < radius; i += 2) {
      const near = weights[i], far = weights[i + 1] || 0, offset = (i + far / (near + far)).toFixed(4);
      lines.push(`c += (texture2D(tInput, vUv + uStep * ${offset}).rgb + texture2D(tInput, vUv - uStep * ${offset}).rgb) * ${((near + far) / sum).toFixed(6)};`);
    }
    return `
      varying vec2 vUv;
      uniform sampler2D tInput;
      uniform vec2 uStep;
      void main() {
        ${lines.join("\n        ")}
        gl_FragColor = vec4(c, 1.0);
      }`;
  }
  const BLOOM_SIZES = [3, 5, 7, 9, 11]; // blur radius of each size, in its own pixels
  const BLOOM_SUM_FRAGMENT = `
    varying vec2 vUv;
    uniform sampler2D ${BLOOM_SIZES.map((_, i) => "tBlur" + i).join(", ")};
    void main() {
      vec3 sum = ${BLOOM_SIZES.map((_, i) => {
        const weight = 1 - i * 0.2, { radius, strength } = SETTINGS.bloom;
        return `texture2D(tBlur${i}, vUv).rgb * ${((weight + (1.2 - 2 * weight) * radius) * strength).toFixed(4)}`;
      }).join(" + ")};
      gl_FragColor = vec4(sum, 1.0);
    }`;

  // 6. Puts the scene, the beams and the bloom together and turns them into a finished
  //    sRGB image, all in one go
  const GRADE_FRAGMENT = `
    varying vec2 vUv;
    uniform sampler2D tScene, tBeams, tBloom;
    uniform float uExposure, uContrast, uSaturation, uVignette, uGrain, uTime, uAspect;
    uniform vec3 uLift, uGamma, uGain, uShadowTint, uHighlightTint;

    // ACES filmic curve (fit by Stephen Hill)
    vec3 aces(vec3 color) {
      const mat3 inputMatrix = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
      const mat3 outputMatrix = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
      color = inputMatrix * color;
      vec3 a = color * (color + 0.0245786) - 0.000090537;
      vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
      return clamp(outputMatrix * (a / b), 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) {
      return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    }
    void main() {
      vec3 color = clamp(texture2D(tScene, vUv).rgb + texture2D(tBeams, vUv).rgb, 0.0, 60.0);
      color = (color + texture2D(tBloom, vUv).rgb) * uExposure;
      vec2 centred = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.35), 1.0);
      color *= mix(1.0, smoothstep(0.95, 0.25, length(centred)), uVignette);

      color = toSRGB(aces(color));
      color = pow(max(color * uGain + uLift * (1.0 - color), 0.0), 1.0 / uGamma);
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      // Split toning: cool shadows, warm highlights
      color += uShadowTint * (1.0 - smoothstep(0.0, 0.5, luma)) + uHighlightTint * smoothstep(0.45, 1.0, luma);
      color = mix(vec3(luma), color, uSaturation);
      color = mix(color, color * color * (3.0 - 2.0 * color), uContrast);

      float grain = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      gl_FragColor = vec4(clamp(color + grain * uGrain, 0.0, 1.0), 1.0);
    }`;

  // Gives a render target colours of 4 instead of 8 bytes per pixel, which is as good to
  // the eye and much less to move around. three.js r120 has no name for this format, so
  // the storage is replaced here. To be called after every change of the size.
  function packColors(target) {
    const gl = renderer.getContext(), { properties, state } = renderer;
    if (!renderer.capabilities.isWebGL2 || !gl.getExtension("EXT_color_buffer_float")) return;
    target.depthBuffer = true;
    renderer.setRenderTarget(target); // creates the storage
    const { width, height, samples } = target, buffer = properties.get(target).__webglColorRenderbuffer;
    state.bindTexture(gl.TEXTURE_2D, properties.get(target.texture).__webglTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R11F_G11F_B10F, width, height, 0, gl.RGB, gl.HALF_FLOAT, null);
    if (target.texture.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    if (buffer) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(samples, gl.getParameter(gl.MAX_SAMPLES)), gl.R11F_G11F_B10F, width, height);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      // Nobody reads the depth afterwards, so three.js does not have to copy it
      target.depthBuffer = false;
    }
    state.bindTexture(gl.TEXTURE_2D, null);
    renderer.setRenderTarget(null);
  }

  function Pipeline() {
    const hdr = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, stencilBuffer: false,
    };
    const flat = Object.assign({}, hdr, { depthBuffer: false });
    const isWebGL2 = renderer.capabilities.isWebGL2;
    // Two samples per pixel give smooth edges (FXAA does the rest). A slow computer
    // draws into the plain target instead. Only the one in use takes up memory.
    const plainTarget = new THREE.WebGLRenderTarget(4, 4, hdr);
    const smoothTarget = isWebGL2 ? new THREE.WebGLMultisampleRenderTarget(4, 4, hdr) : plainTarget;
    if (isWebGL2) smoothTarget.samples = 2;
    let sceneTarget = smoothTarget;
    const depthTarget = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    depthTarget.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    const beamsA = new THREE.WebGLRenderTarget(4, 4, flat);
    const beamsB = new THREE.WebGLRenderTarget(4, 4, flat);
    const graded = new THREE.WebGLRenderTarget(4, 4, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false,
    });
    const depthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
    const reflection = new PlanarReflection(4, 4);

    const volumetric = fullscreenPass(VOLUMETRIC_FRAGMENT, Object.assign({}, lampUniforms, {
      tDepth: { value: depthTarget.depthTexture },
      uInverseViewProjection: { value: new THREE.Matrix4() },
      uCamera: { value: camera.position },
      uConeCos: { value: Math.cos(0.62) },
      uPenumbraCos: { value: Math.cos(0.3) },
      uDecay: { value: 2.0 },
      uDensity: { value: 0.05 },
      uTime: time,
    }), { STEPS: SETTINGS.volumetricSteps });
    // Every blade of grass would have to search four big shadow maps. One small map
    // of the pitch gives the same answer, and it only changes with the shadows.
    const shade = fullscreenPass(SHADE_FRAGMENT, lampUniforms);
    const shadeTarget = new THREE.WebGLRenderTarget(HALF_X * 3, HALF_Z * 3, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false,
    });
    shared.shade.value = shadeTarget.texture;
    const blur = fullscreenPass(BLUR_FRAGMENT, { tInput: { value: null }, uStep: { value: new THREE.Vector2() } });

    const bright = fullscreenPass(BRIGHT_FRAGMENT, {
      tScene: { value: sceneTarget.texture }, tBeams: { value: beamsA.texture }, uTexel: { value: new THREE.Vector2() },
    });
    const brightTarget = new THREE.WebGLRenderTarget(4, 4, flat), bloomTarget = new THREE.WebGLRenderTarget(4, 4, flat);
    const bloomLevels = BLOOM_SIZES.map((radius) => ({
      a: new THREE.WebGLRenderTarget(4, 4, flat),
      b: new THREE.WebGLRenderTarget(4, 4, flat),
      pass: fullscreenPass(bloomBlurFragment(radius), { tInput: { value: null }, uStep: { value: new THREE.Vector2() } }),
    }));
    const bloomSum = fullscreenPass(
      BLOOM_SUM_FRAGMENT, Object.fromEntries(bloomLevels.map(({ b }, i) => ["tBlur" + i, { value: b.texture }]))
    );
    function renderBloom() {
      bright.render(brightTarget);
      let input = brightTarget;
      bloomLevels.forEach(({ a, b, pass: { uniforms, render } }) => {
        uniforms.tInput.value = input.texture;
        uniforms.uStep.value.set(1 / a.width, 0);
        render(a);
        uniforms.tInput.value = a.texture;
        uniforms.uStep.value.set(0, 1 / a.height);
        render(b);
        input = b;
      });
      bloomSum.render(bloomTarget);
    }

    const grade = fullscreenPass(GRADE_FRAGMENT, {
      tScene: { value: sceneTarget.texture }, tBeams: { value: beamsA.texture }, tBloom: { value: bloomTarget.texture },
      uExposure: { value: SETTINGS.exposure },
      uLift: { value: new THREE.Vector3(0.0, 0.004, 0.012) },
      uGamma: { value: new THREE.Vector3(1.0, 1.0, 1.02) },
      uGain: { value: new THREE.Vector3(1.03, 1.0, 0.97) },
      uShadowTint: { value: new THREE.Vector3(-0.012, 0.0, 0.02) },
      uHighlightTint: { value: new THREE.Vector3(0.02, 0.006, -0.018) },
      uContrast: { value: 0.28 },
      uSaturation: { value: 1.08 },
      uVignette: { value: 0.55 },
      uGrain: { value: 0.022 },
      uAspect: { value: 1 },
      uTime: time,
    });
    const antialias = fullscreenPass(
      THREE.FXAAShader.fragmentShader, THREE.UniformsUtils.clone(THREE.FXAAShader.uniforms)
    );
    antialias.uniforms.tDiffuse.value = graded.texture;

    this.setSize = function (light) {
      const other = light ? smoothTarget : plainTarget;
      sceneTarget = light ? plainTarget : smoothTarget;
      if (other !== sceneTarget) other.dispose();
      [bright, grade].forEach(({ uniforms }) => (uniforms.tScene.value = sceneTarget.texture));
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      const w = size.x, h = size.y, hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
      const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4);
      [sceneTarget, graded].forEach((target) => target.setSize(w, h));
      [depthTarget, beamsA, beamsB, brightTarget, bloomTarget].forEach((target) => target.setSize(bw, bh));
      reflection.setSize(hw, hh);
      [sceneTarget, reflection.target].forEach(packColors);
      bloomLevels.forEach(({ a, b }, i) => {
        [a, b].forEach((target) => target.setSize(Math.max(1, Math.round(bw / 2 ** i)), Math.max(1, Math.round(bh / 2 ** i))));
      });
      antialias.uniforms.resolution.value.set(1 / w, 1 / h);
      bright.uniforms.uTexel.value.set(1 / w, 1 / h);
      grade.uniforms.uAspect.value = w / h;
      flashScale.value = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
    };

    this.render = function () {
      // The shadows and the reflection take turns. A reflection from the frame before
      // still fits, because the ground remembers where its picture was taken from.
      const first = lamps.some(({ shadow }) => !shadow.map), turn = stats.frames % 2 === 0;
      if (first || turn) {
        renderer.shadowMap.needsUpdate = true;
        lamps.forEach(({ shadow }) => (shadow.needsUpdate = true));
      }
      if (first || !turn) reflection.render();

      const background = scene.overrideMaterial;
      scene.overrideMaterial = depthMaterial;
      camera.layers.disable(LAYER_MAIN_ONLY);
      renderer.setRenderTarget(depthTarget);
      renderer.clear();
      renderer.render(scene, camera);
      scene.overrideMaterial = background;
      if (first || turn) {
        lamps.forEach((lamp, i) => (lampUniforms["tShadow" + i].value = lamp.shadow.map.texture));
        shade.render(shadeTarget);
      }

      camera.layers.enable(LAYER_MAIN_ONLY);
      renderer.setRenderTarget(sceneTarget);
      renderer.clear();
      renderer.render(scene, camera);
      stats.triangles = renderer.info.render.triangles;

      const u = volumetric.uniforms;
      u.uInverseViewProjection.value
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .getInverse(u.uInverseViewProjection.value);
      volumetric.render(beamsA);
      for (let i = 0; i < 2; i++) {
        blur.uniforms.tInput.value = beamsA.texture;
        blur.uniforms.uStep.value.set((i + 1) / beamsA.width, 0);
        blur.render(beamsB);
        blur.uniforms.tInput.value = beamsB.texture;
        blur.uniforms.uStep.value.set(0, (i + 1) / beamsA.height);
        blur.render(beamsA);
      }
      renderBloom();
      grade.render(graded);
      antialias.render(null);
    };
  }

  // ---------------------------------------------------------- frame control

  // Used from top to bottom when the computer cannot keep up. "Light" steps draw less
  // grass and leave the edges to FXAA, which helps where fewer pixels alone do not.
  const STEPS = [
    { resolution: 1 },
    { resolution: 0.88 },
    { resolution: 0.88, light: true, grass: 0.6 },
    { resolution: 0.77, light: true, grass: 0.6 },
    { resolution: 0.68, light: true, grass: 0.45 },
    { resolution: 0.6, light: true, grass: 0.45 },
  ];
  const stats = { frames: 0, fps: 0, step: 0 };
  let lastFrame = 0, slowTime = 0, slowFrames = 0;

  function resize() {
    const { resolution, light } = STEPS[stats.step];
    camera.aspect = window.innerWidth / window.innerHeight;
    // Narrow windows get a wider lens, so that the whole pitch stays in view
    const half = Math.tan((35 * Math.PI) / 360) * Math.max(1, 1.5 / camera.aspect);
    camera.fov = Math.min(100, (Math.atan(half) * 360) / Math.PI);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, SETTINGS.maxPixelRatio) * resolution);
    renderer.setSize(window.innerWidth, window.innerHeight);
    pipeline.setSize(light);
  }

  function setStep(step) {
    stats.step = Math.max(0, Math.min(STEPS.length - 1, step));
    thinGrass(STEPS[stats.step].grass || 1);
    resize();
  }

  // Goes down step by step when the computer cannot keep up, and up again once
  // there is room, for example after another program closes
  let smoothTime = 0, patience = 8000, raisedAt = 0;
  let fullFps = 0, noGain = 0; // at full detail, and how often the lowest step was no faster
  function adaptQuality(now) {
    const delta = now - lastFrame;
    lastFrame = now;
    if (delta > 250 || stats.frames < 90) return; // loading, or a background tab
    slowTime += delta;
    if (++slowFrames < 45 && slowTime < 1500) return;
    const elapsed = slowTime;
    stats.fps = Math.round((1000 * slowFrames) / slowTime);
    slowTime = slowFrames = 0;
    if (QUALITY === "high" || noGain >= 3) return;

    smoothTime = stats.fps >= 58 ? smoothTime + elapsed : 0;
    if (stats.fps < 54 && stats.step < STEPS.length - 1) {
      // A better picture that did not last: wait longer before the next try
      if (raisedAt && now - raisedAt < 10000) patience = Math.min(120000, patience * 2);
      raisedAt = 0;
      if (stats.step === 0) fullFps = stats.fps;
      setStep(stats.step + (stats.fps < 35 ? 2 : 1));
    } else if (stats.fps < 54) {
      // Less detail did not help at all: the browser itself holds the frame rate down,
      // for example to save the battery. Then the full picture costs nothing.
      noGain = stats.fps < fullFps * 1.1 ? noGain + 1 : 0;
      if (noGain >= 3) setStep(0);
    } else if (smoothTime > patience && stats.step > 0) {
      smoothTime = 0;
      raisedAt = now;
      setStep(stats.step - 1);
    }
  }

  return {
    stats,
    dressLevel,
    setBoards,
    setLooks,
    setBall,
    celebrate,
    dressRobot,
    dressBall,
    createFloodlight,
    createBubble,
    setAura,
    setFrozen,
    dressBarrier,
    removeBall,
    createShockwave,
    setGoalOwners,
    warnGoals,
    setDark,
    get pipeline() { return pipeline; },
    setStep,

    createRenderer() {
      speedUpLighting();
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
      renderer.physicallyCorrectLights = true;
      renderer.autoClear = false;
      renderer.info.autoReset = true;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.setClearColor(0x05070c);
      return renderer;
    },

    // Call once the scene has its lights, level and cars
    start(mainCamera) {
      camera = mainCamera;
      createSky();
      pipeline = new Pipeline();
      resize();
      startWarmUp();
      window.addEventListener("resize", resize);
    },

    setScene(mainScene) {
      scene = mainScene;
    },

    render(now) {
      time.value = now / 1000;
      animated.forEach((update) => update(time.value));
      tracked.forEach(({ object, radius }, i) => {
        const p = object.position;
        shared.pushers.value[i].set(p.x, p.y, p.z, radius);
      });
      if (excitement.value > 0) {
        excitement.value = Math.max(0, excitement.value - Math.min(0.1, (now - lastFrame) / 1000) / 4);
        if (excitement.value === 0) drawBoards(matchBoards());
      }
      headlights.forEach((beam, i) => {
        beam.updateWorldMatrix(true, false);
        beam.target.updateWorldMatrix(true, false);
        const from = lampUniforms.uBeamPosition.value[i].setFromMatrixPosition(beam.matrixWorld);
        lampUniforms.uBeamDirection.value[i].setFromMatrixPosition(beam.target.matrixWorld).sub(from).normalize();
      });
      setDetail(camera.position.y < 90);
      pipeline.render();
      if (warmUp) warmUp();
      stats.frames++;
      adaptQuality(now);
    },
  };
})();
