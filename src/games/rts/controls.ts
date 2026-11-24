/**
 * Command & Conquer style unit control for the RTS mode.
 *
 * The engine's simulation has no notion of player-issued orders: an actor is
 * either driven by the character controller or by the shared AI in `sim/ai.ts`.
 * An RTS needs a third case — a unit that is *commanded*, so this module owns
 * the order book, the selection rules and the camera maths that turns a
 * screen-space gesture into a world-space one.
 *
 * Everything here is deliberately free of three.js and DOM access: the mode
 * has no handle on the renderer, so the camera basis is reconstructed from the
 * pointer ray that the input layer already provides.
 */

import { clamp, distXZ, dot3, normalize3, wrapAngle } from '../../core/math.ts';
import type {
  ActorState,
  InputCommand,
  PropState,
  Vec3,
  VehicleState,
} from '../../core/types.ts';
import type { WorldState } from '../../core/world.ts';
import { stepActorCombat } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { findPathAStar, type NavGrid } from '../../sim/nav.ts';
import { stepVehicle } from '../../sim/vehicle.ts';

// --- Tuning ------------------------------------------------------------------

/** How close an idle unit lets an enemy come before it opens fire. */
const IDLE_ENGAGE_RADIUS = 12;
/** How close an enemy has to be before an attack-move stops to fight it. */
const ATTACK_MOVE_ENGAGE_RADIUS = 20;
/** Units on a plain move order shoot what they pass, but never stop for it. */
const MOVE_ENGAGE_RADIUS = 14;
/** Longest distance a unit will engage from, regardless of its weapon. */
const MAX_ENGAGE_RANGE = 22;
/** Distance at which a repairing unit reaches the building it services. */
const REPAIR_RANGE = 3.4;
/** Distance at which a worker picks up a supply crate. */
const GATHER_RANGE = 2.0;
/** Health a repairing unit restores per second. */
const REPAIR_PER_SECOND = 9;
/** A guard unit walks back to its post once it is dragged this far from it. */
const GUARD_RETURN_DISTANCE = 2.6;
/** Screen-space radius (in NDC units) that counts as "under the pointer". */
const PICK_NDC_RADIUS = 0.055;
/** World-space fallback radius used when the camera projection is unknown. */
const PICK_WORLD_RADIUS = 2.6;

/** Horizontal camera offset per unit of camera height, per camera style. */
const RHO_OVERVIEW = 0.34;
const RHO_ISOMETRIC = 1.136;

// --- Orders ------------------------------------------------------------------

export type RtsOrderKind =
  | 'move'
  | 'attackMove'
  | 'attack'
  | 'stop'
  | 'hold'
  | 'guard'
  | 'repair'
  | 'gather';

export interface RtsOrder {
  kind: RtsOrderKind;
  /** Destination for move, attack-move and gather orders. */
  target?: Vec3;
  /** The entity being attacked, repaired or gathered. */
  targetId?: string;
  /** Where a guarding unit returns to when it is pulled off its post. */
  post?: Vec3;
  /** Orders carried out once the current one finishes (Shift-queued). */
  queue: RtsOrder[];
}

export function makeOrder(kind: RtsOrderKind, extra: Partial<RtsOrder> = {}): RtsOrder {
  return { kind, queue: [], ...extra };
}

// --- Camera ------------------------------------------------------------------

interface CameraBasis {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Rebuilds enough of the render camera to map between the screen and the
 * ground, without touching the renderer.
 *
 * The rig always frames the focus point, so the view direction is simply the
 * line from the eye to the anchor the mode pans with; the camera has no roll,
 * which makes its right axis horizontal. The angular scale of the projection
 * (`tx`, `ty`) comes from the pointer ray itself: the ray is the exact image
 * of one NDC point, which pins the projection down.
 */
export class CameraProbe {
  private tx = 0.647;
  private ty = 0.364;
  private eye: Vec3 = { x: 0, y: 0, z: 0 };
  private anchor: Vec3 = { x: 0, y: 0, z: 0 };
  /** The isometric rig looks slightly above the focus, the overview at it. */
  private isometric = false;
  private lastEye: Vec3 | null = null;
  private lastAnchor: Vec3 | null = null;
  private stillTime = 0;
  private ready = false;

  /** True once the projection has been observed at least once. */
  get usable(): boolean {
    return this.ready;
  }

  /** The camera position the projection was built for. */
  get cameraPosition(): Vec3 {
    return this.eye;
  }

