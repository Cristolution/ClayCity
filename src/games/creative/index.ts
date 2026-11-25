import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { distXZ } from '../../core/math.ts';
import { tileKey } from '../../core/serialization.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import type { PropInstance } from '../../render/prop_mesh.ts';
import { stepActorCombat } from '../../sim/combat.ts';
import { stepCharacterController } from '../../sim/controller.ts';
import { stepVehicle } from '../../sim/vehicle.ts';
import {
  buildPlacementCatalogue,
  markerIdFor,
  placementIdFromMarker,
  type PlacementEntry,
} from './catalog.ts';
import { cellKey, raycastPlacement } from './placement.ts';

const CATALOGUE = buildPlacementCatalogue(defaultRegistry);

/** How far the player can reach a parked vehicle or a gun display. */
const REACH = 3.2;

interface PlacedPiece {
  entry: PlacementEntry;
  /** The grid key of the marker tile that stands for the piece. */
  markerKey: string;
  vehicleId?: string;
  propId?: string;
}

/**
 * Creative mode: a clay plain you can build on.
 *
 * The catalogue covers everything the engine owns - every block, every
 * vehicle, every weapon, the strategy buildings, the defence towers and the
 * everyday props - and the pieces you place are real:
 *
 *  - a **vehicle** is a drivable machine. Walk up, press F, and you are in
 *    it: the same controller the racing and escape modes use. Press F again
 *    and you step out beside it.
 *  - a **gun** is a display on a plinth. Press F to take it and it is in your
 *    hands, firing for real; press F away from a display to put it away.
 *
 * A placed piece is written into the tile grid as a marker, so it is saved
 * with the place file and comes back when the world reloads. The marker is
 * not a block: it has no collision, it is invisible and it does not stop a
 * shot.
 */
