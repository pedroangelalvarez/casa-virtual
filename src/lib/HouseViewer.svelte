<script>
  import { onMount } from 'svelte';
  import * as THREE from 'three';
  import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
  import { Octree } from 'three/examples/jsm/math/Octree.js';
  import { Capsule } from 'three/examples/jsm/math/Capsule.js';
  import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
  import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
  import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
  import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
  import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
  import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

  let container;
  let message = 'Preparando recorrido…';
  let renderer;
  let camera;
  let controls;
  let animationFrame;
  let isMobile = false;
  let isLocked = false;
  let mobileTourActive = false;
  let lookPointerId = null;
  let lastTouchX = 0;
  let lastTouchY = 0;

  const keys = new Set();
  const worldOctree = new Octree();
  const playerVelocity = new THREE.Vector3();
  const playerCollider = new Capsule(
    new THREE.Vector3(0, 0.35, 0),
    new THREE.Vector3(0, 1.65, 0),
    0.35
  );
  const spawn = new THREE.Vector3(0, 1.65, 4);
  let playerOnFloor = false;

  // Posiciones de las luces de Blender convertidas a coordenadas glTF: (x, z, -y).
  const INTERIOR_SPOTS = [
    { pos: [3.37, 2.37, 2.05], weight: 1 },
    { pos: [-2.96, 2.37, -4.44], weight: 3 },
    { pos: [-3.54, 2.37, -8.8], weight: 2 },
    { pos: [-5.32, 2.37, -15.45], weight: 2 },
    { pos: [-0.84, 2.37, -11.95], weight: 2 },
    { pos: [-0.54, 2.37, -14.98], weight: 2 },
    { pos: [-6.11, 2.37, -19.78], weight: 2 },
    { pos: [-1.35, 2.37, -20.85], weight: 2 },
    { pos: [-2.62, 2.37, -26.33], weight: 5 },
    { pos: [-1.89, 2.37, 0.93], weight: 2 }
  ];

  const INTERIOR_APLIQUES = [
    [1.63, 2.1, -13.27],
    [3.85, 2.1, 3.35],
    [-7.84, 2.1, -23.49],
    [-8.54, 2.1, -27.55],
    [-4.76, 2.1, -12.49],
    [1.08, 2.1, -17.63],
    [-6.71, 2.1, -29.34],
    [-4.54, 2.1, -25.53]
  ];

  const MATERIAL_COLOR_FIXES = {
    Alacena_Nogal: 0x5a3a24,
    DET_Walnut_Cabinet: 0x6b4526,
    DET_Marble_White_Gray: 0xcfcdc8
  };

  function isGlassMaterial(material) {
    if (!material?.name || /ceramic/i.test(material.name)) return false;
    return /vidrio|glass|transluc|auto_10/i.test(material.name);
  }


  export function start() {
    if (isMobile) {
      mobileTourActive = true;
      message = 'Recorrido táctil activo';
      return;
    }
    controls?.lock();
  }

  export function resetPlayer() {
    playerVelocity.set(0, 0, 0);
    playerCollider.start.set(spawn.x, spawn.y - 1.3, spawn.z);
    playerCollider.end.copy(spawn);
    camera?.position.copy(playerCollider.end);
  }

  export function resetToMenu() {
    mobileTourActive = false;
    lookPointerId = null;
    controls?.unlock();
    resetPlayer();
    message = 'Posición reiniciada';
  }

  function pressControl(event, code) {
    event.preventDefault();
    event.stopPropagation();
    keys.add(code);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function releaseControl(event, code) {
    event.preventDefault();
    event.stopPropagation();
    keys.delete(code);
  }

  function startLooking(event) {
    if (!isMobile || !mobileTourActive || event.pointerType !== 'touch') return;
    lookPointerId = event.pointerId;
    lastTouchX = event.clientX;
    lastTouchY = event.clientY;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function lookAround(event) {
    if (event.pointerId !== lookPointerId) return;
    const deltaX = event.clientX - lastTouchX;
    const deltaY = event.clientY - lastTouchY;
    camera.rotation.y -= deltaX * 0.008;
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - deltaY * 0.008, -1.45, 1.45);
    lastTouchX = event.clientX;
    lastTouchY = event.clientY;
  }

  function stopLooking(event) {
    if (event.pointerId === lookPointerId) lookPointerId = null;
  }

  function makeFallbackHouse(scene) {
    const group = new THREE.Group();
    const concrete = new THREE.MeshStandardMaterial({ color: 0xb8b5ae, roughness: 0.82 });
    const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.92 });
    const addBox = (width, height, depth, x, y, z, material = concrete) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    };

    addBox(18, 0.2, 14, 0, -0.1, 0, floorMaterial);
    addBox(18, 3.2, 0.25, 0, 1.6, -7);
    addBox(18, 3.2, 0.25, 0, 1.6, 7);
    addBox(0.25, 3.2, 14, -9, 1.6, 0);
    addBox(0.25, 3.2, 14, 9, 1.6, 0);
    addBox(0.25, 3.2, 5, -2.5, 1.6, -4.5);
    addBox(0.25, 3.2, 4.5, -2.5, 1.6, 3.5);
    addBox(5, 3.2, 0.25, 2.25, 1.6, 1.2);
    addBox(0.25, 3.2, 3.5, 4.8, 1.6, -3.25);
    scene.add(group);
    return group;
  }

  function addLights(scene, compact) {
    scene.add(new THREE.HemisphereLight(0xd7e3ff, 0x2a2118, compact ? 0.35 : 0.45));

    // Sol de Blender: dirección (-0.383, -0.643, -0.663) en coordenadas glTF.
    const sunTarget = new THREE.Vector3(-2, 1, -14);
    const sunDirection = new THREE.Vector3(-0.383, -0.643, -0.663).normalize();
    const sun = new THREE.DirectionalLight(0xfff1da, compact ? 1.8 : 2.4);
    sun.position.copy(sunTarget).addScaledVector(sunDirection, -45);
    sun.target.position.copy(sunTarget);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -32;
    sun.shadow.camera.right = 32;
    sun.shadow.camera.top = 32;
    sun.shadow.camera.bottom = -32;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 90;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);

    // Downlights cálidos en las posiciones de los spots de Blender.
    const spots = compact ? INTERIOR_SPOTS.filter((_, index) => index % 2 === 0) : INTERIOR_SPOTS;
    for (const { pos, weight } of spots) {
      const light = new THREE.SpotLight(0xffd9a6, 45 + weight * 45, 11, 1.18, 0.75, 2);
      light.position.set(pos[0], pos[1], pos[2]);
      light.target.position.set(pos[0], 0, pos[2]);
      light.castShadow = !compact;
      light.shadow.mapSize.set(512, 512);
      light.shadow.camera.near = 0.25;
      light.shadow.camera.far = 9;
      light.shadow.bias = -0.0006;
      light.shadow.normalBias = 0.03;
      scene.add(light, light.target);
    }

    // Apliques de pared (point lights suaves, sin sombras).
    const apliques = compact ? INTERIOR_APLIQUES.filter((_, index) => index % 2 === 0) : INTERIOR_APLIQUES;
    for (const pos of apliques) {
      const light = new THREE.PointLight(0xffcf9e, compact ? 6 : 9, 4.5, 2);
      light.position.set(pos[0], pos[1], pos[2]);
      scene.add(light);
    }

    // Luz de la alacena (luces de área + LED de Blender).
    const alacena = new THREE.PointLight(0xffc98a, compact ? 10 : 18, 5.5, 2);
    alacena.position.set(-5.96, 1.71, -14.99);
    scene.add(alacena);
  }

  function prepareModel(model) {
    const glassCache = new Map();

    const tuneMaterial = (material) => {
      if (!material) return material;

      const fixedColor = MATERIAL_COLOR_FIXES[material.name];
      if (fixedColor !== undefined) material.color.setHex(fixedColor);

      if (isGlassMaterial(material)) {
        if (glassCache.has(material.uuid)) return glassCache.get(material.uuid);
        const glass = new THREE.MeshPhysicalMaterial({
          name: material.name,
          color: material.color.clone(),
          metalness: 0,
          roughness: Math.min(material.roughness ?? 0.1, 0.18),
          transmission: 0.95,
          thickness: 0.03,
          ior: 1.5,
          transparent: true,
          opacity: 1,
          side: material.side,
          depthWrite: false,
          envMapIntensity: 1.2
        });
        glassCache.set(material.uuid, glass);
        return glass;
      }

      material.needsUpdate = true;
      return material;
    };

    model.traverse((node) => {
      if (!node.isMesh) return;
      node.castShadow = true;
      node.receiveShadow = true;
      if (Array.isArray(node.material)) {
        node.material = node.material.map(tuneMaterial);
      } else {
        node.material = tuneMaterial(node.material);
      }
    });

    const spawnMarker = model.getObjectByName('Spawn');
    if (spawnMarker) spawn.copy(spawnMarker.getWorldPosition(new THREE.Vector3()));
  }

  function playerCollisions() {
    const result = worldOctree.capsuleIntersect(playerCollider);
    playerOnFloor = false;
    if (!result) return;

    playerOnFloor = result.normal.y > 0;
    if (!playerOnFloor) {
      playerVelocity.addScaledVector(result.normal, -result.normal.dot(playerVelocity));
    } else {
      playerVelocity.y = 0;
    }
    playerCollider.translate(result.normal.multiplyScalar(result.depth));
  }

  function getForwardVector(target) {
    camera.getWorldDirection(target);
    target.y = 0;
    target.normalize();
    return target;
  }

  function getSideVector(target) {
    camera.getWorldDirection(target);
    target.y = 0;
    target.normalize();
    target.cross(camera.up);
    return target;
  }

  function movePlayer(delta) {
    const damping = Math.exp(-8 * delta) - 1;
    playerVelocity.addScaledVector(playerVelocity, damping);
    if (!playerOnFloor) playerVelocity.y -= 24 * delta;

    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 14 : 7.5;
    const forward = new THREE.Vector3();
    const side = new THREE.Vector3();
    if (keys.has('KeyW')) playerVelocity.add(getForwardVector(forward).multiplyScalar(speed * delta));
    if (keys.has('KeyS')) playerVelocity.add(getForwardVector(forward).multiplyScalar(-speed * delta));
    if (keys.has('KeyA')) playerVelocity.add(getSideVector(side).multiplyScalar(-speed * delta));
    if (keys.has('KeyD')) playerVelocity.add(getSideVector(side).multiplyScalar(speed * delta));

    const deltaPosition = playerVelocity.clone().multiplyScalar(delta);
    playerCollider.translate(deltaPosition);
    playerCollisions();
    camera.position.copy(playerCollider.end);

    if (camera.position.y < -15) resetPlayer();
  }

  onMount(() => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x272c33);
    scene.fog = null;

    camera = new THREE.PerspectiveCamera(70, 1, 0.05, 200);
    camera.rotation.order = 'YXZ';
    camera.position.copy(spawn);

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // La escena y las luces son estáticas: las sombras se calculan una vez.
    renderer.shadowMap.autoUpdate = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = environment;
    scene.environmentIntensity = 0.45;
    pmrem.dispose();

    controls = new PointerLockControls(camera, renderer.domElement);
    controls.addEventListener('lock', () => {
      isLocked = true;
      message = 'Recorrido activo';
    });
    controls.addEventListener('unlock', () => {
      isLocked = false;
      keys.clear();
      message = 'Cursor liberado — pulsa Iniciar recorrido para continuar';
    });

    const mobileQuery = window.matchMedia('(max-width: 900px) and (pointer: coarse)');
    const updateDevice = () => isMobile = mobileQuery.matches;
    updateDevice();
    mobileQuery.addEventListener('change', updateDevice);

    addLights(scene, isMobile);

    let composer = null;
    let gtaoPass = null;
    if (!isMobile) {
      const { width, height } = container.getBoundingClientRect();
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      gtaoPass = new GTAOPass(scene, camera, Math.max(width, 1), Math.max(height, 1));
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.8;
      gtaoPass.updateGtaoMaterial({
        radius: 0.35,
        distanceExponent: 1.0,
        thickness: 1.0,
        scale: 1.0,
        samples: 16,
        distanceFallOff: 1.0,
        screenSpaceRadius: false
      });
      composer.addPass(gtaoPass);
      composer.addPass(new OutputPass());
    }

    const loader = new GLTFLoader();
    loader.load(
      '/models/casa.glb',
      (gltf) => {
        const model = gltf.scene;
        scene.add(model);
        model.updateMatrixWorld(true);
        prepareModel(model);
        worldOctree.fromGraphNode(model);
        resetPlayer();
        renderer.shadowMap.needsUpdate = true;
        message = 'Modelo casa.glb cargado';
      },
      undefined,
      () => {
        const fallback = makeFallbackHouse(scene);
        fallback.updateMatrixWorld(true);
        worldOctree.fromGraphNode(fallback);
        resetPlayer();
        renderer.shadowMap.needsUpdate = true;
        message = 'Modo demostración — añade public/models/casa.glb';
      }
    );

    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      composer?.setSize(width, height);
    };
    const keydown = (event) => {
      if (event.code === 'Space' && playerOnFloor && controls.isLocked) {
        playerVelocity.y = 8.5;
        event.preventDefault();
      }
      keys.add(event.code);
    };
    const keyup = (event) => keys.delete(event.code);
    let lastFrame = performance.now();
    const animate = (currentFrame) => {
      const delta = Math.min((currentFrame - lastFrame) / 1000, 0.05);
      lastFrame = currentFrame;
      if (controls.isLocked || mobileTourActive) movePlayer(delta);
      if (composer) composer.render();
      else renderer.render(scene, camera);
      animationFrame = requestAnimationFrame(animate);
    };

    window.addEventListener('resize', resize);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    resize();
    animate();

    return () => {
      cancelAnimationFrame(animationFrame);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      mobileQuery.removeEventListener('change', updateDevice);
      controls?.unlock();
      environment?.dispose();
      composer?.dispose();
      renderer?.dispose();
    };
  });
