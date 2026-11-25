import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CLAY_COLORS } from './materials.ts';
import {
  CLAY_TIME_PRESETS,
  getClayTimeOfDay,
  getClayTimePreset,
  onClayTimeOfDayChange,
  setClayTimeOfDay,
  type ClayTimeOfDay,
  type ClayTimePreset,
} from './clay_shader.ts';

export interface ClayLightingRig {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  ground: THREE.Mesh;
  gridPlane: THREE.Mesh;
  cozyLights: THREE.PointLight[];
  /** Small warm practical lights that ring the player at dusk and at night. */
  lanternLights: THREE.PointLight[];
  setDarkMode: (dark: boolean) => void;
  /** Switches the whole rig to one of the three times of day. */
  setTimeOfDay: (time: ClayTimeOfDay) => void;
  /** The time of day the rig is currently dressed in. */
  getTimeOfDay: () => ClayTimeOfDay;
  updateSunTarget: (x: number, z: number) => void;
  dispose: () => void;
}

/** Base intensities of the three large cozy lights, before the preset scales them. */
const COZY_BASE_INTENSITY = [10.5, 8.5, 8.5];

/**
 * How many small lantern lights ring the player at dusk and at night.
 *
 * The reference uses up to 140 of them, one per lantern in the city. This
 * engine has no lantern props yet, so the practicals are a moving pool of
 * warm light around the focus instead: cheap, and it keeps the night from
 * going flat without touching the world data.
 */
const LANTERN_COUNT = 8;