export class CreativeGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('creative')!;

  selectedTileId = 'stairs';
  rotY = 0;
  ghostPos: Vec3 | null = null;

  private placement: PlacementEntry;
  private pieces = new Map<string, PlacedPiece>();
  private heldGearId: string | null = null;
  private cooldown = 0;

  constructor() {
    this.placement =
      CATALOGUE.find((e) => e.id === 'stairs') ??
      CATALOGUE.find((e) => e.kind === 'tile')!;
    this.selectedTileId = this.placement.tileId ?? 'stairs';
  }

  init(ctx: GameContext): void {
    this.pieces.clear();
    this.heldGearId = null;

    // The player can pick up a weapon here, so the mode shows the same ammo
    // readout and crosshair the shooting modes show.
    const widgets = this.manifest.hudWidgets;
    if (!widgets.includes('ammo')) widgets.push('ammo');
    if (!widgets.includes('crosshair')) widgets.push('crosshair');

    const spawn = ctx.world.zones.find((z) => z.kind === 'spawn_a') ?? {
      x: ctx.world.grid.width * 0.5,
      y: 0,
      z: ctx.world.grid.depth * 0.5 + 1.5,
    };
    const sy = ctx.findSafeGroundY(spawn.x, spawn.z);
    ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { x: spawn.x, y: sy, z: spawn.z },
      yaw: 2.38,
    });

    this.restorePieces(ctx);

    ctx.world.hud = {
      statusBanner: null,
      subStatus: this.statusText(),
    };
  }

  /** Rebuilds the placed pieces a saved world carries. */
  private restorePieces(ctx: GameContext): void {
    for (const marker of [...ctx.world.grid.tiles.values()]) {
      const placementId = placementIdFromMarker(marker.tileId);
      if (!placementId) continue;
      const entry = CATALOGUE.find((e) => e.id === placementId);
      if (!entry) continue;
      const piece = this.spawnPiece(ctx, entry, marker.x, marker.y, marker.z, marker.rotY);
      if (piece) this.pieces.set(cellKey(marker.x, marker.z), piece);
    }
  }

  /** Creates the runtime object a placement stands for. */
  private spawnPiece(
    ctx: GameContext,
    entry: PlacementEntry,
    x: number,
    y: number,
    z: number,
    rotY: number,
  ): PlacedPiece | null {
    const cx = x + 0.5;
    const cz = z + 0.5;
    const groundY = ctx.findSafeGroundY(cx, cz);
    const piece: PlacedPiece = {
      entry,
      markerKey: tileKey(x, y, z),
    };

    if (entry.kind === 'vehicle' && entry.vehicleId) {
      const vehicle = ctx.world.spawnVehicle({
        vehicleDefId: entry.vehicleId,
        position: { x: cx, y: groundY, z: cz },
        yaw: rotY * (Math.PI / 2),
        team: 'blue',
      });
      piece.vehicleId = vehicle.id;
      return piece;
    }

    const kind = entry.propKind ?? 'crate';
    const prop = ctx.world.spawnProp({
      kind,
      position: { x: cx, y: groundY, z: cz },
      team: 'blue',
    });
    if (entry.kind === 'gear' && entry.gearId) {
      (prop as PropInstance).propId = `gear:${entry.gearId}`;
    } else if (entry.propId) {
      (prop as PropInstance).propId = entry.propId;
    }
    prop.yaw = rotY * (Math.PI / 2);
    piece.propId = prop.id;
    return piece;
  }

  /** Takes a placed piece off the board. */
  private clearPiece(ctx: GameContext, key: string): void {
    const piece = this.pieces.get(key);
    if (!piece) return;
    if (piece.vehicleId) {
      const idx = ctx.world.vehicles.findIndex((v) => v.id === piece.vehicleId);
      if (idx >= 0) ctx.world.vehicles.splice(idx, 1);
    }
    if (piece.propId) {
      const idx = ctx.world.props.findIndex((p) => p.id === piece.propId);
      if (idx >= 0) ctx.world.props.splice(idx, 1);
    }
    const [mx, my, mz] = piece.markerKey.split(',').map(Number);
    ctx.world.removeTile(mx, my, mz);
    this.pieces.delete(key);
  }

  private place(ctx: GameContext, target: Vec3): void {
    const entry = this.placement;
    const x = Math.floor(target.x);
    const y = Math.max(0, Math.floor(target.y));
    const z = Math.floor(target.z);

    if (entry.kind === 'tile') {
      ctx.world.setTile(x, y, z, entry.tileId ?? 'block', this.rotY);
      return;
    }

    const key = cellKey(x, z);
    // One piece per cell: whatever stood there goes first.
    this.clearPiece(ctx, key);

    const occupied = ctx.world.grid.tiles.get(tileKey(x, y, z));
    if (occupied && !placementIdFromMarker(occupied.tileId)) return;

    ctx.world.setTile(x, y, z, markerIdFor(entry), this.rotY);
    const piece = this.spawnPiece(ctx, entry, x, y, z, this.rotY);
    if (piece) this.pieces.set(key, piece);
  }

  private handleInteract(ctx: GameContext, player: NonNullable<ReturnType<typeof ctx.world.getPlayerActor>>): void {
    const cmd = ctx.getInput();
    if (!cmd.interactPressed || !player.alive) return;

    if (player.vehicleId) {
      const vehicle = ctx.world.vehicles.find((v) => v.id === player.vehicleId);
      if (vehicle) {
        vehicle.driverActorId = null;
        const side = {
          x: vehicle.position.x + Math.cos(vehicle.yaw) * 1.7,
          z: vehicle.position.z - Math.sin(vehicle.yaw) * 1.7,
        };
        player.position.x = side.x;
        player.position.z = side.z;
        player.position.y = ctx.findSafeGroundY(side.x, side.z);
      }
      player.vehicleId = null;
      return;
    }

    // The nearest thing the player can reach: a parked machine or a display.
    let bestVehicle: (typeof ctx.world.vehicles)[number] | undefined;
    let bestVehicleDist = REACH;
    for (const vehicle of ctx.world.vehicles) {
      const d = distXZ(vehicle.position, player.position);
      if (d < bestVehicleDist) {
        bestVehicle = vehicle;
        bestVehicleDist = d;
      }
    }

    let bestDisplay: { propId: string; gearId: string; dist: number } | undefined;
    for (const prop of ctx.world.props) {
      const id = (prop as PropInstance).propId;
      if (!id || !id.startsWith('gear:')) continue;
      const d = distXZ(prop.position, player.position);
      if (d < REACH && (!bestDisplay || d < bestDisplay.dist)) {
        bestDisplay = { propId: prop.id, gearId: id.slice(5), dist: d };
      }
    }

    if (bestVehicle && (!bestDisplay || bestVehicleDist <= bestDisplay.dist)) {
      bestVehicle.driverActorId = player.id;
      player.vehicleId = bestVehicle.id;
      return;
    }

    if (bestDisplay) {
      const gear = defaultRegistry.getGear(bestDisplay.gearId);
      if (!gear) return;
      const index = player.gearIds.indexOf(gear.id);
      if (index < 0) player.gearIds.push(gear.id);
      player.activeGearIndex = index < 0 ? player.gearIds.length - 1 : index;
      player.ammoInMag = gear.magSize;
      player.reloadingTimer = 0;
      this.heldGearId = gear.id;
      return;
    }

    // Nothing in reach: put the weapon away.
    if (this.heldGearId) {
      const index = player.gearIds.indexOf(this.heldGearId);
      if (index >= 0) player.gearIds.splice(index, 1);
      player.activeGearIndex = Math.min(
        Math.max(0, player.activeGearIndex),
        Math.max(0, player.gearIds.length - 1),
      );
      player.ammoInMag = 0;
      this.heldGearId = null;
    }
  }

  private statusText(): string {
    const entry = this.placement;
    const base = `${entry.name} · LMB Place · RMB Remove · R Rotate`;
    if (entry.kind === 'vehicle') return `${base} · F Drive`;
    if (entry.kind === 'gear') return `${base} · F Take`;
    return base;
  }

  update(dt: number, ctx: GameContext): void {
    const player = ctx.world.getPlayerActor();
    if (!player) return;

    const cmd = ctx.getInput();
    this.handleInteract(ctx, player);

    if (player.vehicleId) {
      const vehicle = ctx.world.vehicles.find((v) => v.id === player.vehicleId);
      if (vehicle) stepVehicle(ctx.world, vehicle, cmd, dt);
    } else {
      stepCharacterController(ctx.world, player, cmd, dt, true);
      if (this.heldGearId) stepActorCombat(ctx.world, player, cmd, dt);
    }

    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);

    let target: Vec3 | null = null;
    let removeCell: { x: number; z: number } | null = null;

    if (cmd.worldRayOrigin && cmd.worldRayDir) {
      const hit = raycastPlacement(ctx.world, cmd.worldRayOrigin, cmd.worldRayDir, 120);
      if (hit.hit && hit.placePos) {
        target = hit.placePos;
        if (hit.point) {
          removeCell = { x: Math.floor(hit.point.x), z: Math.floor(hit.point.z) };
        }
        if (hit.marker) {
          removeCell = { x: hit.marker.x, z: hit.marker.z };
        }
      }
    }

    if (!target) {
      const px = Math.floor(player.position.x + Math.sin(player.yaw) * 1.6);
      const pz = Math.floor(player.position.z + Math.cos(player.yaw) * 1.6);
      const py = Math.floor(player.position.y);
      target = { x: px, y: py, z: pz };
    }

    // The ghost only shows for the blocks: a vehicle or a gun has no block
    // preview to stand in for.
    this.ghostPos = this.placement.kind === 'tile' ? target : null;

    const building = !player.vehicleId && !this.heldGearId;
    if (cmd.selectClick && this.cooldown <= 0 && target && building) {
      this.place(ctx, target);
      this.cooldown = 0.12;
    } else if (cmd.commandClick && this.cooldown <= 0 && removeCell) {
      this.clearPiece(ctx, cellKey(removeCell.x, removeCell.z));
      this.cooldown = 0.12;
    }

    this.faceTowers(ctx, player);
    ctx.world.hud.subStatus = this.statusText();
  }

  /** The defence towers track the player with their heads. */
  private faceTowers(ctx: GameContext, player: { position: Vec3 }): void {
    for (const piece of this.pieces.values()) {
      if (piece.entry.kind !== 'prop' || !piece.propId) continue;
      if (!piece.entry.propId?.startsWith('tower_')) continue;
      const prop = ctx.world.props.find((p) => p.id === piece.propId);
      if (!prop) continue;
      const dx = player.position.x - prop.position.x;
      const dz = player.position.z - prop.position.z;
      if (dx * dx + dz * dz > 400) continue;
      prop.yaw = Math.atan2(dx, dz);
    }
  }

  onEvent(event: EngineEvent, _ctx: GameContext): void {
    if (event.type === 'creative:select_tile' && typeof event.payload?.tileId === 'string') {
      const id = event.payload.tileId;
      const entry = CATALOGUE.find((e) => e.id === id);
      if (entry) {
        this.placement = entry;
        if (entry.tileId) this.selectedTileId = entry.tileId;
        return;
      }
      // A tile the player made in the editor is not in the catalogue.
      const tile = defaultRegistry.getTile(id);
      if (tile) {
        this.placement = {
          id: tile.id,
          kind: 'tile',
          section: 'Blocks',
          name: tile.name,
          blurb: tile.description,
          tileId: tile.id,
        };
        this.selectedTileId = tile.id;
      }
    } else if (event.type === 'creative:rotate') {
      this.rotY = (this.rotY + 1) % 4;
    }
  }

  dispose(): void {
    this.ghostPos = null;
    this.pieces.clear();
    this.heldGearId = null;
  }
}
