import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { clamp, distXZ } from '../../core/math.ts';
import type {
  ActorState,
  EngineEvent,
  GameModeManifest,
  InputCommand,
  PropState,
  RtsBuildingKind,
  Vec3,
  VehicleState,
} from '../../core/types.ts';
import type { WorldState } from '../../core/world.ts';
import { stepAIActor, stepAIVehicle } from '../../sim/ai.ts';
import { stepProjectiles } from '../../sim/combat.ts';
import { getNavGrid, NavGrid } from '../../sim/nav.ts';
import {
  RtsCommander,
  makeOrder,
  type RtsOrder,
  type RtsPick,
  type ScreenRect,
} from './controls.ts';

const BUILDING_COSTS: Record<RtsBuildingKind, number> = {
  hq: 400,
  supply_center: 120,
  barracks: 140,
  war_factory: 220,
  turret: 90,
};

const BUILDING_HP: Record<RtsBuildingKind, number> = {
  hq: 1200,
  supply_center: 650,
  barracks: 600,
  war_factory: 800,
  turret: 350,
};

/** The building types, in the order the Shift+1..5 hotkeys reach them. */
const BUILD_HOTKEY_ORDER: RtsBuildingKind[] = [
  'hq',
  'supply_center',
  'barracks',
  'war_factory',
  'turret',
];

const TRAIN_COSTS = { worker: 50, soldier: 75, tank: 180 };

/** Screen-space drag that counts as a selection box rather than a click. */
const DRAG_THRESHOLD = 0.02;