  /**
   * Folds one frame of camera information into the projection estimate.
   *
   * `eye` is the camera position, `anchor` the point the camera looks at.
   */
  observe(
    eye: Vec3,
    anchor: Vec3,
    pointerNdcX: number,
    pointerNdcY: number,
    ray: Vec3 | undefined,
    dt: number,
  ): void {
    const eyeMoved = this.lastEye
      ? Math.abs(eye.y - this.lastEye.y) + distXZ(eye, this.lastEye)
      : Infinity;
    const anchorMoved = this.lastAnchor ? distXZ(anchor, this.lastAnchor) : Infinity;
    this.lastEye = { ...eye };
    this.lastAnchor = { ...anchor };
    this.eye = { ...eye };
    this.anchor = { ...anchor };

    // The focus spring and the yaw damper both trail the input, so the
    // projection is only trustworthy once the camera has come to rest.
    if (eyeMoved < 0.03 && anchorMoved < 0.03) this.stillTime += dt;
    else this.stillTime = 0;

    // A shoulder or eye level camera sits a metre or two above the anchor and
    // has no strategic framing at all, so the projection is switched off and
    // the mode falls back to distance picking.
    const height = eye.y - anchor.y;
    if (height < 6) {
      this.ready = false;
      this.stillTime = 0;
      return;
    }

    // The ratio of the eye's horizontal offset to its height says which of the
    // two strategic camera styles is in use.
    if (this.stillTime > 0.2) {
      const raw = distXZ(eye, anchor) / height;
      if (Math.abs(raw - RHO_OVERVIEW) < 0.09) this.isometric = false;
      else if (Math.abs(raw - RHO_ISOMETRIC) < 0.25) this.isometric = true;
    }

    if (ray && this.stillTime > 0.1) {
      const basis = this.basis();
      const depth = dot3(ray, basis.forward);
      if (depth > 0.05) {
        if (Math.abs(pointerNdcX) > 0.03) {
          const value = Math.abs(dot3(ray, basis.right) / (depth * pointerNdcX));
          if (Number.isFinite(value) && value > 0.05 && value < 6) this.tx = value;
        }
        if (Math.abs(pointerNdcY) > 0.03) {
          const value = Math.abs(dot3(ray, basis.up) / (depth * pointerNdcY));
          if (Number.isFinite(value) && value > 0.02 && value < 4) this.ty = value;
        }
        this.ready = true;
      }
    }
  }

  private basis(): CameraBasis {
    const lookY = this.anchor.y + (this.isometric ? 0.85 : 0);
    const forward = normalize3({
      x: this.anchor.x - this.eye.x,
      y: lookY - this.eye.y,
      z: this.anchor.z - this.eye.z,
    });
    // The rig never rolls the camera, so the right axis stays horizontal.
    const right = normalize3({ x: -forward.z, y: 0, z: forward.x });
    const up = cross(right, forward);
    return { forward, right, up };
  }

  /** Projects a world point into normalised device coordinates. */
  project(worldPos: Vec3): { x: number; y: number } | null {
    const basis = this.basis();
    const vx = worldPos.x - this.eye.x;
    const vy = worldPos.y - this.eye.y;
    const vz = worldPos.z - this.eye.z;
    const depth = vx * basis.forward.x + vy * basis.forward.y + vz * basis.forward.z;
    if (depth <= 0.05) return null;
    const rx = vx * basis.right.x + vy * basis.right.y + vz * basis.right.z;
    const ux = vx * basis.up.x + vy * basis.up.y + vz * basis.up.z;
    return { x: rx / (depth * this.tx), y: ux / (depth * this.ty) };
  }

  /** The world-space ray through a normalised device coordinate. */
  ray(ndcX: number, ndcY: number): Vec3 {
    const basis = this.basis();
    return normalize3({
      x: basis.forward.x + basis.right.x * ndcX * this.tx + basis.up.x * ndcY * this.ty,
      y: basis.forward.y + basis.right.y * ndcX * this.tx + basis.up.y * ndcY * this.ty,
      z: basis.forward.z + basis.right.z * ndcX * this.tx + basis.up.z * ndcY * this.ty,
    });
  }

