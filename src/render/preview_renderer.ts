import * as THREE from 'three';
import type { DataRegistry } from '../core/data_registry.ts';
import type { ActorState } from '../core/types.ts';
import { generatePlaceWorld } from '../gen/world_gen.ts';
import { animateCharacterRig, buildCharacterRig, type CharacterRig } from './character_mesh.ts';
import { buildGearMesh } from './gear_mesh.ts';
import { setupClayLighting } from './lighting.ts';
import { ClayMaterialLibrary } from './materials.ts';
import { createTilePreviewGroup, InstancedTileMesher } from './tile_mesher.ts';

export type CatalogCategory = 'characters' | 'tiles' | 'moves' | 'gear' | 'places';
export type CatalogTabId = CatalogCategory;

/**
 * Live 3D preview viewport used inside the Catalog screen (Characters, Tiles, Moves, Gear, Places).
 */
export class CatalogPreviewViewport {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1.4, 0.1, 160);
  private materials: ClayMaterialLibrary;
  private subjectGroup = new THREE.Group();
  private tileMesher: InstancedTileMesher;
  private activeCharRig: CharacterRig | null = null;
  private activeMoveId: string | null = null;
  private animTime = 0;
  private rafId = 0;
  private disposed = false;
  private lighting: ReturnType<typeof setupClayLighting>;

  constructor(
    container: HTMLElement,
    private registry: DataRegistry,
    accentHex: string,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const w = Math.max(320, container.clientWidth);
    const h = Math.max(220, container.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.lighting = setupClayLighting(this.scene, this.renderer, false);
    this.lighting.gridPlane.visible = false;

    this.materials = new ClayMaterialLibrary(accentHex);
    this.tileMesher = new InstancedTileMesher(registry, this.materials);
    this.scene.add(this.subjectGroup);
    this.scene.add(this.tileMesher.group);

    let last = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.animTime += dt;
      this.animatePreview(dt);
      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  resize(w: number, h: number): void {
    if (w <= 0 || h <= 0 || this.disposed) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setAccent(hex: string): void {
    this.materials.setAccentColor(hex);
  }

  setDarkMode(dark: boolean): void {
    this.materials.setDarkMode(dark);
    this.lighting.setDarkMode(dark);
  }

  showItem(category: CatalogCategory, itemId: string): void {
    this.clearSubject();
    this.lighting.updateSunTarget(0, 0);

    if (category === 'characters') {
      const def = this.registry.getCharacter(itemId) ?? this.registry.characters[0];
      const rig = buildCharacterRig(def, this.materials, true);
      this.activeCharRig = rig;
      this.subjectGroup.add(rig.root);
      this.camera.position.set(0.55, 1.55, 3.2);
      this.camera.lookAt(0, 0.9, 0);
    } else if (category === 'tiles') {
      const def = this.registry.getTile(itemId) ?? this.registry.tiles[0];
      const mesh = createTilePreviewGroup(def.meshKind, this.materials, false);
      mesh.position.set(0, 0, 0);
      this.subjectGroup.add(mesh);
      this.camera.position.set(2.0, 1.9, 2.2);
      this.camera.lookAt(0, 0.45, 0);
    } else if (category === 'moves') {
      const def = this.registry.getCharacter('clay_knight') ?? this.registry.characters[0];
      const rig = buildCharacterRig(def, this.materials, true);
      this.activeCharRig = rig;
      this.activeMoveId = itemId;
      this.subjectGroup.add(rig.root);
      this.camera.position.set(1.6, 1.5, 3.3);
      this.camera.lookAt(0, 0.9, 0);
    } else if (category === 'gear') {
      const def = this.registry.getGear(itemId) ?? this.registry.gear[0];
      const gearGroup = buildGearMesh(def, this.materials);
      gearGroup.position.set(0, 0.75, 0);
      gearGroup.scale.setScalar(2.1);
      this.subjectGroup.add(gearGroup);
      this.camera.position.set(1.2, 1.2, 1.7);
      this.camera.lookAt(0, 0.75, 0);
    } else if (category === 'places') {
      const place = this.registry.getPlace(itemId) ?? this.registry.places[0];
      const preset = this.registry.getGenerator(place.generatorId) ?? this.registry.generators[0];
      const gen = generatePlaceWorld(place, preset, this.registry, place.defaultSeed);
      this.tileMesher.rebuild(gen.grid);
      const cx = gen.grid.width * 0.5;
      const cz = gen.grid.depth * 0.5;
      this.lighting.updateSunTarget(cx, cz);
      this.camera.position.set(cx + 15, 16.5, cz + 17);
      this.camera.lookAt(cx, 1.8, cz);
    }
  }

  private clearSubject(): void {
    this.activeMoveId = null;
    if (this.activeCharRig) {
      this.activeCharRig.dispose();
      this.activeCharRig = null;
    }
    while (this.subjectGroup.children.length > 0) {
      this.subjectGroup.remove(this.subjectGroup.children[0]);
    }
    this.tileMesher.rebuild({
      width: 1,
      depth: 1,
      maxHeight: 1,
      originX: 0,
      originZ: 0,
      openWorld: true,
      tiles: new Map(),
    });
  }

  private animatePreview(dt: number): void {
    if (this.activeCharRig) {
      const dummyActor: ActorState = {
        id: 'preview',
        isPlayer: true,
        characterId: 'clay_knight',
        team: 'blue',
        aiRole: 'none',
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: this.activeMoveId ? 0 : 4.2 },
        yaw: this.activeMoveId ? 0.5 : Math.sin(this.animTime * 0.6) * 0.45,
        pitch: 0,
        grounded: true,
        coyoteTimer: 0,
        jumpBufferTimer: 0,
        crouching: false,
        sprinting: false,
        climbing: false,
        mantlingTimer: 0,
        mantleTargetY: 0,
        activeMoveId: this.activeMoveId,
        activeMoveTimer: this.activeMoveId ? (0.58 - (this.animTime % 0.9)) : 0,
        moveCooldowns: {},
        health: 100,
        maxHealth: 100,
        gearIds: [],
        activeGearIndex: 0,
        ammoInMag: 0,
        reloadingTimer: 0,
        fireCooldown: 0,
        vehicleId: null,
        alive: true,
        respawnTimer: 0,
        aiStateTimer: 0,
        kills: 0,
        deaths: 0,
        prevPosition: { x: 0, y: 0, z: 0 },
        prevYaw: 0,
        movePhase: 'free',
        moveKind: '',
        moveT: 0,
        moveTime: 0,
        moveFrom: { x: 0, y: 0, z: 0 },
        moveTo: { x: 0, y: 0, z: 0 },
        moveVRange: [0, 1],
        moveHRange: [0, 1],
        moveArc: 0,
        ladderTravel: 0,
        landStun: 0,
        airPeak: 0,
        landImpact: 0,
      };
      if (dummyActor.activeMoveTimer < 0) dummyActor.activeMoveId = null;
      animateCharacterRig(this.activeCharRig, dummyActor, dt);
    } else if (this.subjectGroup.children.length > 0) {
      this.subjectGroup.rotation.y += dt * 0.55;
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.clearSubject();
    this.tileMesher.dispose();
    this.materials.dispose();
    this.lighting.dispose();
    this.renderer.dispose();
  }
}