export class RtsGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('rts')!;

  private nav!: NavGrid;
  private resources = 320;
  private blueBase: Vec3 = { x: 8, y: 0, z: 40 };
  private redBase: Vec3 = { x: 40, y: 0, z: 8 };
  private buildKind: RtsBuildingKind | null = null;
  private aiWaveTimer = 22;
  private aiWaveCount = 0;
  private ended = false;

  private commander!: RtsCommander;
  /** A HUD action waiting for the next frame, so a digit press can veto it. */
  private pendingAction: 'worker' | 'soldier' | 'tank' | 'selectAll' | null = null;
  /** Set while a training action is waiting to see whether a digit vetoes it. */
  private trainDispatched = false;
  private trainUndo: (() => void) | null = null;
  private lastDragRect: ScreenRect | null = null;
  /** True while the S key is down after it issued a stop order. */
  private stopKeyLatched = false;

  init(ctx: GameContext): void {
    this.nav = getNavGrid(ctx.world);
    this.resources = 320;
    this.buildKind = null;
    this.aiWaveTimer = 22;
    this.aiWaveCount = 0;
    this.ended = false;
    this.pendingAction = null;
    this.lastDragRect = null;
    this.stopKeyLatched = false;

    this.commander = new RtsCommander({
      onResources: (amount) => {
        this.resources += amount;
      },
      onDestroyed: (position) => {
        ctx.world.events.emit('combat:explosion', { position, radius: 1.6 });
      },
    });

    const w = ctx.world.grid.width;
    const d = ctx.world.grid.depth;
    const aZone = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? { x: 8, y: 0, z: d - 8 };
    const bZone = ctx.world.zones.find((z) => z.kind === 'spawn_b') ?? { x: w - 8, y: 0, z: 8 };
    this.blueBase = { x: aZone.x, y: ctx.findSafeGroundY(aZone.x, aZone.z), z: aZone.z };
    this.redBase = { x: bZone.x, y: ctx.findSafeGroundY(bZone.x, bZone.z), z: bZone.z };

    // Hidden tactical camera anchor centered over Blue HQ initially so player sees their base immediately
    const camAnchor = ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: this.blueBase.x + 4, y: 0, z: this.blueBase.z - 4 },
      yaw: 2.38,
    });
    camAnchor.alive = false;

    // Blue Generals Base (Command Center, Supply Depot, Barracks)
    this.placeBuilding(ctx, 'hq', 'blue', { x: this.blueBase.x, y: 0, z: this.blueBase.z });
    this.placeBuilding(ctx, 'supply_center', 'blue', { x: this.blueBase.x + 5, y: 0, z: this.blueBase.z });
    this.placeBuilding(ctx, 'barracks', 'blue', { x: this.blueBase.x, y: 0, z: this.blueBase.z - 5 });

    // Starter Blue Economy + Combined Arms Squad (2 Workers, 2 Riflemen, 1 Tank)
    this.spawnUnit(ctx, 'blue', 'rts_worker', { x: this.blueBase.x + 3.5, y: 0, z: this.blueBase.z + 2 });
    this.spawnUnit(ctx, 'blue', 'rts_worker', { x: this.blueBase.x + 5.5, y: 0, z: this.blueBase.z + 2 });
    this.spawnUnit(ctx, 'blue', 'rts_soldier', { x: this.blueBase.x + 3, y: 0, z: this.blueBase.z - 5 });
    this.spawnUnit(ctx, 'blue', 'rts_soldier', { x: this.blueBase.x + 5, y: 0, z: this.blueBase.z - 5 });
    this.spawnTank(ctx, 'blue', { x: this.blueBase.x + 7, y: 0, z: this.blueBase.z - 4 }, Math.PI * 0.75);

    // Red Generals Base (HQ, Supply Depot, Barracks, War Factory, 2 Guard Turrets)
    this.placeBuilding(ctx, 'hq', 'red', { x: this.redBase.x, y: 0, z: this.redBase.z });
    this.placeBuilding(ctx, 'supply_center', 'red', { x: this.redBase.x - 5, y: 0, z: this.redBase.z });
    this.placeBuilding(ctx, 'barracks', 'red', { x: this.redBase.x, y: 0, z: this.redBase.z + 5 });
    this.placeBuilding(ctx, 'war_factory', 'red', { x: this.redBase.x - 5.5, y: 0, z: this.redBase.z + 5.5 });
    this.placeBuilding(ctx, 'turret', 'red', { x: this.redBase.x - 7, y: 0, z: this.redBase.z + 2 });
    this.placeBuilding(ctx, 'turret', 'red', { x: this.redBase.x - 2, y: 0, z: this.redBase.z + 8 });

    // Red Base Garrison
    for (let i = 0; i < 3; i++) {
      this.spawnUnit(ctx, 'red', 'rts_soldier', {
        x: this.redBase.x - 4 + i * 1.5,
        y: 0,
        z: this.redBase.z + 7.5,
      });
    }
    this.spawnTank(ctx, 'red', { x: this.redBase.x - 8, y: 0, z: this.redBase.z + 6 }, -Math.PI * 0.25);

    // Supply Crate Deposits (near Blue base, West flank, Center Ridge, East flank, Red base)
    const supplyHubs: Vec3[] = [
      { x: this.blueBase.x + 11, y: 0, z: this.blueBase.z + 1 },
      { x: w * 0.28, y: 0, z: d * 0.34 },
      { x: w * 0.5, y: 0, z: d * 0.5 },
      { x: w * 0.72, y: 0, z: d * 0.66 },
      { x: this.redBase.x - 11, y: 0, z: this.redBase.z - 1 },
    ];
    for (const hub of supplyHubs) {
      for (let i = 0; i < 4; i++) {
        const rx = clamp(hub.x + (i % 2) * 1.3 - 0.6, 2, w - 2);
        const rz = clamp(hub.z + Math.floor(i / 2) * 1.3 - 0.6, 2, d - 2);
        ctx.world.spawnProp({
          kind: 'resource',
          position: { x: rx, y: ctx.findSafeGroundY(rx, rz), z: rz },
          value: 45,
        });
      }
    }

    this.nav.rebuild(ctx.world);
    this.syncHud(ctx);
  }

  private placeBuilding(
    ctx: GameContext,
    kind: RtsBuildingKind,
    team: 'blue' | 'red',
    pos: Vec3,
  ): PropState {
    const clampedPos: Vec3 = {
      x: clamp(pos.x, 3.5, ctx.world.grid.width - 3.5),
      y: ctx.findSafeGroundY(pos.x, pos.z),
      z: clamp(pos.z, 3.5, ctx.world.grid.depth - 3.5),
    };
    const hp = BUILDING_HP[kind];
    const prop = ctx.world.spawnProp({
      kind,
      team,
      position: clampedPos,
      value: hp,
      maxHealth: hp,
    });
    if (this.nav) this.nav.rebuild(ctx.world);
    return prop;
  }

  private spawnUnit(
    ctx: GameContext,
    team: 'blue' | 'red',
    role: 'rts_worker' | 'rts_soldier',
    pos: Vec3,
  ): ActorState {
    const px = clamp(pos.x, 2, ctx.world.grid.width - 2);
    const pz = clamp(pos.z, 2, ctx.world.grid.depth - 2);
    const unit = ctx.world.spawnActor({
      isPlayer: false,
      characterId: role === 'rts_worker' ? 'clay_runner' : 'clay_knight',
      team,
      aiRole: role,
      position: { x: px, y: ctx.findSafeGroundY(px, pz), z: pz },
      gearIds: role === 'rts_soldier' ? ['ak_rifle'] : ['sword'],
    });
    if (team === 'blue' && role === 'rts_soldier') unit.selected = true;
    return unit;
  }

  private spawnTank(ctx: GameContext, team: 'blue' | 'red', pos: Vec3, yaw: number): VehicleState {
    const px = clamp(pos.x, 2.5, ctx.world.grid.width - 2.5);
    const pz = clamp(pos.z, 2.5, ctx.world.grid.depth - 2.5);
    const tank = ctx.world.spawnVehicle({
      vehicleDefId: 'tank',
      position: { x: px, y: ctx.findSafeGroundY(px, pz), z: pz },
      yaw,
      team,
      aiRole: 'rts_tank',
    });
    if (team === 'blue') tank.selected = true;
    return tank;
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const world = ctx.world;
    const anchor = world.getPlayerActor();

    if (anchor) {
      if (cmd.worldRayOrigin) {
        this.commander.observeCamera(cmd.worldRayOrigin, anchor.position, cmd, dt);
      }
      this.panCamera(dt, ctx, cmd, anchor);
    }

    this.handleInput(ctx, cmd);

    // Player units follow the order book; the enemy keeps the shared AI.
    this.commander.step(world, this.nav, dt);
    for (const a of world.actors) {
      if (!a.alive || a.isPlayer || a.team === 'blue') continue;
      stepAIActor(world, this.nav, a, dt);
    }

    // Step Blue & Red Tanks with full NavGrid pathfinding
    let buildingCountBefore = 0;
    for (const p of world.props) if (p.active && p.maxHealth) buildingCountBefore++;

    for (const v of world.vehicles) {
      if (v.health > 0 && v.aiRole === 'rts_tank' && v.team !== 'blue') {
        stepAIVehicle(world, v, [], dt, this.nav);
      }
    }

    // Step Guard Turrets
    this.stepTurrets(ctx, dt);
    stepProjectiles(world, dt);

    let buildingCountAfter = 0;
    for (const p of world.props) if (p.active && p.maxHealth) buildingCountAfter++;
    if (buildingCountAfter !== buildingCountBefore) {
      this.nav.rebuild(world);
    }

    // Enemy AI Commander wave production (balanced interval)
    if (!this.ended) {
      this.aiWaveTimer -= dt;
      if (this.aiWaveTimer <= 0) {
        this.aiWaveTimer = 26;
        this.aiWaveCount++;
        const redBarracks = world.props.find(
          (p) => p.active && p.team === 'red' && p.kind === 'barracks',
        );
        const redFactory = world.props.find(
          (p) => p.active && p.team === 'red' && p.kind === 'war_factory',
        );
        if (redBarracks) {
          for (let i = 0; i < 2; i++) {
            const soldier = world.spawnActor({
              isPlayer: false,
              characterId: 'clay_knight',
              team: 'red',
              aiRole: 'rts_soldier',
              position: {
                x: redBarracks.position.x - 1.5 + i * 2,
                y: redBarracks.position.y,
                z: redBarracks.position.z + 2.5,
              },
              gearIds: ['ak_rifle'],
            });
            soldier.aiTargetPos = { ...this.blueBase };
          }
        }
        if (redFactory && this.aiWaveCount % 2 === 0) {
          const tank = world.spawnVehicle({
            vehicleDefId: 'tank',
            position: {
              x: redFactory.position.x - 2.5,
              y: redFactory.position.y,
              z: redFactory.position.z + 3,
            },
            yaw: -Math.PI * 0.25,
            team: 'red',
            aiRole: 'rts_tank',
          });
          tank.aiTargetPos = { ...this.blueBase };
        }
      }
    }

    // Check Generals Victory / Defeat
    const blueHq = world.props.find((p) => p.active && p.team === 'blue' && p.kind === 'hq');
    const redHq = world.props.find((p) => p.active && p.team === 'red' && p.kind === 'hq');
    const redBuildings = world.props.filter((p) => p.active && p.maxHealth && p.team === 'red').length;
    const redForces =
      world.actors.filter((a) => a.alive && a.team === 'red').length +
      world.vehicles.filter((v) => v.health > 0 && v.team === 'red').length;

    if (!this.ended) {
      if (!redHq || (redBuildings === 0 && redForces === 0)) {
        this.ended = true;
        world.hud.statusBanner = 'Victory · Enemy Command Center Destroyed';
      } else if (!blueHq) {
        this.ended = true;
        world.hud.statusBanner = 'Defeat · Allied Command Center Lost';
      }
    }

    this.syncHud(ctx);
  }

  // --- Camera ----------------------------------------------------------------

  /**
   * Pans the tactical camera.
   *
   * Both the arrow keys and WASD drive the camera, but A and S double as the
   * attack-move and stop keys, so their pan contribution is withheld while
   * those orders are live: the ground must not slide out from under an order
   * the player has just given.
   */
  private panCamera(
    dt: number,
    ctx: GameContext,
    cmd: InputCommand,
    anchor: ActorState,
  ): void {
    const wasdX = cmd.panX ?? 0;
    const wasdZ = cmd.panZ ?? 0;
    if (wasdZ <= 0) this.stopKeyLatched = false;

    let forward = -cmd.moveZ;
    let right = cmd.moveX;
    if (wasdZ < 0) forward += -wasdZ;
    if (wasdZ > 0 && !this.stopKeyLatched) forward += wasdZ;
    if (wasdX > 0) right += wasdX;
    if (wasdX < 0 && !this.commander.attackMoveArmed) right += wasdX;

    if (forward === 0 && right === 0) return;
    const sinC = Math.sin(cmd.cameraYaw);
    const cosC = Math.cos(cmd.cameraYaw);
    const panX = forward * sinC + right * -cosC;
    const panZ = forward * cosC + right * sinC;
    anchor.position.x = clamp(anchor.position.x + panX * 22 * dt, 2, ctx.world.grid.width - 2);
    anchor.position.z = clamp(anchor.position.z + panZ * 22 * dt, 2, ctx.world.grid.depth - 2);
  }

  // --- Input -----------------------------------------------------------------

  private handleInput(ctx: GameContext, cmd: InputCommand): void {
    const world = ctx.world;
    const commander = this.commander;

    // A training action dispatched just before this frame may turn out to
    // have been a control-group digit press, in which case it is rolled back.
    if (this.trainDispatched) {
      this.trainDispatched = false;
      if ((cmd.groupSlot ?? 0) > 0 && this.trainUndo) this.trainUndo();
      this.trainUndo = null;
    }

    // A HUD button asked for an action. A digit press in the same frame
    // belongs to the control groups, so it wins.
    if (this.pendingAction) {
      const action = this.pendingAction;
      this.pendingAction = null;
      if (!cmd.groupSlot) {
        if (action === 'selectAll') commander.selectAllFriendly(world);
        else this.train(action, ctx);
      }
    }

    // --- keyboard orders ---
    if (cmd.attackMovePressed) {
      commander.attackMoveArmed = true;
    }
    if (cmd.selectAllPressed) {
      commander.selectAllFriendly(world);
    }
    if (cmd.stopPressed) {
      this.stopKeyLatched = true;
      const units = commander.commandable(world);
      for (const a of units.actors) {
        commander.stop(a.id);
        a.aiTargetPos = undefined;
        a.aiPath = undefined;
        a.velocity.x = 0;
        a.velocity.z = 0;
      }
      for (const v of units.vehicles) {
        commander.stop(v.id);
        v.aiTargetPos = undefined;
        v.aiPath = undefined;
        v.speed = 0;
      }
    }
    if (cmd.holdPositionPressed) {
      for (const a of commander.commandable(world).actors) commander.hold(a.id);
      for (const v of commander.commandable(world).vehicles) commander.hold(v.id);
    }
    if (cmd.guardPressed) {
      for (const a of commander.commandable(world).actors) commander.guard(a.id, a.position);
      for (const v of commander.commandable(world).vehicles) commander.guard(v.id, v.position);
    }
    if (cmd.centreSelectionPressed) {
      this.centreCamera(ctx);
    }
    if (cmd.destroySelectionPressed) {
      commander.destroySelection(world, commander.commandable(world));
    }

    // --- control groups and hotkeys ---
    const slot = cmd.groupSlot ?? 0;
    if (slot > 0) {
      if (cmd.shiftHeld) {
        this.handleShiftHotkey(slot, ctx);
      } else if (cmd.ctrlHeld) {
        commander.assignGroup(world, slot);
      } else if (cmd.groupCycle) {
        commander.cycleGroup(world, slot);
      } else {
        commander.recallGroup(world, slot);
      }
    }

    // --- pointer gestures ---
    const ground = this.groundPoint(ctx, cmd);

    if (cmd.selectClick) {
      this.lastDragRect = null;
      if (this.buildKind) {
        this.placeBuildingAt(ctx, ground);
      } else if (commander.attackMoveArmed) {
        commander.attackMoveArmed = false;
        this.issueOrder(world, makeOrder('attackMove', { target: { ...ground } }), cmd.queueOrder ?? false);
      } else {
        const pick = commander.pick(world, cmd.pointerNdcX, cmd.pointerNdcY, ground);
        if (cmd.doubleClickPressed) {
          commander.selectSameKind(world, pick);
        } else {
          commander.clickSelect(world, pick);
        }
      }
    }

    // The selection box is unprojected onto the ground, so it stays correct
    // at any camera pitch or zoom.
    const rect: ScreenRect = {
      x0: cmd.dragStartNdcX ?? 0,
      y0: cmd.dragStartNdcY ?? 0,
      x1: cmd.dragEndNdcX ?? 0,
      y1: cmd.dragEndNdcY ?? 0,
    };
    const dragged =
      Math.abs(rect.x1 - rect.x0) > DRAG_THRESHOLD || Math.abs(rect.y1 - rect.y0) > DRAG_THRESHOLD;
    if (dragged && !this.sameRect(rect, this.lastDragRect)) {
      this.lastDragRect = rect;
      commander.boxSelect(world, rect, ground.y, ground);
    }

    if (cmd.commandClick && !cmd.destroySelectionPressed) {
      if (this.buildKind) {
        this.buildKind = null;
      } else if (commander.attackMoveArmed) {
        commander.attackMoveArmed = false;
      } else {
        const pick = commander.pick(world, cmd.pointerNdcX, cmd.pointerNdcY, ground);
        const order = this.contextOrder(pick);
        if (order) this.issueOrder(world, order, cmd.queueOrder ?? false);
      }
    }
  }

  /** Shift+1..5 pick a building, Shift+6..8 train, Shift+9 selects everything. */
  private handleShiftHotkey(slot: number, ctx: GameContext): void {
    if (slot >= 1 && slot <= BUILD_HOTKEY_ORDER.length) {
      const kind = BUILD_HOTKEY_ORDER[slot - 1];
      this.buildKind = this.buildKind === kind ? null : kind;
      return;
    }
    if (slot === 6) this.train('worker', ctx);
    else if (slot === 7) this.train('soldier', ctx);
    else if (slot === 8) this.train('tank', ctx);
    else if (slot === 9) this.commander.selectAllFriendly(ctx.world);
  }

  private sameRect(a: ScreenRect, b: ScreenRect | null): boolean {
    if (!b) return false;
    return a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
  }

  /** The point on the ground under the pointer. */
  private groundPoint(ctx: GameContext, cmd: InputCommand): Vec3 {
    const anchor = ctx.world.getPlayerActor();
    const fallback: Vec3 = anchor ? { ...anchor.position } : { x: 0, y: 0, z: 0 };
    const origin = cmd.worldRayOrigin;
    const dir = cmd.worldRayDir;
    if (!origin || !dir) return fallback;
    const tileHit = ctx.raycastTile(origin, dir, 150);
    if (tileHit.hit && tileHit.point) return tileHit.point;
    if (dir.y < -0.05) {
      const tGround = (0 - origin.y) / dir.y;
      if (tGround > 0 && tGround < 160) {
        return {
          x: clamp(origin.x + dir.x * tGround, 2, ctx.world.grid.width - 2),
          y: 0,
          z: clamp(origin.z + dir.z * tGround, 2, ctx.world.grid.depth - 2),
        };
      }
    }
    return fallback;
  }

  /**
   * The order a right click implies: attack an enemy, repair a damaged
   * friendly building, gather a supply crate, or move to the ground.
   */
  private contextOrder(pick: RtsPick): RtsOrder | null {
    if (pick.kind === 'prop' && pick.prop) {
      const prop = pick.prop;
      if (prop.kind === 'resource') {
        return makeOrder('gather', { targetId: prop.id, target: { ...prop.position } });
      }
      if (prop.team && prop.team !== 'blue') {
        return makeOrder('attack', { targetId: prop.id });
      }
      if (prop.team === 'blue' && prop.maxHealth && prop.value < prop.maxHealth) {
        return makeOrder('repair', { targetId: prop.id });
      }
      return makeOrder('move', { target: { ...prop.position } });
    }
    if (pick.kind === 'actor' && pick.actor) {
      if (pick.actor.team !== 'blue') {
        return makeOrder('attack', { targetId: pick.actor.id });
      }
      return makeOrder('move', { target: { ...pick.actor.position } });
    }
    if (pick.kind === 'vehicle' && pick.vehicle) {
      if (pick.vehicle.team !== 'blue') {
        return makeOrder('attack', { targetId: pick.vehicle.id });
      }
      return makeOrder('move', { target: { ...pick.vehicle.position } });
    }
    return makeOrder('move', { target: { ...pick.point } });
  }

  /**
   * Gives an order to every selected unit, queueing it when Shift is held.
   *
   * Positional orders are spread over a loose formation so a squad does not
   * pile onto a single tile.
   */
  private issueOrder(world: WorldState, order: RtsOrder, queue: boolean): void {
    const units = this.commander.commandable(world);
    const total = units.actors.length + units.vehicles.length;
    if (total === 0) return;
    const spread = total > 1 ? Math.min(3.4, 0.9 * Math.sqrt(total)) : 0;
    let index = 0;
    const place = (target: Vec3 | undefined): Vec3 | undefined => {
      if (!target || spread === 0) return target;
      // The golden angle spreads the slots evenly without looking gridded.
      const angle = index * 2.399963;
      index++;
      return {
        x: target.x + Math.cos(angle) * spread,
        y: target.y,
        z: target.z + Math.sin(angle) * spread,
      };
    };
    const issue = (id: string): void => {
      const copy = cloneOrder(order);
      copy.target = place(copy.target);
      if (queue) this.commander.queueOrder(id, copy);
      else this.commander.setOrder(id, copy);
    };
    for (const a of units.actors) issue(a.id);
    for (const v of units.vehicles) issue(v.id);
  }

  /** Moves the camera to the middle of the current selection. */
  private centreCamera(ctx: GameContext): void {
    const anchor = ctx.world.getPlayerActor();
    if (!anchor) return;
    const units = this.commander.commandable(ctx.world);
    let sumX = 0;
    let sumZ = 0;
    let count = 0;
    for (const a of units.actors) {
      sumX += a.position.x;
      sumZ += a.position.z;
      count++;
    }
    for (const v of units.vehicles) {
      sumX += v.position.x;
      sumZ += v.position.z;
      count++;
    }
    if (count === 0) return;
    anchor.position.x = clamp(sumX / count, 2, ctx.world.grid.width - 2);
    anchor.position.z = clamp(sumZ / count, 2, ctx.world.grid.depth - 2);
  }

  private placeBuildingAt(ctx: GameContext, point: Vec3): void {
    if (!this.buildKind) return;
    const cost = BUILDING_COSTS[this.buildKind];
    if (this.resources >= cost) {
      this.resources -= cost;
      this.placeBuilding(ctx, this.buildKind, 'blue', point);
      ctx.world.events.emit('combat:explosion', { position: point, radius: 1.6 });
    }
    this.buildKind = null;
  }

  /**
   * Trains a unit and returns a closure that undoes it.
   *
   * The keyboard shortcut for training shares the number keys with the
   * control groups, so the caller may roll the training back when it turns
   * out the digit was meant as a group key.
   */
  private train(kind: 'worker' | 'soldier' | 'tank', ctx: GameContext): (() => void) | null {
    if (kind === 'worker') {
      if (this.resources < TRAIN_COSTS.worker) return null;
      const spawnBld =
        ctx.world.props.find((p) => p.active && p.team === 'blue' && p.kind === 'supply_center') ??
        ctx.world.props.find((p) => p.active && p.team === 'blue' && p.kind === 'hq');
      if (!spawnBld) return null;
      this.resources -= TRAIN_COSTS.worker;
      const unit = this.spawnUnit(ctx, 'blue', 'rts_worker', {
        x: spawnBld.position.x + 2.4,
        y: 0,
        z: spawnBld.position.z + 2.4,
      });
      return () => {
        this.resources += TRAIN_COSTS.worker;
        ctx.world.actors = ctx.world.actors.filter((a) => a.id !== unit.id);
      };
    }
    if (kind === 'soldier') {
      if (this.resources < TRAIN_COSTS.soldier) return null;
      const barracks =
        ctx.world.props.find((p) => p.active && p.team === 'blue' && p.kind === 'barracks') ??
        ctx.world.props.find((p) => p.active && p.team === 'blue' && p.kind === 'hq');
      if (!barracks) return null;
      this.resources -= TRAIN_COSTS.soldier;
      const unit = this.spawnUnit(ctx, 'blue', 'rts_soldier', {
        x: barracks.position.x + 2.2,
        y: 0,
        z: barracks.position.z - 2.2,
      });
      return () => {
        this.resources += TRAIN_COSTS.soldier;
        ctx.world.actors = ctx.world.actors.filter((a) => a.id !== unit.id);
      };
    }
    if (this.resources < TRAIN_COSTS.tank) return null;
    const factory = ctx.world.props.find(
      (p) => p.active && p.team === 'blue' && p.kind === 'war_factory',
    );
    if (!factory) return null;
    this.resources -= TRAIN_COSTS.tank;
    const tank = this.spawnTank(
      ctx,
      'blue',
      { x: factory.position.x + 3.2, y: 0, z: factory.position.z - 2.5 },
      Math.PI * 0.75,
    );
    return () => {
      this.resources += TRAIN_COSTS.tank;
      ctx.world.vehicles = ctx.world.vehicles.filter((v) => v.id !== tank.id);
    };
  }

  private stepTurrets(ctx: GameContext, dt: number): void {
    for (const turret of ctx.world.props) {
      if (!turret.active || turret.kind !== 'turret' || !turret.team) continue;
      turret.cooldown = Math.max(0, (turret.cooldown ?? 0) - dt);
      let targetPos: Vec3 | null = null;
      let bestD = 13.5;

      for (const v of ctx.world.vehicles) {
        if (v.health <= 0 || v.team === turret.team) continue;
        const d = distXZ(turret.position, v.position);
        if (d < bestD) {
          bestD = d;
          targetPos = v.position;
        }
      }
      if (!targetPos) {
        for (const a of ctx.world.actors) {
          if (!a.alive || a.team === turret.team) continue;
          const d = distXZ(turret.position, a.position);
          if (d < bestD) {
            bestD = d;
            targetPos = a.position;
          }
        }
      }

      if (targetPos) {
        const dx = targetPos.x - turret.position.x;
        const dz = targetPos.z - turret.position.z;
        turret.yaw = Math.atan2(dx, dz);
        if ((turret.cooldown ?? 0) <= 0) {
          turret.cooldown = turret.team === 'blue' ? 1.05 : 1.45;
          const len = Math.max(0.1, Math.hypot(dx, dz));
          ctx.world.projectiles.push({
            id: ctx.world.genId('tshot'),
            ownerId: turret.id,
            team: turret.team,
            position: {
              x: turret.position.x + (dx / len) * 1.1,
              y: turret.position.y + 1.05,
              z: turret.position.z + (dz / len) * 1.1,
            },
            velocity: { x: (dx / len) * 24, y: 0, z: (dz / len) * 24 },
            damage: turret.team === 'blue' ? 28 : 18,
            ttl: 1.5,
            bouncesLeft: 0,
            splashRadius: 0,
          });
        }
      }
    }
  }

  private syncHud(ctx: GameContext): void {
    const hasBarracks = ctx.world.props.some(
      (p) => p.active && p.team === 'blue' && p.kind === 'barracks',
    );
    const hasWarFactory = ctx.world.props.some(
      (p) => p.active && p.team === 'blue' && p.kind === 'war_factory',
    );
    const hasSupplyCenter = ctx.world.props.some(
      (p) => p.active && p.team === 'blue' && p.kind === 'supply_center',
    );
    const blueHq = ctx.world.props.find((p) => p.active && p.team === 'blue' && p.kind === 'hq');
    const redHq = ctx.world.props.find((p) => p.active && p.team === 'red' && p.kind === 'hq');

    // Only the player's own units are counted; an inspected enemy is not part
    // of the squad.
    const selCount =
      ctx.world.actors.filter((a) => a.selected && a.alive && !a.isPlayer && a.team === 'blue')
        .length + ctx.world.vehicles.filter((v) => v.selected && v.health > 0 && v.team === 'blue')
        .length;

    ctx.world.hud.resources = this.resources;
    ctx.world.hud.selectedCount = selCount;
    ctx.world.hud.rtsBuildKind = this.buildKind;
    ctx.world.hud.hasBarracks = hasBarracks;
    ctx.world.hud.hasWarFactory = hasWarFactory;
    ctx.world.hud.hasSupplyCenter = hasSupplyCenter;
    ctx.world.hud.blueHqHp = blueHq?.value ?? 0;
    ctx.world.hud.blueHqMaxHp = blueHq?.maxHealth ?? 1200;
    ctx.world.hud.enemyHqHp = redHq?.value ?? 0;
    ctx.world.hud.enemyHqMaxHp = redHq?.maxHealth ?? 1200;
    ctx.world.hud.subStatus = this.hintLine();
  }

  private hintLine(): string {
    if (this.buildKind) {
      const label = this.buildKind.replace('_', ' ').toUpperCase();
      return `PLACE ${label} (${
        BUILDING_COSTS[this.buildKind]
      }) · left-click to place · right-click cancels`;
    }
    if (this.commander.attackMoveArmed) {
      return 'ATTACK-MOVE ARMED · left-click a target · right-click cancels';
    }
    return (
      'LMB select / drag box · RMB move·attack·repair · A attack-move · S stop · H hold · G guard · ' +
      'F centre · Ctrl+A all · 1-9 control groups (Ctrl assigns, double tap cycles) · ' +
      'Shift+1-5 build · Shift+6-8 train · WASD/Arrows pan · Q/E rotate'
    );
  }

  onEvent(event: EngineEvent, ctx: GameContext): void {
    if (event.type === 'rts:set_build') {
      const kind = event.payload?.kind as RtsBuildingKind | null;
      this.buildKind = this.buildKind === kind ? null : kind;
      this.syncHud(ctx);
      return;
    }

    if (event.type === 'rts:train_worker') {
      this.dispatchTrain('worker', ctx);
    } else if (event.type === 'rts:train_soldier') {
      this.dispatchTrain('soldier', ctx);
    } else if (event.type === 'rts:train_tank') {
      this.dispatchTrain('tank', ctx);
    } else if (event.type === 'rts:select_all') {
      this.pendingAction = 'selectAll';
    } else if (event.type === 'rts:attack_move') {
      const redTarget =
        ctx.world.props.find((p) => p.active && p.team === 'red' && p.kind === 'hq')?.position ??
        this.redBase;
      const ids = new Set<string>();
      for (const a of ctx.world.actors) {
        if (a.team === 'blue' && a.alive && !a.isPlayer && a.aiRole === 'rts_soldier') {
          ids.add(a.id);
        }
      }
      for (const v of ctx.world.vehicles) {
        if (v.team === 'blue' && v.health > 0) ids.add(v.id);
      }
      for (const id of ids) {
        this.commander.setOrder(id, makeOrder('attackMove', { target: { ...redTarget } }));
      }
    } else if (event.type === 'actor:killed') {
      const targetId = event.payload?.targetId as string | undefined;
      if (targetId) this.commander.orders.delete(targetId);
    }
    this.syncHud(ctx);
  }

  /**
   * Trains straight away, because the build panel expects the unit to exist
   * by the time the click handler returns. The rollback stays available in
   * case the same frame turns out to carry a control-group digit press.
   */
  private dispatchTrain(kind: 'worker' | 'soldier' | 'tank', ctx: GameContext): void {
    this.trainUndo = this.train(kind, ctx);
    this.trainDispatched = true;
  }

  dispose(): void {}
}

/** Copies an order so each unit gets its own queue. */
function cloneOrder(order: RtsOrder): RtsOrder {
  return {
    kind: order.kind,
    target: order.target ? { ...order.target } : undefined,
    targetId: order.targetId,
    post: order.post ? { ...order.post } : undefined,
    queue: order.queue.map(cloneOrder),
  };
}