  /** Where a screen rectangle lands on the ground plane. */
  groundQuad(rect: ScreenRect, groundY: number): Vec3[] {
    // The corners have to be taken in perimeter order, otherwise the polygon
    // is a bow tie and the containment test rejects everything.
    const ring: [number, number][] = [
      [rect.x0, rect.y0],
      [rect.x1, rect.y0],
      [rect.x1, rect.y1],
      [rect.x0, rect.y1],
    ];
    const corners: Vec3[] = [];
    for (const [x, y] of ring) {
      const dir = this.ray(x, y);
      const t = (groundY - this.eye.y) / (dir.y < -0.001 ? dir.y : -0.001);
      corners.push({ x: this.eye.x + dir.x * t, y: groundY, z: this.eye.z + dir.z * t });
    }
    return corners;
  }
}

/** Whether a point on the ground lies inside a convex quadrilateral. */
export function pointInQuad(point: Vec3, quad: Vec3[]): boolean {
  let sign = 0;
  for (let i = 0; i < quad.length; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % quad.length];
    const crossZ = (b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x);
    if (Math.abs(crossZ) < 1e-6) continue;
    const s = crossZ > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

// --- Picking -----------------------------------------------------------------

export type PickKind = 'ground' | 'actor' | 'vehicle' | 'prop';

export interface RtsPick {
  kind: PickKind;
  id: string | null;
  point: Vec3;
  actor?: ActorState;
  vehicle?: VehicleState;
  prop?: PropState;
}

function propPickPoint(prop: PropState): Vec3 {
  return { x: prop.position.x, y: prop.position.y + 1.1, z: prop.position.z };
}

// --- Commander ----------------------------------------------------------------

export interface RtsCommanderHooks {
  /** Called when a worker delivers supplies to the depot. */
  onResources(amount: number): void;
  /** Called when a unit is destroyed by the player. */
  onDestroyed(position: Vec3): void;
}

function emptyCommand(): InputCommand {
  return {
    moveX: 0,
    moveZ: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
    cameraYaw: 0,
    cameraPitch: 0,
    jumpPressed: false,
    jumpHeld: false,
    sprintHeld: false,
    crouchHeld: false,
    firePressed: false,
    fireHeld: false,
    aimHeld: false,
    reloadPressed: false,
    interactPressed: false,
    moveAbilitySlot: 0,
    weaponSlot: 0,
    pointerNdcX: 0,
    pointerNdcY: 0,
    selectClick: false,
    commandClick: false,
  };
}

export class RtsCommander {
  /** Player orders, keyed by actor or vehicle id. */
  readonly orders = new Map<string, RtsOrder>();
  /** Control groups, keyed by slot number. */
  readonly groups = new Map<number, string[]>();
  /** Per-unit supply cargo for the workers. */
  readonly cargo = new Map<string, number>();
  /** Set while the player has armed an attack-move. */
  attackMoveArmed = false;

  private readonly probe = new CameraProbe();
  private readonly cycleCursor = new Map<number, number>();
  private readonly hooks: RtsCommanderHooks;

  constructor(hooks: RtsCommanderHooks) {
    this.hooks = hooks;
  }

  get cameraProbe(): CameraProbe {
    return this.probe;
  }

  observeCamera(
    eye: Vec3,
    anchor: Vec3,
    cmd: InputCommand,
    dt: number,
  ): void {
    this.probe.observe(
      eye,
      anchor,
      cmd.pointerNdcX,
      cmd.pointerNdcY,
      cmd.worldRayDir,
      dt,
    );
  }

  // --- Selection -------------------------------------------------------------

  /** Every unit id the player currently has selected. */
  selectedIds(world: WorldState): string[] {
    const ids: string[] = [];
    for (const a of world.actors) {
      if (a.selected && a.alive && !a.isPlayer) ids.push(a.id);
    }
    for (const v of world.vehicles) {
      if (v.selected && v.health > 0) ids.push(v.id);
    }
    return ids;
  }

  /** The selected units the player can actually give orders to. */
  commandable(world: WorldState): { actors: ActorState[]; vehicles: VehicleState[] } {
    const actors = world.actors.filter(
      (a) => a.selected && a.alive && !a.isPlayer && a.team === 'blue',
    );
    const vehicles = world.vehicles.filter((v) => v.selected && v.health > 0 && v.team === 'blue');
    return { actors, vehicles };
  }

  private applySelection(world: WorldState, ids: Set<string>): void {
    for (const a of world.actors) {
      if (a.isPlayer) continue;
      a.selected = ids.has(a.id);
    }
    for (const v of world.vehicles) {
      v.selected = ids.has(v.id);
    }
  }

  selectAllFriendly(world: WorldState): void {
    const ids = new Set<string>();
    for (const a of world.actors) {
      if (a.team === 'blue' && a.alive && !a.isPlayer) ids.add(a.id);
    }
    for (const v of world.vehicles) {
      if (v.team === 'blue' && v.health > 0) ids.add(v.id);
    }
    this.applySelection(world, ids);
  }

  /**
   * Selects every unit of the same kind as the one that was clicked, which is
   * what a double click means in every RTS worth copying.
   */
  selectSameKind(world: WorldState, pick: RtsPick): void {
    const ids = new Set<string>();
    if (pick.kind === 'actor' && pick.actor) {
      const role = pick.actor.aiRole;
      const friendly = pick.actor.team === 'blue';
      for (const a of world.actors) {
        if (!a.alive || a.isPlayer) continue;
        if (friendly && (a.team !== 'blue' || a.aiRole !== role)) continue;
        if (!friendly && (a.team === 'blue' || a.aiRole !== role)) continue;
        ids.add(a.id);
      }
    } else if (pick.kind === 'vehicle' && pick.vehicle) {
      const defId = pick.vehicle.vehicleDefId;
      const friendly = pick.vehicle.team === 'blue';
      for (const v of world.vehicles) {
        if (v.health <= 0) continue;
        if (friendly && (v.team !== 'blue' || v.vehicleDefId !== defId)) continue;
        if (!friendly && (v.team === 'blue' || v.vehicleDefId !== defId)) continue;
        ids.add(v.id);
      }
    }
    if (ids.size === 0) return;
    if (pick.kind === 'actor' && pick.actor && pick.actor.team !== 'blue') {
      // Inspecting an enemy must not cost the player their own squad.
      this.applySelection(world, new Set(this.selectedIds(world)));
      for (const id of ids) this.addToSelection(world, id);
      return;
    }
    if (pick.kind === 'vehicle' && pick.vehicle && pick.vehicle.team !== 'blue') {
      this.applySelection(world, new Set(this.selectedIds(world)));
      for (const id of ids) this.addToSelection(world, id);
      return;
    }
    this.applySelection(world, ids);
  }

  /** Adds one entity to the current selection. */
  private addToSelection(world: WorldState, id: string): void {
    for (const a of world.actors) {
      if (a.id === id) a.selected = true;
    }
    for (const v of world.vehicles) {
      if (v.id === id) v.selected = true;
    }
  }

  /**
   * Click selection: the unit under the pointer, or nothing at all.
   *
   * Clicking an enemy inspects it without giving up the player's own
   * selection, so a right click straight afterwards can attack it.
   */
  clickSelect(world: WorldState, pick: RtsPick): void {
    if (pick.kind === 'ground') {
      this.applySelection(world, new Set());
      return;
    }
    const friendly =
      (pick.kind === 'actor' && pick.actor?.team === 'blue') ||
      (pick.kind === 'vehicle' && pick.vehicle?.team === 'blue') ||
      (pick.kind === 'prop' && pick.prop?.team === 'blue');
    if (friendly || !pick.id) {
      this.applySelection(world, new Set(pick.id ? [pick.id] : []));
      return;
    }
    const kept = this.selectedIds(world).filter((id) => {
      const actor = world.actors.find((a) => a.id === id);
      if (actor) return actor.team === 'blue';
      const vehicle = world.vehicles.find((v) => v.id === id);
      return vehicle ? vehicle.team === 'blue' : false;
    });
    this.applySelection(world, new Set([...kept, pick.id]));
  }

  /**
   * Box selection: everything friendly inside the dragged rectangle.
   *
   * The rectangle is unprojected onto the ground plane, which keeps the
   * selection correct whatever the camera pitch and zoom are.
   */
  boxSelect(
    world: WorldState,
    rect: ScreenRect,
    groundY: number,
    fallbackCentre: Vec3 | undefined,
  ): void {
    const ids = new Set<string>();
    if (this.probe.usable) {
      const quad = this.probe.groundQuad(rect, groundY);
      for (const a of world.actors) {
        if (a.team !== 'blue' || !a.alive || a.isPlayer) continue;
        if (pointInQuad(a.position, quad)) ids.add(a.id);
      }
      for (const v of world.vehicles) {
        if (v.team !== 'blue' || v.health <= 0) continue;
        if (pointInQuad(v.position, quad)) ids.add(v.id);
      }
    } else if (fallbackCentre) {
      // Without a camera basis the best available approximation is a disc
      // around the point under the pointer.
      for (const a of world.actors) {
        if (a.team !== 'blue' || !a.alive || a.isPlayer) continue;
        if (distXZ(a.position, fallbackCentre) <= 4.2) ids.add(a.id);
      }
      for (const v of world.vehicles) {
        if (v.team !== 'blue' || v.health <= 0) continue;
        if (distXZ(v.position, fallbackCentre) <= 4.6) ids.add(v.id);
      }
    }
    this.applySelection(world, ids);
  }

  // --- Control groups --------------------------------------------------------

  assignGroup(world: WorldState, slot: number): void {
    this.groups.set(slot, this.selectedIds(world));
    this.cycleCursor.set(slot, 0);
  }

  recallGroup(world: WorldState, slot: number): void {
    const ids = this.groups.get(slot);
    if (!ids || ids.length === 0) return;
    const alive = new Set(ids.filter((id) => this.isAlive(world, id)));
    this.applySelection(world, alive);
    this.cycleCursor.set(slot, 0);
  }

  /** Steps through a group one unit at a time. */
  cycleGroup(world: WorldState, slot: number): void {
    const ids = (this.groups.get(slot) ?? []).filter((id) => this.isAlive(world, id));
    if (ids.length === 0) return;
    const cursor = (this.cycleCursor.get(slot) ?? 0) % ids.length;
    this.applySelection(world, new Set([ids[cursor]]));
    this.cycleCursor.set(slot, (cursor + 1) % ids.length);
  }

  private isAlive(world: WorldState, id: string): boolean {
    const actor = world.actors.find((a) => a.id === id);
    if (actor) return actor.alive;
    const vehicle = world.vehicles.find((v) => v.id === id);
    return vehicle ? vehicle.health > 0 : false;
  }

  // --- Orders ----------------------------------------------------------------

  setOrder(id: string, order: RtsOrder): void {
    this.orders.set(id, order);
  }

  /** Appends an order behind the ones the unit already has. */
  queueOrder(id: string, order: RtsOrder): void {
    const current = this.orders.get(id);
    if (!current) {
      this.orders.set(id, order);
      return;
    }
    current.queue.push(order);
  }

  getOrder(id: string): RtsOrder | undefined {
    return this.orders.get(id);
  }

  /** Stops the unit where it stands: no move order, no target, no firing. */
  stop(id: string): void {
    this.orders.set(id, makeOrder('stop'));
  }

  /** Holds the unit on the spot and stops it chasing. */
  hold(id: string): void {
    this.orders.set(id, makeOrder('hold'));
  }

  /** Guards the current spot, returning to it if the unit is dragged away. */
  guard(id: string, post: Vec3): void {
    this.orders.set(id, makeOrder('guard', { post: { ...post } }));
  }

  /** Removes the selected units from the battlefield. */
  destroySelection(world: WorldState, units: { actors: ActorState[]; vehicles: VehicleState[] }): void {
    for (const a of units.actors) {
      if (!a.alive) continue;
      a.alive = false;
      a.health = 0;
      a.deaths++;
      this.orders.delete(a.id);
      this.hooks.onDestroyed({ ...a.position });
      world.events.emit('actor:killed', {
        targetId: a.id,
        targetTeam: a.team,
        attackerId: a.id,
        attackerTeam: a.team,
        position: { ...a.position },
      });
    }
    for (const v of units.vehicles) {
      if (v.health <= 0) continue;
      v.health = 0;
      this.orders.delete(v.id);
      this.hooks.onDestroyed({ ...v.position });
      world.events.emit('vehicle:destroyed', { vehicleId: v.id, attackerId: v.id });
    }
    this.applySelection(world, new Set());
  }

  // --- Per-frame simulation --------------------------------------------------

  /**
   * Advances every player-owned unit according to its order.
   *
   * Enemy units keep using the shared AI in `sim/ai.ts`; only the blue units
   * the player commands are stepped here.
   */
  step(
    world: WorldState,
    nav: NavGrid,
    dt: number,
  ): void {
    for (const actor of world.actors) {
      if (!actor.alive || actor.isPlayer || actor.team !== 'blue') continue;
      if (actor.aiRole !== 'rts_soldier' && actor.aiRole !== 'rts_worker') continue;
      this.stepActor(world, nav, actor, dt);
    }
    for (const vehicle of world.vehicles) {
      if (vehicle.health <= 0 || vehicle.team !== 'blue') continue;
      if (vehicle.aiRole !== 'rts_tank') continue;
      this.stepVehicle(world, nav, vehicle, dt);
    }
  }

  private stepActor(
    world: WorldState,
    nav: NavGrid,
    actor: ActorState,
    dt: number,
  ): void {
    const cmd = emptyCommand();
    const order = this.orders.get(actor.id);
    const gear = world.registry.getGear(
      actor.gearIds[actor.activeGearIndex % Math.max(1, actor.gearIds.length)],
    );
    const weaponRange = Math.min(gear?.range ?? 12, MAX_ENGAGE_RANGE);

    let moveX = 0;
    let moveZ = 0;
    let aimAt: Vec3 | null = null;
    let stopToFight = false;

    const nearestEnemy = this.nearestEnemy(world, actor.position, weaponRange);

    switch (order?.kind) {
      case 'move': {
        if (order.target) {
          const dir = this.steerTo(world, nav, actor, order.target, dt);
          moveX = dir.x;
          moveZ = dir.z;
        }
        // Units on the move shoot what they pass, but they never break step.
        if (nearestEnemy && distXZ(actor.position, nearestEnemy.point) <= MOVE_ENGAGE_RADIUS) {
          aimAt = nearestEnemy.point;
        }
        break;
      }
      case 'attackMove': {
        const blocker = order.target
          ? this.nearestEnemy(world, actor.position, ATTACK_MOVE_ENGAGE_RADIUS)
          : null;
        if (blocker) {
          aimAt = blocker.point;
          stopToFight = true;
        } else if (order.target) {
          const dir = this.steerTo(world, nav, actor, order.target, dt);
          moveX = dir.x;
          moveZ = dir.z;
        }
        break;
      }
      case 'attack': {
        const target = order.targetId ? this.resolveTarget(world, order.targetId) : null;
        if (!target) {
          this.completeOrder(actor.id);
          break;
        }
        const distance = distXZ(actor.position, target.point);
        if (distance > weaponRange * 0.85) {
          const dir = this.steerTo(world, nav, actor, target.point, dt);
          moveX = dir.x;
          moveZ = dir.z;
        }
        aimAt = target.point;
        break;
      }
      case 'hold': {
        if (nearestEnemy) aimAt = nearestEnemy.point;
        break;
      }
      case 'stop': {
        // Fully passive: the unit stands where it was told to stand.
        break;
      }
      case 'guard': {
        const post = order.post;
        if (post && distXZ(actor.position, post) > GUARD_RETURN_DISTANCE) {
          const dir = this.steerTo(world, nav, actor, post, dt);
          moveX = dir.x;
          moveZ = dir.z;
        }
        if (nearestEnemy) aimAt = nearestEnemy.point;
        break;
      }
      case 'repair': {
        const prop = order.targetId ? world.props.find((p) => p.id === order.targetId) : undefined;
        if (!prop || !prop.active) {
          this.completeOrder(actor.id);
          break;
        }
        const distance = distXZ(actor.position, prop.position);
        if (distance > REPAIR_RANGE) {
          const dir = this.steerTo(world, nav, actor, prop.position, dt);
          moveX = dir.x;
          moveZ = dir.z;
        } else {
          const max = prop.maxHealth ?? prop.value;
          if (prop.value < max) {
            prop.value = Math.min(max, prop.value + REPAIR_PER_SECOND * dt);
          } else {
            this.completeOrder(actor.id);
          }
        }
        break;
      }
      case 'gather': {
        const prop = order.targetId ? world.props.find((p) => p.id === order.targetId) : undefined;
        const carried = this.cargo.get(actor.id) ?? 0;
        if (carried > 0) {
          const depot = this.findDepot(world, actor.team);
          const dropPoint = depot?.position ?? actor.position;
          if (distXZ(actor.position, dropPoint) > 3.2) {
            const dir = this.steerTo(world, nav, actor, dropPoint, dt);
            moveX = dir.x;
            moveZ = dir.z;
          } else {
            this.hooks.onResources(carried);
            this.cargo.set(actor.id, 0);
            this.completeOrder(actor.id);
          }
          break;
        }
        if (!prop || !prop.active) {
          this.completeOrder(actor.id);
          break;
        }
        if (distXZ(actor.position, prop.position) > GATHER_RANGE) {
          const dir = this.steerTo(world, nav, actor, prop.position, dt);
          moveX = dir.x;
          moveZ = dir.z;
        } else {
          prop.active = false;
          this.cargo.set(actor.id, prop.value);
        }
        break;
      }
      default: {
        // No order: a worker keeps harvesting, a soldier holds the ground and
        // opens fire on anything that closes in.
        if (actor.aiRole === 'rts_worker') {
          const dir = this.stepIdleWorker(world, nav, actor);
          moveX = dir.x;
          moveZ = dir.z;
        } else {
          const close = this.nearestEnemy(world, actor.position, IDLE_ENGAGE_RADIUS);
          if (close) aimAt = close.point;
        }
        break;
      }
    }

    if (stopToFight) {
      moveX = 0;
      moveZ = 0;
    }

    // Keep the squad from stacking on top of itself while it is on the move.
    // A unit that was told to stand still must not be shoved by its neighbours.
    let dirX = moveX;
    let dirZ = moveZ;
    if (Math.hypot(moveX, moveZ) > 0.01) {
      const sep = this.separation(world, actor);
      dirX += sep.x;
      dirZ += sep.z;
      const len = Math.hypot(dirX, dirZ);
      if (len > 1) {
        dirX /= len;
        dirZ /= len;
      }
    }
    cmd.moveX = dirX;
    cmd.moveZ = dirZ;

    if (aimAt) {
      const dx = aimAt.x - actor.position.x;
      const dz = aimAt.z - actor.position.z;
      const horizontal = Math.max(0.5, Math.hypot(dx, dz));
      actor.yaw = Math.atan2(dx, dz);
      actor.pitch = -Math.atan2(aimAt.y - actor.position.y, horizontal);
      const inRange = horizontal <= weaponRange + 0.5;
      const grace = actor.aiSpawnGrace ?? 0;
      if (inRange && grace <= 0) {
        cmd.firePressed = true;
        cmd.fireHeld = true;
      }
    }

    stepCharacterController(world, actor, cmd, dt, false);
    stepActorCombat(world, actor, cmd, dt);
  }

  private stepVehicle(
    world: WorldState,
    nav: NavGrid,
    vehicle: VehicleState,
    dt: number,
  ): void {
    const cmd = emptyCommand();
    const order = this.orders.get(vehicle.id);
    const turretRange = 20;

    let aimAt: Vec3 | null = null;
    let destination: Vec3 | null = null;
    let stopToFight = false;

    const enemy = this.nearestEnemy(world, vehicle.position, turretRange);

    switch (order?.kind) {
      case 'move': {
        destination = order.target ?? null;
        if (enemy && distXZ(vehicle.position, enemy.point) <= MOVE_ENGAGE_RADIUS) {
          aimAt = enemy.point;
        }
        break;
      }
      case 'attackMove': {
        const blocker = this.nearestEnemy(world, vehicle.position, turretRange + 4);
        if (blocker) {
          aimAt = blocker.point;
          stopToFight = true;
        } else {
          destination = order.target ?? null;
        }
        break;
      }
      case 'attack': {
        const target = order.targetId ? this.resolveTarget(world, order.targetId) : null;
        if (!target) {
          this.completeOrder(vehicle.id);
          break;
        }
        if (distXZ(vehicle.position, target.point) > turretRange * 0.8) {
          destination = target.point;
        }
        aimAt = target.point;
        break;
      }
      case 'hold':
      case 'guard': {
        if (enemy) aimAt = enemy.point;
        break;
      }
      case 'stop': {
        break;
      }
      default: {
        if (enemy && distXZ(vehicle.position, enemy.point) <= IDLE_ENGAGE_RADIUS) {
          aimAt = enemy.point;
        }
        break;
      }
    }

    if (destination && !stopToFight) {
      const steer = this.steerVehicleTo(world, nav, vehicle, destination, dt);
      cmd.moveZ = steer.moveZ;
      cmd.moveX = steer.moveX;
    } else {
      cmd.moveZ = 0;
      cmd.moveX = 0;
      // A stationary tank turns its hull to face what it is shooting at.
      if (aimAt) {
        vehicle.yaw = Math.atan2(aimAt.x - vehicle.position.x, aimAt.z - vehicle.position.z);
      }
    }

    if (aimAt) {
      // The turret follows the command's camera yaw when no world ray is
      // supplied, which is exactly the hook the vehicle step exposes.
      cmd.cameraYaw = Math.atan2(aimAt.x - vehicle.position.x, aimAt.z - vehicle.position.z);
      if ((vehicle.aiFireGrace ?? 0) <= 0) {
        cmd.firePressed = true;
        cmd.fireHeld = true;
      }
    }

    stepVehicle(world, vehicle, cmd, dt);
  }

  // --- Helpers ----------------------------------------------------------------

  /** Pops the next queued order, or clears the order entirely. */
  private completeOrder(id: string): void {
    const current = this.orders.get(id);
    if (current && current.queue.length > 0) {
      const next = current.queue.shift()!;
      this.orders.set(id, next);
      return;
    }
    this.orders.delete(id);
  }

  private resolveTarget(world: WorldState, id: string): { point: Vec3 } | null {
    const actor = world.actors.find((a) => a.id === id);
    if (actor) {
      if (!actor.alive) return null;
      return { point: { x: actor.position.x, y: actor.position.y + 1.15, z: actor.position.z } };
    }
    const vehicle = world.vehicles.find((v) => v.id === id);
    if (vehicle) {
      if (vehicle.health <= 0) return null;
      return { point: { x: vehicle.position.x, y: vehicle.position.y + 0.72, z: vehicle.position.z } };
    }
    const prop = world.props.find((p) => p.id === id);
    if (prop) {
      if (!prop.active) return null;
      return { point: propPickPoint(prop) };
    }
    return null;
  }

  private nearestEnemy(
    world: WorldState,
    from: Vec3,
    radius: number,
  ): { point: Vec3; id: string } | null {
    let best: { point: Vec3; id: string } | null = null;
    let bestDist = radius;
    for (const a of world.actors) {
      if (!a.alive || a.isPlayer || a.team === 'blue' || a.team === 'neutral') continue;
      const d = distXZ(from, a.position);
      if (d < bestDist) {
        bestDist = d;
        best = { point: { x: a.position.x, y: a.position.y + 1.15, z: a.position.z }, id: a.id };
      }
    }
    for (const v of world.vehicles) {
      if (v.health <= 0 || v.team === 'blue' || v.team === 'neutral') continue;
      const d = distXZ(from, v.position);
      if (d < bestDist) {
        bestDist = d;
        best = { point: { x: v.position.x, y: v.position.y + 0.72, z: v.position.z }, id: v.id };
      }
    }
    for (const p of world.props) {
      if (!p.active || !p.maxHealth || !p.team || p.team === 'blue' || p.team === 'neutral') continue;
      const d = distXZ(from, p.position);
      if (d < bestDist) {
        bestDist = d;
        best = { point: propPickPoint(p), id: p.id };
      }
    }
    return best;
  }

  private findDepot(world: WorldState, team: string): PropState | undefined {
    return (
      world.props.find((p) => p.active && p.team === team && p.kind === 'supply_center') ??
      world.props.find((p) => p.active && p.team === team && p.kind === 'hq')
    );
  }

  private separation(world: WorldState, actor: ActorState): { x: number; z: number } {
    let sx = 0;
    let sz = 0;
    for (const other of world.actors) {
      if (other.id === actor.id || !other.alive) continue;
      const dx = actor.position.x - other.position.x;
      const dz = actor.position.z - other.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01 && d < 1.3) {
        const weight = ((1.3 - d) / 1.3) * 0.85;
        sx += (dx / d) * weight;
        sz += (dz / d) * weight;
      }
    }
    for (const veh of world.vehicles) {
      if (veh.health <= 0) continue;
      const dx = actor.position.x - veh.position.x;
      const dz = actor.position.z - veh.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01 && d < 2.2) {
        const weight = ((2.2 - d) / 2.2) * 1.15;
        sx += (dx / d) * weight;
        sz += (dz / d) * weight;
      }
    }
    return { x: sx, z: sz };
  }

