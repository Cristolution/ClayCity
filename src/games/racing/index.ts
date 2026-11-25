import { defaultRegistry } from '../../core/data_registry.ts';
import type { GameContext, GameMode } from '../../core/game_mode.ts';
import { clamp } from '../../core/math.ts';
import type { EngineEvent, GameModeManifest, Vec3 } from '../../core/types.ts';
import { toTrackDefinition } from '../../gen/path_draw.ts';
import { getSupportYAt } from '../../sim/physics.ts';
import {
  buildTrackSpline,
  createKartAiState,
  createKartState,
  fallbackTrackDefinition,
  findTrackDefinition,
  measureRoadWidths,
  nearestTrackSample,
  stepKart,
  stepKartAi,
  updateKartProgress,
  type KartAiState,
  type KartInput,
  type KartState,
  type TrackDefinition,
  type TrackSpline,
} from '../../sim/kart.ts';

const TOTAL_LAPS = 3;
/** How long the race keeps running after the first finisher crosses the line. */
const GRACE_SECONDS = 45;
/** Distance between the visible gate props along the spline. */
const GATE_SPACING = 22;
/** AI difficulty, one entry per opponent. */
const AI_LEVELS = [0, 1, 2];
const AI_VEHICLES = ['car', 'car', 'motorcycle'];

interface Racer {
  vehicleId: string;
  state: KartState;
  ai: KartAiState | null;
  isPlayer: boolean;
  /** Race time the current lap started at. */
  lapStart: number;
}

export class RacingGameMode implements GameMode {
  readonly manifest: GameModeManifest = defaultRegistry.getGame('racing')!;

  private track!: TrackSpline;

  /** The circuit being raced, so a caller can check which line was chosen. */
  get circuit(): TrackSpline {
    return this.track;
  }
  private trackDef!: TrackDefinition;
  private racers: Racer[] = [];
  private totalLaps = TOTAL_LAPS;
  private elapsed = 0;
  private raceOver = false;
  private graceLeft = GRACE_SECONDS;
  private firstFinisherAt: number | null = null;
  private raceKey = 'racing_harbour_loop';
  private trackKey = 'racing_harbour_loop';
  private lapKey = 'racing_harbour_loop_lap';
  private trackLapKey = 'racing_harbour_loop_lap';
  private startPositions: Vec3[] = [];

  init(ctx: GameContext): void {
    this.elapsed = 0;
    this.raceOver = false;
    this.firstFinisherAt = null;
    this.graceLeft = GRACE_SECONDS;
    this.racers = [];
    this.startPositions = [];

    // A circuit the player drew wins over the authored one: the drawn line
    // is the track they meant to drive.
    const drawn = ctx.world.customPath;
    // The place's own street network, when it closes back on itself, is the
    // best circuit the town has: the road tiles are already laid along it.
    // The authored track files were drawn against a much larger map than the
    // generator produces, so they ran across open ground beside the city.
    const placePath = ctx.world.paths[0] ?? [];
    const first = placePath[0];
    const last = placePath[placePath.length - 1];
    const placeIsLoop =
      placePath.length >= 4 && !!first && !!last && Math.hypot(first.x - last.x, first.y - last.y) < 2;

    this.trackDef = drawn && drawn.length >= 3
      ? toTrackDefinition(drawn, {
          id: `${ctx.world.placeId}_drawn`,
          name: `${ctx.world.placeName} Circuit`,
          blurb: 'A circuit drawn by hand.',
          width: 10,
          groundY: (x, z) => getSupportYAt(ctx.world, x, z, 6),
        })
      : placeIsLoop
        ? fallbackTrackDefinition(ctx.world, ctx.world.placeId, placePath)
        : findTrackDefinition(ctx.world.placeId) ??
          fallbackTrackDefinition(ctx.world, ctx.world.placeId, placePath);
    this.track = buildTrackSpline(this.trackDef, (x, z) =>
      getSupportYAt(ctx.world, x, z, 6),
    );
    measureRoadWidths(ctx.world, this.track);

    // The circuit is drawn as a ribbon mesh rather than stamped into the
    // tile grid: it is a smooth spline that runs well outside the town's
    // footprint, which the tile grid cannot represent.
    ctx.world.setRoadRibbons([{ points: this.track.points, width: this.track.width }]);

    this.raceKey = `racing_${ctx.world.placeId}`;
    this.trackKey = `racing_${ctx.world.placeId}_${this.track.id}`;
    this.lapKey = `${this.raceKey}_lap`;
    this.trackLapKey = `${this.trackKey}_lap`;

    // --- Starting grid ------------------------------------------------------
    // The grid sits just behind the start line so every racer has to cross it
    // before a lap can be scored.
    const grid: { back: number; side: number }[] = [
      { back: 1.6, side: 0 },
      { back: 5.0, side: 2.3 },
      { back: 8.4, side: -2.3 },
      { back: 11.8, side: 2.3 },
    ];
    for (let i = 0; i < grid.length; i++) {
      const slot = grid[i];
      const frame = this.frameAt(this.track.length - slot.back);
      this.startPositions.push({
        x: frame.position.x + frame.right.x * slot.side,
        y: frame.position.y,
        z: frame.position.z + frame.right.z * slot.side,
      });
    }

    const startYaw = Math.atan2(
      this.startPositions[0].x - this.frameAt(this.track.length - 6).position.x,
      this.startPositions[0].z - this.frameAt(this.track.length - 6).position.z,
    );

    // --- Player -------------------------------------------------------------
    const player = ctx.world.spawnActor({
      isPlayer: true,
      characterId: ctx.playerCharacterId,
      team: 'blue',
      aiRole: 'none',
      position: { ...this.startPositions[0] },
      yaw: startYaw,
    });
    const playerCar = ctx.world.spawnVehicle({
      vehicleDefId: 'car',
      position: { ...this.startPositions[0] },
      yaw: startYaw,
      team: 'blue',
    });
    playerCar.driverActorId = player.id;
    player.vehicleId = playerCar.id;
    this.addRacer(playerCar, true);

    // --- Opponents ----------------------------------------------------------
    for (let i = 0; i < AI_LEVELS.length; i++) {
      const slot = this.startPositions[i + 1];
      const aiCar = ctx.world.spawnVehicle({
        vehicleDefId: AI_VEHICLES[i] ?? 'car',
        position: { ...slot },
        yaw: startYaw,
        team: 'red',
        aiRole: 'racer',
      });
      this.addRacer(aiCar, false, AI_LEVELS[i], i * 2.1);
    }

    // --- Visible gates ------------------------------------------------------
    const gateCount = Math.max(4, Math.floor(this.track.length / GATE_SPACING));
    for (let i = 0; i < gateCount; i++) {
      const s = (i * this.track.length) / gateCount;
      const p = this.pointAt(s);
      ctx.world.spawnProp({
        kind: 'checkpoint',
        position: { x: p.x, y: p.y, z: p.z },
        yaw: this.yawAt(s),
      });
    }

    ctx.world.hud = {
      timerSeconds: 0,
      bestTimeSeconds: ctx.getBestTime(this.raceKey),
      lap: 1,
      totalLaps: this.totalLaps,
      positionRank: 1,
      totalRacers: this.racers.length,
      boostPct: 100,
      subStatus: 'W/S Throttle · A/D Steer · Shift Boost · Space Drift',
      statusBanner: null,
      objective: null,
    };
  }