</script>

<div class="stage" bind:this={container} role="application" aria-label="Escena de recorrido táctil" onpointerdown={startLooking} onpointermove={lookAround} onpointerup={stopLooking} onpointercancel={stopLooking}>
  <span class="crosshair" aria-hidden="true"></span>
  <p class="viewer-status">{message}</p>
  {#if isMobile && (isLocked || mobileTourActive)}
    <div class="touch-controls" aria-label="Controles táctiles de movimiento">
      <button class="touch-button up" aria-label="Caminar hacia adelante" onpointerdown={(event) => pressControl(event, 'KeyW')} onpointerup={(event) => releaseControl(event, 'KeyW')} onpointercancel={(event) => releaseControl(event, 'KeyW')} onlostpointercapture={(event) => releaseControl(event, 'KeyW')}>↑</button>
      <button class="touch-button left" aria-label="Caminar hacia la izquierda" onpointerdown={(event) => pressControl(event, 'KeyA')} onpointerup={(event) => releaseControl(event, 'KeyA')} onpointercancel={(event) => releaseControl(event, 'KeyA')} onlostpointercapture={(event) => releaseControl(event, 'KeyA')}>←</button>
      <button class="touch-button down" aria-label="Caminar hacia atrás" onpointerdown={(event) => pressControl(event, 'KeyS')} onpointerup={(event) => releaseControl(event, 'KeyS')} onpointercancel={(event) => releaseControl(event, 'KeyS')} onlostpointercapture={(event) => releaseControl(event, 'KeyS')}>↓</button>
      <button class="touch-button right" aria-label="Caminar hacia la derecha" onpointerdown={(event) => pressControl(event, 'KeyD')} onpointerup={(event) => releaseControl(event, 'KeyD')} onpointercancel={(event) => releaseControl(event, 'KeyD')} onlostpointercapture={(event) => releaseControl(event, 'KeyD')}>→</button>
    </div>
  {/if}
</div>