  /** Path-follows an actor towards a destination and returns the direction. */
  private steerTo(
    world: WorldState,
    nav: NavGrid,
    actor: ActorState,
    destination: Vec3,
    dt: number,
  ): { x: number; z: number } {
    const needsPath =
      !actor.aiTargetPos ||
      distXZ(actor.aiTargetPos, destination) > 1.2 ||
      !actor.aiPath ||
      actor.aiPath.length === 0;
    if (needsPath) {
      actor.aiTargetPos = { ...destination };
      actor.aiPath = findPathAStar(nav, actor.position, destination, { allowClimb: false });
    }
    if (!actor.aiPath || actor.aiPath.length === 0) {
      const dx = destination.x - actor.position.x;
      const dz = destination.z - actor.position.z;
      const d = Math.hypot(dx, dz);
      return d > 0.05 ? { x: dx / d, z: dz / d } : { x: 0, z: 0 };
    }
    while (actor.aiPath.length > 1) {
      const wp = actor.aiPath[0];
      if (Math.hypot(wp.x - actor.position.x, wp.y - actor.position.z) < 0.85) {
        actor.aiPath.shift();
      } else {
        break;
      }
    }
    const wp = actor.aiPath[0];
    const dx = wp.x - actor.position.x;
    const dz = wp.y - actor.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.72) {
      actor.aiPath.shift();
      return { x: 0, z: 0 };
    }
    const dirX = dx / d;
    const dirZ = dz / d;

