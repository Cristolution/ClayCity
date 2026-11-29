import * as THREE from 'three';
import type { TileDefinition } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { CameraRig } from './camera_rig.ts';
import type { ClayTimeOfDay } from './clay_shader.ts';
import { animateCharacterRig, buildCharacterRig, type CharacterRig } from './character_mesh.ts';
import { buildGearMesh, CombatVfxManager } from './gear_mesh.ts';
import { setupClayLighting, type ClayLightingRig } from './lighting.ts';
import { ClayMaterialLibrary } from './materials.ts';
import { buildPropMesh } from './prop_mesh.ts';
import { buildRoadRibbon } from './road_ribbon.ts';
import { getSupportYAt } from '../sim/physics.ts';
import { createTilePreviewGroup, InstancedTileMesher } from './tile_mesher.ts';
import { animateVehicleRig, buildVehicleRig, type VehicleRig } from './vehicle_mesh.ts';

function detectSoftwareWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class ClayWorldRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cameraRig: CameraRig;
  readonly materials: ClayMaterialLibrary;
  readonly tileMesher: InstancedTileMesher;
  readonly vfx: CombatVfxManager;
  readonly isSoftwareGl: boolean;

  private lighting: ClayLightingRig;
  private actorRigs = new Map<string, { rig: CharacterRig; charId: string; gearId: string | null }>();
  private vehicleRigs = new Map<string, { rig: VehicleRig; defId: string }>();
  private propMeshes = new Map<string, THREE.Group>();
  private projectileMeshes = new Map<string, THREE.Mesh>();
  private projectileGeo = new THREE.SphereGeometry(0.14, 8, 8);

  private ghostGroup: THREE.Group | null = null;
  private ghostTileKind: TileDefinition['meshKind'] | null = null;
  private selectionRings = new Map<string, THREE.Mesh>();
  private selectionRingGeo = new THREE.RingGeometry(0.45, 0.56, 16);
  /** Road surfaces drawn as ribbon meshes rather than tiles. */
  private roadGroup = new THREE.Group();
  private roadVersion = -1;

  private frameId = 0;
  private disposed = false;

  private fpWeaponAnchor = new THREE.Group();
  private fpWeaponMesh: THREE.Group | null = null;
  private fpWeaponGearId: string | null = null;
  private fpWalkPhase = 0;
  private fpAdsCurrent = 0;

  constructor(
    container: HTMLElement,
    private world: WorldState,
    accentHex: string,
  ) {
    this.isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : // A high-DPI display quadruples the fragments at a ratio of 2, and the
    // frame is fill-rate bound. 1.5 keeps it sharp for a third of the cost.
    Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(240, container.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h);

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.materials = new ClayMaterialLibrary(accentHex);
    this.lighting = setupClayLighting(this.scene, this.renderer, this.isSoftwareGl);
    this.cameraRig = new CameraRig(w / h);
    this.tileMesher = new InstancedTileMesher(world.registry, this.materials);
    this.vfx = new CombatVfxManager(this.materials);
    this.selectionRingGeo.rotateX(-Math.PI / 2);

    this.fpWeaponAnchor.visible = false;
    this.cameraRig.camera.add(this.fpWeaponAnchor);
    this.scene.add(this.cameraRig.camera);
    this.scene.add(this.tileMesher.group);
    this.scene.add(this.vfx.group);
    this.scene.add(this.roadGroup);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.cameraRig.camera);
    }
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  setWorld(world: WorldState): void {
    this.world = world;
    this.clearDynamicMeshes();
    this.tileMesher.rebuild(world.grid);
    this.cameraRig.snapToTarget();
    world.tilesDirty = false;
  }

  setAccentColor(hex: string): void {
    this.materials.setAccentColor(hex);
  }

  setDarkMode(dark: boolean): void {
    this.materials.setDarkMode(dark);
    this.lighting.setDarkMode(dark);
  }

  /**
   * Sets the time of day. The dark mode toggle maps onto the night preset,
   * so the two can never disagree about what the world looks like.
   */
  setTimeOfDay(time: ClayTimeOfDay): void {
    this.materials.setTimeOfDay(time);
    this.lighting.setTimeOfDay(time);
  }

  setGhostPreview(
    visible: boolean,
    kind: TileDefinition['meshKind'],
    x: number,
    y: number,
    z: number,
    rotY: number,
  ): void {
    if (!visible) {
      if (this.ghostGroup) this.ghostGroup.visible = false;
      return;
    }
    if (!this.ghostGroup || this.ghostTileKind !== kind) {
      if (this.ghostGroup) this.scene.remove(this.ghostGroup);
      this.ghostGroup = createTilePreviewGroup(kind, this.materials, true);
      this.ghostTileKind = kind;
      this.scene.add(this.ghostGroup);
    }
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(Math.floor(x) + 0.5, Math.floor(y), Math.floor(z) + 0.5);
    this.ghostGroup.rotation.y = rotY * (Math.PI / 2);
  }

  resize(w: number, h: number): void {
    if (w <= 0 || h <= 0 || this.disposed) return;
    this.cameraRig.camera.aspect = w / h;
    this.cameraRig.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  syncAndRender(dt: number, cameraYaw: number, cameraPitch: number, alpha = 1): void {
    if (this.disposed) return;

    if (this.world.tilesDirty) {
      this.tileMesher.rebuild(this.world.grid);
      this.world.tilesDirty = false;
    }

    if (this.world.roadVersion !== this.roadVersion) {
      this.rebuildRoads();
      this.roadVersion = this.world.roadVersion;
    }

    // Sync actors
    const activeActorIds = new Set<string>();
    for (const actor of this.world.actors) {
      activeActorIds.add(actor.id);
      let entry = this.actorRigs.get(actor.id);
      if (!entry || entry.charId !== actor.characterId) {
        if (entry) {
          this.scene.remove(entry.rig.root);
          entry.rig.dispose();
        }
        const def = this.world.registry.getCharacter(actor.characterId) ?? this.world.registry.characters[0];
        const useAccent = actor.isPlayer || actor.team === 'blue';
        const rig = buildCharacterRig(def, this.materials, useAccent);
        this.scene.add(rig.root);
        entry = { rig, charId: actor.characterId, gearId: null };
        this.actorRigs.set(actor.id, entry);
      }

      // Sync weapon in hand
      const desiredGear = actor.gearIds[actor.activeGearIndex % Math.max(1, actor.gearIds.length)] ?? null;
      if (entry.gearId !== desiredGear) {
        while (entry.rig.weaponAnchor.children.length > 0) {
          entry.rig.weaponAnchor.remove(entry.rig.weaponAnchor.children[0]);
        }
        if (desiredGear) {
          const gDef = this.world.registry.getGear(desiredGear);
          if (gDef) entry.rig.weaponAnchor.add(buildGearMesh(gDef, this.materials));
        }
        entry.gearId = desiredGear;
      }

      animateCharacterRig(entry.rig, actor, dt, alpha);

      // Hide own character mesh in first-person
      if (actor.isPlayer && this.cameraRig.mode === 'first_person') {
        entry.rig.root.visible = false;
      }

      // RTS selection ring
      let ring = this.selectionRings.get(actor.id);
      if (actor.selected && actor.alive) {
        if (!ring) {
          ring = new THREE.Mesh(this.selectionRingGeo, this.materials.accentEmissive);
          this.scene.add(ring);
          this.selectionRings.set(actor.id, ring);
        }
        ring.visible = true;
        ring.position.set(actor.position.x, actor.position.y + 0.04, actor.position.z);
      } else if (ring) {
        ring.visible = false;
      }
    }

    for (const [id, entry] of this.actorRigs.entries()) {
      if (!activeActorIds.has(id)) {
        this.scene.remove(entry.rig.root);
        entry.rig.dispose();
        this.actorRigs.delete(id);
        const r = this.selectionRings.get(id);
        if (r) {
          this.scene.remove(r);
          this.selectionRings.delete(id);
        }
      }
    }

    // Sync vehicles & RTS vehicle selection rings
    const activeVehIds = new Set<string>();
    for (const veh of this.world.vehicles) {
      activeVehIds.add(veh.id);
      let entry = this.vehicleRigs.get(veh.id);
      if (!entry || entry.defId !== veh.vehicleDefId) {
        if (entry) {
          this.scene.remove(entry.rig.root);
          entry.rig.dispose();
        }
        const def = this.world.registry.getVehicle(veh.vehicleDefId) ?? this.world.registry.vehicles[0];
        const useAccent = veh.driverActorId !== null || veh.team === 'blue';
        const rig = buildVehicleRig(def, this.materials, useAccent);
        this.scene.add(rig.root);
        entry = { rig, defId: veh.vehicleDefId };
        this.vehicleRigs.set(veh.id, entry);
      }
      animateVehicleRig(entry.rig, veh, dt, alpha);

      let vRing = this.selectionRings.get(veh.id);
      if (veh.selected && veh.health > 0) {
        if (!vRing) {
          vRing = new THREE.Mesh(this.selectionRingGeo, this.materials.accentEmissive);
          vRing.scale.setScalar(2.6);
          this.scene.add(vRing);
          this.selectionRings.set(veh.id, vRing);
        }
        vRing.visible = true;
        vRing.position.set(veh.position.x, veh.position.y + 0.05, veh.position.z);
      } else if (vRing) {
        vRing.visible = false;
      }
    }
    for (const [id, entry] of this.vehicleRigs.entries()) {
      if (!activeVehIds.has(id)) {
        this.scene.remove(entry.rig.root);
        entry.rig.dispose();
        this.vehicleRigs.delete(id);
        const r = this.selectionRings.get(id);
        if (r) {
          this.scene.remove(r);
          this.selectionRings.delete(id);
        }
      }
    }

    // Sync props (including RTS buildings, rotating radars/turrets & HP bars)
    const activePropIds = new Set<string>();
    for (const p of this.world.props) {
      activePropIds.add(p.id);
      let mesh = this.propMeshes.get(p.id);
      if (!mesh) {
        mesh = buildPropMesh(p, this.materials);
        this.scene.add(mesh);
        this.propMeshes.set(p.id, mesh);
      }
      mesh.visible = p.active;
      mesh.position.set(p.position.x, p.position.y, p.position.z);
      if (p.kind === 'checkpoint') {
        mesh.rotation.y += dt * 1.4;
      } else if (p.kind === 'hq') {
        const radar = mesh.getObjectByName('radarDish');
        if (radar) radar.rotation.y += dt * 1.25;
      } else {
        // A piece with a turning head aims it: at a target when the mode set
        // one, and at its own heading otherwise. The army pieces name their
        // head 'turret' and the defence towers name it 'turretHead'.
        const aim = p.aimYaw ?? p.yaw;
        if (aim !== undefined) {
          for (const name of ['turretHead', 'turret']) {
            const head = mesh.getObjectByName(name);
            if (head) {
              head.rotation.y = aim;
              break;
            }
          }
        }
      }
      if (p.maxHealth && p.maxHealth > 0) {
        const hpFill = mesh.getObjectByName('hpFill');
        if (hpFill) {
          const pct = Math.max(0.02, Math.min(1, p.value / p.maxHealth));
          hpFill.scale.x = pct;
        }
      }
    }
    for (const [id, mesh] of this.propMeshes.entries()) {
      if (!activePropIds.has(id)) {
        this.scene.remove(mesh);
        this.propMeshes.delete(id);
      }
    }

    // Sync projectiles
    const activeProjIds = new Set<string>();
    for (const pr of this.world.projectiles) {
      activeProjIds.add(pr.id);
      let mesh = this.projectileMeshes.get(pr.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          this.projectileGeo,
          pr.team === 'blue' || pr.team === 'neutral'
            ? this.materials.accentEmissive
            : this.materials.enemyDark,
        );
        this.scene.add(mesh);
        this.projectileMeshes.set(pr.id, mesh);
      }
      mesh.position.set(pr.position.x, pr.position.y, pr.position.z);
    }
    for (const [id, mesh] of this.projectileMeshes.entries()) {
      if (!activeProjIds.has(id)) {
        this.scene.remove(mesh);
        this.projectileMeshes.delete(id);
      }
    }

    this.vfx.update(dt);

    // Camera follow target
    const player = this.world.getPlayerActor();
    const playerVeh = player?.vehicleId
      ? this.world.vehicles.find((v) => v.id === player.vehicleId)
      : undefined;
    // The camera follows the interpolated position so it never lags a frame
    // behind the body it is chasing.
    const focusPos = playerVeh
      ? {
          x: playerVeh.prevPosition.x + (playerVeh.position.x - playerVeh.prevPosition.x) * alpha,
          y: playerVeh.prevPosition.y + (playerVeh.position.y - playerVeh.prevPosition.y) * alpha,
          z: playerVeh.prevPosition.z + (playerVeh.position.z - playerVeh.prevPosition.z) * alpha,
        }
      : player
        ? {
            x: player.prevPosition.x + (player.position.x - player.prevPosition.x) * alpha,
            y: player.prevPosition.y + (player.position.y - player.prevPosition.y) * alpha,
            z: player.prevPosition.z + (player.position.z - player.prevPosition.z) * alpha,
          }
        : { x: this.world.grid.width * 0.5, y: 0, z: this.world.grid.depth * 0.5 };

    this.cameraRig.update(
      this.world,
      focusPos,
      cameraYaw,
      cameraPitch,
      Boolean(playerVeh),
      dt,
      player,
    );
    this.updateFirstPersonWeapon(player, Boolean(playerVeh), dt);
    this.lighting.updateSunTarget(focusPos.x, focusPos.z);
    // Point the clay dissolve at the player, so geometry between the camera
    // and the character erases itself instead of hiding them.
    this.materials.setFocus(focusPos.x, focusPos.y, focusPos.z);

    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  /**
   * Rebuilds the road ribbon meshes from the world's road definitions.
   *
   * The ribbon is a smooth spline surface, so it can follow a racing circuit
   * that does not align with the tile grid or run outside the town.
   */
  private rebuildRoads(): void {
    for (const child of [...this.roadGroup.children]) {
      this.roadGroup.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
    }
    for (const ribbon of this.world.roadRibbons) {
      // The road follows the terrain it is laid on, section by section, so it
      // neither floats above the ground nor sinks into the town's clay.
      const chunks = buildRoadRibbon(ribbon.points, ribbon.width, {
        groundY: (x, z) => getSupportYAt(this.world, x, z, 6),
      });
      for (const chunk of chunks) {
        const asphalt = new THREE.Mesh(chunk.asphalt, this.materials.recessDark);
        const kerbs = new THREE.Mesh(chunk.kerbs, this.materials.claySecondary);
        const dashes = new THREE.Mesh(chunk.dashes, this.materials.clayPrimary);
        // The ribbon is split into chunks, so the frustum can cull the part of
        // the circuit that is behind the camera.
        for (const mesh of [asphalt, kerbs, dashes]) {
          mesh.receiveShadow = true;
        }
        this.roadGroup.add(asphalt, kerbs, dashes);
      }
    }
  }

  private updateFirstPersonWeapon(
    player: WorldState['actors'][number] | undefined,
    inVehicle: boolean,
    dt: number,
  ): void {
    if (
      this.cameraRig.mode !== 'first_person' ||
      !player ||
      !player.alive ||
      inVehicle ||
      player.gearIds.length === 0
    ) {
      this.fpWeaponAnchor.visible = false;
      return;
    }

    const gearId = player.gearIds[player.activeGearIndex % player.gearIds.length];
    if (gearId !== this.fpWeaponGearId) {
      if (this.fpWeaponMesh) {
        this.fpWeaponAnchor.remove(this.fpWeaponMesh);
        this.fpWeaponMesh = null;
      }
      const gDef = this.world.registry.getGear(gearId);
      if (gDef) {
        const mesh = buildGearMesh(gDef, this.materials);
        mesh.rotation.y = Math.PI;
        mesh.traverse((obj) => {
          obj.castShadow = false;
          obj.receiveShadow = false;
        });
        this.fpWeaponAnchor.add(mesh);
        this.fpWeaponMesh = mesh;
      }
      this.fpWeaponGearId = gearId;
    }

    const adsTarget = player.adsBlend ?? 0;
    this.fpAdsCurrent += (adsTarget - this.fpAdsCurrent) * Math.min(1, 14 * dt);

    // Hide sniper viewmodel while zoomed in so full-screen scope sight is unobstructed
    if (gearId === 'sniper' && this.fpAdsCurrent > 0.72) {
      this.fpWeaponAnchor.visible = false;
      return;
    }
    this.fpWeaponAnchor.visible = true;

    const hSpeed = Math.hypot(player.velocity.x, player.velocity.z);
    if (player.grounded && hSpeed > 0.4) {
      this.fpWalkPhase += dt * (4.5 + hSpeed * 1.15);
    }
    const bobScale = (1 - this.fpAdsCurrent * 0.75) * Math.min(1, hSpeed / 6);
    const bobX = Math.cos(this.fpWalkPhase * 0.5) * 0.012 * bobScale;
    const bobY = Math.abs(Math.sin(this.fpWalkPhase)) * 0.014 * bobScale;

    const kickZ = player.fireCooldown > 0 ? Math.min(0.065, player.fireCooldown * 0.25) : 0;
    const kickPitch = (player.recoilPitch ?? 0) * 1.4;
    const reloadDip = player.reloadingTimer > 0 ? Math.sin(player.reloadingTimer * 5) * 0.08 - 0.14 : 0;

    const x = THREE.MathUtils.lerp(0.24, 0.035, this.fpAdsCurrent) + bobX;
    const y = THREE.MathUtils.lerp(-0.22, -0.155, this.fpAdsCurrent) - bobY + reloadDip;
    const z = THREE.MathUtils.lerp(-0.46, -0.35, this.fpAdsCurrent) + kickZ;

    this.fpWeaponAnchor.position.set(x, y, z);
    this.fpWeaponAnchor.rotation.set(
      kickPitch + (player.reloadingTimer > 0 ? -0.45 : 0),
      gearId === 'sword' ? -0.25 : 0,
      player.reloadingTimer > 0 ? 0.35 : 0,
    );
  }

  scheduleNextFrame(cb: () => void): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(cb);
    }
  }

  private clearDynamicMeshes(): void {
    for (const entry of this.actorRigs.values()) {
      this.scene.remove(entry.rig.root);
      entry.rig.dispose();
    }
    this.actorRigs.clear();
    for (const entry of this.vehicleRigs.values()) {
      this.scene.remove(entry.rig.root);
      entry.rig.dispose();
    }
    this.vehicleRigs.clear();
    for (const m of this.propMeshes.values()) this.scene.remove(m);
    this.propMeshes.clear();
    for (const m of this.projectileMeshes.values()) this.scene.remove(m);
    this.projectileMeshes.clear();
    for (const r of this.selectionRings.values()) this.scene.remove(r);
    this.selectionRings.clear();
    if (this.fpWeaponMesh) {
      this.fpWeaponAnchor.remove(this.fpWeaponMesh);
      this.fpWeaponMesh = null;
    }
    this.fpWeaponGearId = null;
    this.fpWeaponAnchor.visible = false;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.clearDynamicMeshes();
    this.cameraRig.camera.remove(this.fpWeaponAnchor);
    this.scene.remove(this.cameraRig.camera);
    this.tileMesher.dispose();
    this.vfx.dispose();
    this.projectileGeo.dispose();
    this.selectionRingGeo.dispose();
    this.materials.dispose();
    this.lighting.dispose();
    this.renderer.dispose();
  }
}