  private addRacer(
    vehicle: { id: string; position: Vec3 },
    isPlayer: boolean,
    level = 0,
    phase = 0,
  ): void {
    const near = nearestTrackSample(this.track, vehicle.position, 0);
    const state = createKartState(near.s, near.index);
    const ai = isPlayer ? null : createKartAiState(level, phase);
    this.racers.push({ vehicleId: vehicle.id, state, ai, isPlayer, lapStart: 0 });
  }

  private pointAt(s: number): Vec3 {
    const f = ((s % this.track.length) + this.track.length) % this.track.length;
    const i = Math.floor(f / this.track.step) % this.track.points.length;
    const j = (i + 1) % this.track.points.length;
    const u = f / this.track.step - Math.floor(f / this.track.step);
    const a = this.track.points[i];
    const b = this.track.points[j];
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
  }

  private frameAt(s: number): { position: Vec3; right: Vec3 } {
    const f = ((s % this.track.length) + this.track.length) % this.track.length;
    const i = Math.floor(f / this.track.step) % this.track.points.length;
    const j = (i + 1) % this.track.points.length;
    const u = f / this.track.step - Math.floor(f / this.track.step);
    const a = this.track.points[i];
    const b = this.track.points[j];
    const ra = this.track.right[i];
    const rb = this.track.right[j];
    return {
      position: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u },
      right: { x: ra.x + (rb.x - ra.x) * u, y: 0, z: ra.z + (rb.z - ra.z) * u },
    };
  }

  private yawAt(s: number): number {
    const f = ((s % this.track.length) + this.track.length) % this.track.length;
    const i = Math.floor(f / this.track.step) % this.track.fwd.length;
    const fwd = this.track.fwd[i];
    return Math.atan2(fwd.x, fwd.z);
  }

  update(dt: number, ctx: GameContext): void {
    const cmd = ctx.getInput();
    const player = ctx.world.getPlayerActor();
    const playerVeh = ctx.world.vehicles.find((v) => v.driverActorId === player?.id);

    const playerInput: KartInput = {
      throttle: clamp(-cmd.moveZ, 0, 1),
      brake: clamp(cmd.moveZ, 0, 1),
      steer: clamp(cmd.moveX, -1, 1),
      boost: cmd.sprintHeld,
      drift: cmd.driftHeld ?? false,
    };

    for (const racer of this.racers) {
      const vehicle = ctx.world.vehicles.find((v) => v.id === racer.vehicleId);
      if (!vehicle || vehicle.health <= 0) continue;

      let input = playerInput;
      if (!racer.isPlayer && racer.ai) {
        input = stepKartAi(ctx.world, vehicle, racer.state, racer.ai, this.track, dt, this.elapsed);
      }

      stepKart(ctx.world, vehicle, racer.state, input, this.track, dt);

      const progress = updateKartProgress(racer.state, this.track, vehicle.position);
      vehicle.lap = racer.state.lapsCompleted + 1;
      vehicle.nextCheckpoint = racer.state.hint;
      if (progress.lapCompleted && !racer.state.finished) {
        this.onLapCompleted(ctx, racer);
      }
      if (!racer.state.finished && racer.state.lapsCompleted >= this.totalLaps) {
        this.onFinish(ctx, racer);
      }
    }

    if (!this.raceOver) {
      this.elapsed += dt;
      if (this.firstFinisherAt !== null) {
        this.graceLeft = GRACE_SECONDS - (this.elapsed - this.firstFinisherAt);
        if (this.graceLeft <= 0) {
          this.raceOver = true;
          ctx.world.hud.statusBanner = 'Race closed';
          ctx.world.hud.subStatus = 'The field is still on track';
        }
      }
    }

    this.updateHud(ctx, playerVeh?.id ?? null);
  }

  private onLapCompleted(ctx: GameContext, racer: Racer): void {
    const lapTime = this.elapsed - racer.lapStart;
    racer.lapStart = this.elapsed;
    racer.state.lapTimes.push(lapTime);
    racer.state.lastLapTime = lapTime;
    const previousBest = racer.state.bestLap;
    if (previousBest === null || lapTime < previousBest) {
      racer.state.bestLap = lapTime;
    }
    if (!racer.isPlayer) return;

    const best = racer.state.bestLap ?? lapTime;
    // The delta compares against the best lap set before this one.
    const delta = previousBest === null ? 0 : lapTime - previousBest;
    racer.state.lastLapDelta = delta;
    ctx.world.hud.statusBanner = `Lap ${racer.state.lapsCompleted + 1} · ${delta >= 0 ? '+' : ''}${delta.toFixed(2)}`;

    const prevLap = ctx.getBestTime(this.lapKey);
    if (prevLap === null || best < prevLap) {
      ctx.saveBestTime(this.lapKey, best);
      ctx.saveBestTime(this.trackLapKey, best);
    }
  }

  private onFinish(ctx: GameContext, racer: Racer): void {
    racer.state.finished = true;
    racer.state.finishTime = this.elapsed;
    if (this.firstFinisherAt === null) this.firstFinisherAt = this.elapsed;

    if (!racer.isPlayer) return;

    this.raceOver = true;
    const prev = ctx.getBestTime(this.raceKey);
    const isBest = prev === null || this.elapsed < prev;
    if (isBest) {
      ctx.saveBestTime(this.raceKey, this.elapsed);
      ctx.saveBestTime(this.trackKey, this.elapsed);
    }
    const best = ctx.getBestTime(this.raceKey);
    ctx.world.hud.statusBanner = `Finish · ${this.elapsed.toFixed(2)}s`;
    ctx.world.hud.subStatus = isBest
      ? `New best race time · Best lap ${(racer.state.bestLap ?? 0).toFixed(2)}s`
      : `Best ${best !== null ? best.toFixed(2) : '—'}s · Best lap ${(racer.state.bestLap ?? 0).toFixed(2)}s`;
  }

  private updateHud(ctx: GameContext, playerVehicleId: string | null): void {
    const hud = ctx.world.hud;
    hud.timerSeconds = this.elapsed;
    hud.bestTimeSeconds = ctx.getBestTime(this.raceKey);
    hud.totalLaps = this.totalLaps;
    hud.totalRacers = this.racers.length;

    const playerRacer = this.racers.find((r) => r.isPlayer);
    if (playerRacer) {
      hud.lap = Math.min(this.totalLaps, playerRacer.state.lapsCompleted + 1);
      hud.boostPct = Math.round(
        ctx.world.vehicles.find((v) => v.id === playerRacer.vehicleId)?.boostFuel ?? 0,
      );
    }

    const order = this.standings();
    const rank = order.findIndex((r) => r.vehicleId === playerVehicleId);
    hud.positionRank = rank >= 0 ? rank + 1 : 1;

    if (playerRacer) {
      const gate = this.pointAt(playerRacer.state.s + 26);
      hud.objective = {
        label: 'Gate',
        position: { x: gate.x, y: gate.y + 1.5, z: gate.z },
        active: !playerRacer.state.finished,
      };
    }
  }

  /** Finishers first by finish time, everybody else by distance travelled. */
  private standings(): Racer[] {
    return [...this.racers].sort((a, b) => {
      if (a.state.finished && b.state.finished) {
        return (a.state.finishTime ?? 0) - (b.state.finishTime ?? 0);
      }
      if (a.state.finished) return -1;
      if (b.state.finished) return 1;
      return b.state.travel - a.state.travel;
    });
  }

  onEvent(_event: EngineEvent): void {}

  dispose(): void {
    this.racers = [];
  }
}