function createClayGridTexture(
  renderer: THREE.WebGLRenderer,
  bgHex: string,
  lineHex: string,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = lineHex;
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(420, 420);
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

export function setupClayLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): ClayLightingRig {
  // r187 deprecated the soft PCF filter; the plain PCF filter is what the
  // renderer should be using now.
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const background = new THREE.Color(CLAY_COLORS.groundHex);
  scene.background = background;
  const fog = new THREE.Fog(CLAY_COLORS.groundHex, 68, 225);
  scene.fog = fog;

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.24;
  pmremGenerator.dispose();

  // Key directional light: warm Mediterranean sun by day, low peach sun at
  // dusk, cool silver moonlight at night.
  const sun = new THREE.DirectionalLight(0xfffaf0, 1.72);
  sun.position.set(34, 42, 28);
  sun.castShadow = !isSoftwareGl;
  // A 1024 map over the whole 52 m town gives 5.7 cm a texel; half that
  // resolution over the same area is a visible step, and the map was
  // sixteen percent of the frame.
  const shadowSize = isSoftwareGl ? 512 : 1024;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  const d = 30;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 175;
  // The road tarmac is a six-centimetre slab, and the shadow map is now
  // about six centimetres a texel, so the surface shadowed itself into a
  // dither. A larger normal bias pushes the sample off the surface.
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.09;
  sun.shadow.radius = 2.0;
  scene.add(sun);
  scene.add(sun.target);

  // Sky / ground bounce fill
  const hemi = new THREE.HemisphereLight(0xf2f4f8, 0xc2beb6, 0.68);
  scene.add(hemi);

  // One non-shadow-casting cozy warm amber practical light that follows the
  // focus. Every point light is another iteration of the per-fragment light
  // loop, so three of them cost nearly half the frame for a barely
  // different look.
  const cozyOffsets = [{ dx: 0, dy: 4.5, dz: 0, color: 0xffa652, dist: 26 }];
  const cozyLights = cozyOffsets.map((cfg) => {
    const pt = new THREE.PointLight(cfg.color, 0, cfg.dist, 1.5);
    pt.castShadow = false;
    pt.position.set(cfg.dx, cfg.dy, cfg.dz);
    scene.add(pt);
    return pt;
  });

  // The lantern pool: warm lights scattered around the focus on a golden
  // angle spiral, so the night reads as a street with lamps in it rather
  // than as a uniform blue sheet.
  // The lantern pool: warm lights scattered around the focus on a golden
  // angle spiral, so the night reads as a street with lamps in it rather
  // than as a uniform blue sheet.
  //
  // It is built only for the presets that actually light up. Leaving eight
  // lamps in the scene at midday meant every fragment of every frame walked
  // eight lights that emitted nothing.
  const lanternLights: THREE.PointLight[] = [];

  const buildLanterns = () => {
    for (let i = 0; i < LANTERN_COUNT; i++) {
      const angle = i * 2.399963 + 0.7;
      const radius = 2.6 + (i % 3) * 0.85;
      const pt = new THREE.PointLight(CLAY_COLORS.lanternHex, 0, 5.0, 1.6);
      pt.castShadow = false;
      pt.position.set(
        Math.cos(angle) * radius,
        1.7 + (i % 4) * 0.3,
        Math.sin(angle) * radius,
      );
      scene.add(pt);
      lanternLights.push(pt);
    }
  };

  const dropLanterns = () => {
    for (const light of lanternLights) {
      scene.remove(light);
      light.dispose();
    }
    lanternLights.length = 0;
  };

  // Infinite clay ground plane
  const groundGeo = new THREE.PlaneGeometry(900, 900);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshStandardMaterial({
    color: CLAY_COLORS.groundHex,
    roughness: 0.96,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.y = -0.005;
  ground.receiveShadow = true;
  scene.add(ground);

  const gridTextures: Record<ClayTimeOfDay, THREE.CanvasTexture> = {
    day: createClayGridTexture(renderer, CLAY_COLORS.groundHex, CLAY_COLORS.gridHex),
    dusk: createClayGridTexture(renderer, CLAY_COLORS.duskGroundHex, CLAY_COLORS.duskGridHex),
    night: createClayGridTexture(
      renderer,
      CLAY_COLORS.nightGroundHex,
      CLAY_COLORS.nightGridHex,
    ),
  };

  const gridGeo = new THREE.PlaneGeometry(420, 420);
  gridGeo.rotateX(-Math.PI / 2);
  const gridMat = new THREE.MeshStandardMaterial({
    map: gridTextures.day,
    roughness: 0.95,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const gridPlane = new THREE.Mesh(gridGeo, gridMat);
  gridPlane.position.y = 0;
  gridPlane.receiveShadow = true;
  scene.add(gridPlane);

  /** Where the sun sits relative to the focus point, in world metres. */
  const sunOffset = new THREE.Vector3(38, 46, 32);
  /** Where the lanterns sit relative to the focus point. */
  const lanternOffsets = lanternLights.map((_, i) => {
    const angle = i * 2.399963 + 0.7;
    const radius = 2.6 + (i % 3) * 0.85;
    return {
      dx: Math.cos(angle) * radius,
      dy: 1.7 + (i % 4) * 0.3,
      dz: Math.sin(angle) * radius,
    };
  });

  const applyPreset = (preset: ClayTimePreset, time: ClayTimeOfDay): void => {
    background.set(preset.haze);
    fog.color.set(preset.haze);
    fog.near = preset.fogNear;
    fog.far = preset.fogFar;
    scene.environmentIntensity = preset.environmentIntensity;

    sun.color.set(preset.sunColor);
    sun.intensity = preset.sunEnergy;
    hemi.color.set(preset.ambientSky);
    hemi.groundColor.set(preset.ambientGround);
    hemi.intensity = preset.ambientEnergy;

    renderer.toneMappingExposure = preset.exposure;

    groundMat.color.set(preset.ground);
    gridMat.map = gridTextures[time];
    gridMat.needsUpdate = true;

    sunOffset
      .set(preset.sunDir[0], preset.sunDir[1], preset.sunDir[2])
      .normalize()
      .multiplyScalar(preset.sunDistance);

    if (preset.lanternEnergy > 0) {
      if (lanternLights.length === 0 && !isSoftwareGl) buildLanterns();
    } else if (lanternLights.length > 0) {
      dropLanterns();
    }
    for (let i = 0; i < cozyLights.length; i++) {
      cozyLights[i].intensity = preset.cozyEnergy * (COZY_BASE_INTENSITY[i] / COZY_BASE_INTENSITY[0]);
    }
    for (const pt of lanternLights) {
      pt.intensity = preset.lanternEnergy;
    }
  };

  const unsubscribeTime = onClayTimeOfDayChange(applyPreset);
  applyPreset(getClayTimePreset(), getClayTimeOfDay());

  const setTimeOfDay = (time: ClayTimeOfDay): void => {
    setClayTimeOfDay(time);
  };

  const setDarkMode = (dark: boolean): void => {
    setClayTimeOfDay(dark ? 'night' : 'day');
  };

  const updateSunTarget = (x: number, z: number) => {
    const sx = Math.round(x);
    const sz = Math.round(z);
    sun.target.position.set(sx, 0, sz);
    sun.position.set(sx + sunOffset.x, sunOffset.y, sz + sunOffset.z);
    gridPlane.position.set(sx, 0, sz);
    for (let i = 0; i < cozyLights.length; i++) {
      const cfg = cozyOffsets[i];
      cozyLights[i].position.set(sx + cfg.dx, cfg.dy, sz + cfg.dz);
    }
    for (let i = 0; i < lanternLights.length; i++) {
      const cfg = lanternOffsets[i];
      lanternLights[i].position.set(sx + cfg.dx, cfg.dy, sz + cfg.dz);
    }
  };

  const dispose = () => {
    unsubscribeTime();
    envTex.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    gridGeo.dispose();
    gridMat.dispose();
    for (const tex of Object.values(gridTextures)) tex.dispose();
  };

  return {
    sun,
    hemi,
    ground,
    gridPlane,
    cozyLights,
    lanternLights,
    setDarkMode,
    setTimeOfDay,
    getTimeOfDay: getClayTimeOfDay,
    updateSunTarget,
    dispose,
  };
}

export { CLAY_TIME_PRESETS };
export type { ClayTimeOfDay, ClayTimePreset };