    // A unit that stops making progress has run into a corner or a wall it
    // cannot path around, so it steps sideways and tries again.
    if (!actor.aiLastPos) {
      actor.aiLastPos = { ...actor.position };
      actor.aiStuckTimer = 0;
    } else if (distXZ(actor.position, actor.aiLastPos) < 0.15) {
      actor.aiStuckTimer = (actor.aiStuckTimer ?? 0) + dt;
      if ((actor.aiStuckTimer ?? 0) > 0.55) {
        actor.aiStuckTimer = 0;
        actor.aiPath = findPathAStar(nav, actor.position, destination, { allowClimb: false });
        actor.aiLastPos = { ...actor.position };
        const side = actor.id.charCodeAt(actor.id.length - 1) % 2 === 0 ? 1 : -1;
        return { x: -dirZ * side, z: dirX * side };
      }
    } else {
      actor.aiStuckTimer = 0;
      actor.aiLastPos = { ...actor.position };
    }
    return { x: dirX, z: dirZ };
  }

  /** Path-follows a vehicle and returns the throttle and steering inputs. */
  private steerVehicleTo(
    world: WorldState,
    nav: NavGrid,
    vehicle: VehicleState,
    destination: Vec3,
    dt: number,
  ): { moveX: number; moveZ: number } {
    const timer = vehicle.aiStateTimer ?? 0;
    vehicle.aiStateTimer = timer - dt;
    if (vehicle.aiStateTimer <= 0 || !vehicle.aiPath || vehicle.aiPath.length === 0) {
      vehicle.aiStateTimer = 0.75;
      vehicle.aiPath = findPathAStar(nav, vehicle.position, destination, {
        allowClimb: false,
        wideVehicle: true,
      });
    }
    let steerTarget = destination;
    while (vehicle.aiPath && vehicle.aiPath.length > 0) {
      const wp = vehicle.aiPath[0];
      if (Math.hypot(wp.x - vehicle.position.x, wp.y - vehicle.position.z) < 2.1) {
        vehicle.aiPath.shift();
      } else {
        break;
      }
    }
    if (vehicle.aiPath && vehicle.aiPath.length > 0) {
      steerTarget = { x: vehicle.aiPath[0].x, y: 0, z: vehicle.aiPath[0].y };
    }
    const dx = steerTarget.x - vehicle.position.x;
    const dz = steerTarget.z - vehicle.position.z;
    const desiredYaw = Math.atan2(dx, dz);
    const diff = wrapAngle(desiredYaw - vehicle.yaw);

    // A tank that stops making progress has driven itself into something it
    // cannot turn away from, so it backs off for a moment.
    if (!vehicle.aiLastPos) {
      vehicle.aiLastPos = { ...vehicle.position };
      vehicle.aiStuckTimer = 0;
    } else if (distXZ(vehicle.position, vehicle.aiLastPos) < 0.25) {
      vehicle.aiStuckTimer = (vehicle.aiStuckTimer ?? 0) + dt;
      if ((vehicle.aiStuckTimer ?? 0) > 0.7) {
        vehicle.aiStuckTimer = 0;
        vehicle.aiPath = undefined;
        vehicle.aiLastPos = { ...vehicle.position };
        return { moveZ: 0.7, moveX: diff > 0 ? -0.8 : 0.8 };
      }
    } else {
      vehicle.aiStuckTimer = 0;
      vehicle.aiLastPos = { ...vehicle.position };
    }

    return {
      moveZ: Math.abs(diff) > 0.9 ? -0.35 : -0.88,
      moveX: diff > 0.14 ? -0.95 : diff < -0.14 ? 0.95 : 0,
    };
  }

  // --- Default worker behaviour ------------------------------------------------

  /**
   * Workers without an order keep harvesting: walk to the nearest crate,
   * carry it back to the depot, and sell it.
   */
  private stepIdleWorker(
    world: WorldState,
    nav: NavGrid,
    actor: ActorState,
  ): { x: number; z: number } {
    const carried = this.cargo.get(actor.id) ?? 0;
    if (carried > 0) {
      const depot = this.findDepot(world, actor.team);
      const dropPoint = depot?.position ?? actor.position;
      if (distXZ(actor.position, dropPoint) > 3.2) {
        return this.steerTo(world, nav, actor, dropPoint, 0);
      }
      this.hooks.onResources(carried);
      this.cargo.set(actor.id, 0);
      actor.aiTargetPos = undefined;
      actor.aiPath = undefined;
      return { x: 0, z: 0 };
    }
    let nearest: PropState | null = null;
    let nearestDist = Infinity;
    for (const p of world.props) {
      if (p.kind !== 'resource' || !p.active) continue;
      const d = distXZ(actor.position, p.position);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = p;
      }
    }
    if (!nearest) return { x: 0, z: 0 };
    if (distXZ(actor.position, nearest.position) > GATHER_RANGE) {
      return this.steerTo(world, nav, actor, nearest.position, 0);
    }
    nearest.active = false;
    this.cargo.set(actor.id, nearest.value);
    actor.aiTargetPos = undefined;
    actor.aiPath = undefined;
    return { x: 0, z: 0 };
  }

  /** Finds whatever sits under the pointer. */
  pick(
    world: WorldState,
    pointerNdcX: number,
    pointerNdcY: number,
    groundPoint: Vec3,
  ): RtsPick {
    // Screen space first: it is what the player actually aimed at, and it
    // still works for tall buildings whose roof is nowhere near their base.
    if (this.probe.usable) {
      let best: RtsPick | null = null;
      let bestScore = PICK_NDC_RADIUS;
      const consider = (kind: PickKind, id: string, point: Vec3, extra: Partial<RtsPick>): void => {
        const screen = this.probe.project(point);
        if (!screen) return;
        const score = Math.hypot(screen.x - pointerNdcX, screen.y - pointerNdcY);
        if (score < bestScore) {
          bestScore = score;
          best = { kind, id, point, ...extra };
        }
      };
      for (const a of world.actors) {
        if (!a.alive || a.isPlayer) continue;
        consider(
          'actor',
          a.id,
          { x: a.position.x, y: a.position.y + 1.0, z: a.position.z },
          { actor: a },
        );
      }
      for (const v of world.vehicles) {
        if (v.health <= 0) continue;
        consider(
          'vehicle',
          v.id,
          { x: v.position.x, y: v.position.y + 0.7, z: v.position.z },
          { vehicle: v },
        );
      }
      for (const p of world.props) {
        if (!p.active) continue;
        if (p.kind === 'resource') {
          consider('prop', p.id, { x: p.position.x, y: p.position.y + 0.4, z: p.position.z }, {
            prop: p,
          });
          continue;
        }
        consider('prop', p.id, propPickPoint(p), { prop: p });
      }
      if (best) return best as RtsPick;
    }

    // World space fallback for when the camera basis is unknown.
    let best: RtsPick | null = null;
    let bestDist = PICK_WORLD_RADIUS;
    for (const a of world.actors) {
      if (!a.alive || a.isPlayer) continue;
      const d = distXZ(a.position, groundPoint);
      if (d < bestDist) {
        bestDist = d;
        best = {
          kind: 'actor',
          id: a.id,
          point: { x: a.position.x, y: a.position.y, z: a.position.z },
          actor: a,
        };
      }
    }
    for (const v of world.vehicles) {
      if (v.health <= 0) continue;
      const d = distXZ(v.position, groundPoint);
      if (d < bestDist) {
        bestDist = d;
        best = {
          kind: 'vehicle',
          id: v.id,
          point: { x: v.position.x, y: v.position.y, z: v.position.z },
          vehicle: v,
        };
      }
    }
    for (const p of world.props) {
      if (!p.active) continue;
      const d = distXZ(p.position, groundPoint);
      if (d < bestDist) {
        bestDist = d;
        best = {
          kind: 'prop',
          id: p.id,
          point: { x: p.position.x, y: p.position.y, z: p.position.z },
          prop: p,
        };
      }
    }
    return best ?? { kind: 'ground', id: null, point: groundPoint };
  }
}
