import * as THREE from 'three';
import { clamp, damp, dampAngle, lerp, wrapAngle } from '../core/math.ts';
import type { ActorState, CameraMode, Vec3, VehicleState } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { raycastTiles } from '../sim/physics.ts';

const _desiredCamPos = new THREE.Vector3();
const _lookAtPos = new THREE.Vector3();
const _projVec = new THREE.Vector3();

/** Follow spring smooth times in seconds: the camera trails the subject. */
const FOLLOW_XZ: Record<CameraMode, number> = {
  overview: 0.38,
  isometric: 0.28,
  third_person: 0.1,
  first_person: 0.08,
};

/** The vertical follow is slower than the horizontal one so hops stay calm. */
const FOLLOW_Y: Record<CameraMode, number> = {
  overview: 0.7,
  isometric: 0.5,
  third_person: 0.22,
  first_person: 0.15,
};

/** How much of the subject's horizontal velocity the camera leads by. */
const AHEAD_FACTOR: Record<CameraMode, number> = {
  overview: 0.35,
  isometric: 0.3,
  third_person: 0.12,
  first_person: 0,
};

const AHEAD_LAMBDA = 2.2;
const ARM_PADDING = 0.3;
const ARM_MIN = 0.6;
const ARM_COLLIDE_DIST = 14;
const ARM_RETRACT_LAMBDA = 3;
const FOV_LAMBDA = 10;
const SPEED_FOV_LAMBDA = 4;
const VEHICLE_TOP_SPEED = 21;
const YAW_AIM_LAMBDA = 28;
const YAW_LAMBDA = 7;
const YAW_SNAP_RADIANS = (25 * Math.PI) / 180;
const PITCH_LAMBDA = 6;
const ZOOM_LAMBDA = 8;
const ZOOM_MIN = 0.35;
const ZOOM_MAX = 2.5;
const RECOIL_LAMBDA = 14;
const SHAKE_LAMBDA = 18;
const AUTO_ALIGN_LAMBDA = 1.2;
const TRANSITION_SECONDS = 0.4;

interface SpringState {
  v: number;
}

const _springX: SpringState = { v: 0 };
const _springY: SpringState = { v: 0 };
const _springZ: SpringState = { v: 0 };

/**
 * Unity-style critically damped spring (SmoothDamp). `smoothTime` is the
 * time the spring needs to close most of the gap; the velocity is kept in
 * `s.v` so the motion stays continuous across frames.
 */
function smoothDamp(
  current: number,
  target: number,
  smoothTime: number,
  dt: number,
  s: SpringState,
): number {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (s.v + change * omega) * dt;
  s.v = (s.v - temp * omega) * e;
  return target + (change + temp) * e;
}

/**
 * Single unified CameraRig supporting all 4 required modes:
 * 1. overview (high strategic top-down, yaw-aligned with WASD)
 * 2. isometric (elevated 45° architectural view, orbitable via RMB/MMB/drag/[ ], yaw-aligned with WASD)
 * 3. third_person (over-the-shoulder collision-aware spring arm with ADS zoom & recoil kick)
 * 4. first_person (eye-level 1.58m view with ADS zoom & recoil kick)
 *
 * The rig follows the subject with critically damped springs, leads the
 * subject slightly in the direction of travel, keeps a bounded vertical lag
 * and pulls its collision arm in instantly but lets it back out slowly.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'isometric';
  zoomScale = 1.0;

  private zoomTarget = 1.0;
  /** The damped follow point the camera is built around. */
  private focusX = 16;
  private focusY = 0;
  private focusZ = 16;
  private aheadX = 0;
  private aheadZ = 0;
  private armLimit = 1000;
  private camYaw = 2.38;
  private camPitch = 0.22;
  private fovBase = 46;
  private fovKick = 0;
  private lastLandImpact = 0;
  private transition = 0;
  private currentPos = new THREE.Vector3(16, 20, 32);
  private currentLook = new THREE.Vector3(16, 0, 16);
  private panOffset = new THREE.Vector3(0, 0, 0);
  private snapNext = true;

  private adsBlend = 0;
  private sniperScope = false;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private shakeAmp = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(46, aspect, 0.15, 340);
  }

  setMode(mode: CameraMode): void {
    const changed = mode !== this.mode;
    this.mode = mode;
    this.panOffset.set(0, 0, 0);
    if (!changed) return;
    this.armLimit = 1000;
    this.transition = TRANSITION_SECONDS;
  }

  snapToTarget(): void {
    this.snapNext = true;
    this.transition = 0;
  }

  setAimState(adsBlend: number, isSniper = false): void {
    this.adsBlend = clamp(adsBlend, 0, 1);
    this.sniperScope = isSniper;
  }

  addRecoilKick(pitchKick: number, yawKick: number): void {
    this.recoilPitch = clamp(this.recoilPitch + pitchKick, 0, 0.14);
    this.recoilYaw = clamp(this.recoilYaw + yawKick, -0.06, 0.06);
    this.shakeAmp = Math.min(0.08, this.shakeAmp + pitchKick * 0.4);
  }

  addShake(amount: number): void {
    this.shakeAmp = Math.min(0.18, this.shakeAmp + amount);
  }

  cycleMode(allowed: CameraMode[]): CameraMode {
    const idx = allowed.indexOf(this.mode);
    const next = allowed[(idx + 1) % allowed.length] ?? 'isometric';
    this.setMode(next);
    return next;
  }

  adjustZoom(wheelDelta: number): void {
    this.zoomTarget = clamp(this.zoomTarget + wheelDelta * 0.001, ZOOM_MIN, ZOOM_MAX);
  }

  resetPan(): void {
    this.panOffset.set(0, 0, 0);
  }

  update(
    world: WorldState,
    target: Vec3,
    yaw: number,
    pitch: number,
    inVehicle: boolean,
    dt: number,
    subject?: ActorState,
  ): void {
    const step = dt > 0 ? dt : 0;
    const subj = subject ?? world.getPlayerActor();
    const vehicle = inVehicle ? this.findVehicle(world, subj) : undefined;

    this.recoilPitch *= Math.exp(-RECOIL_LAMBDA * step);
    this.recoilYaw *= Math.exp(-RECOIL_LAMBDA * step);
    this.shakeAmp *= Math.exp(-SHAKE_LAMBDA * step);
    this.zoomScale = clamp(damp(this.zoomScale, this.zoomTarget, ZOOM_LAMBDA, step), ZOOM_MIN, ZOOM_MAX);

    const aiming =
      this.mode === 'first_person' || (this.mode === 'third_person' && this.adsBlend > 0.2);

    if (this.snapNext) {
      this.camYaw = wrapAngle(yaw);
      this.camPitch = pitch;
    } else {
      const yawGap = Math.abs(wrapAngle(yaw - this.camYaw));
      if (aiming && yawGap < YAW_SNAP_RADIANS) {
        this.camYaw = wrapAngle(yaw);
      } else {
        this.camYaw = dampAngle(this.camYaw, yaw, aiming ? YAW_AIM_LAMBDA : YAW_LAMBDA, step);
      }
      this.camPitch = damp(this.camPitch, pitch, PITCH_LAMBDA, step);
      this.autoAlign(subj, step, aiming);
    }

    const aheadFactor = AHEAD_FACTOR[this.mode];
    const hvX = vehicle ? vehicle.velocity.x : subj ? subj.velocity.x : 0;
    const hvZ = vehicle ? vehicle.velocity.z : subj ? subj.velocity.z : 0;

    if (this.snapNext) {
      this.aheadX = 0;
      this.aheadZ = 0;
    } else {
      const tAhead = 1 - Math.exp(-AHEAD_LAMBDA * step);
      this.aheadX = lerp(this.aheadX, hvX * aheadFactor, tAhead);
      this.aheadZ = lerp(this.aheadZ, hvZ * aheadFactor, tAhead);
    }

    const goalX = target.x + this.panOffset.x + this.aheadX;
    const goalY = target.y;
    const goalZ = target.z + this.panOffset.z + this.aheadZ;

    // A hard landing pushes the camera down; the spring brings it back.
    if (subj) {
      const impact = subj.landImpact;
      if (impact > this.lastLandImpact) {
        _springY.v -= Math.min(impact * 4.0, 4.0);
      }
      this.lastLandImpact = impact;
    }

    const boomDist = this.boomDistance(inVehicle);

    if (this.snapNext) {
      this.focusX = goalX;
      this.focusY = goalY;
      this.focusZ = goalZ;
      _springX.v = 0;
      _springY.v = 0;
      _springZ.v = 0;
      this.armLimit = 1000;
    } else {
      const stXZ = FOLLOW_XZ[this.mode];
      this.focusX = smoothDamp(this.focusX, goalX, stXZ, step, _springX);
      this.focusZ = smoothDamp(this.focusZ, goalZ, stXZ, step, _springZ);
      this.focusY = smoothDamp(this.focusY, goalY, FOLLOW_Y[this.mode], step, _springY);

      // The spring keeps small hops calm, but a long fall must never leave the frame.
      const maxLag = Math.max(boomDist * 0.1, 0.8);
      if (Math.abs(this.focusY - goalY) > maxLag) {
        this.focusY = goalY + Math.sign(this.focusY - goalY) * maxLag;
        _springY.v = 0;
      }
    }

    const effYaw = this.camYaw + this.recoilYaw;
    const effPitch = clamp(this.camPitch - this.recoilPitch, -0.58, 1.15);
    const fwdX = Math.sin(effYaw);
    const fwdZ = Math.cos(effYaw);
    const rightX = -Math.cos(effYaw);
    const rightZ = Math.sin(effYaw);

    let targetFov = 46;
    if (this.mode === 'overview') {
      targetFov = 40;
      _desiredCamPos.set(
        this.focusX - fwdX * boomDist * 0.34,
        this.focusY + boomDist,
        this.focusZ - fwdZ * boomDist * 0.34,
      );
      _lookAtPos.set(this.focusX, this.focusY, this.focusZ);
    } else if (this.mode === 'isometric') {
      targetFov = 38;
      _desiredCamPos.set(
        this.focusX - fwdX * boomDist,
        this.focusY + boomDist * 0.88,
        this.focusZ - fwdZ * boomDist,
      );
      _lookAtPos.set(this.focusX, this.focusY + 0.85, this.focusZ);
    } else if (this.mode === 'third_person') {
      const adsFov = this.sniperScope ? 28 : 37;
      targetFov = inVehicle ? 58 : lerp(53, adsFov, this.adsBlend);
      const shoulderOffset = inVehicle ? 0 : lerp(0.5, 0.62, this.adsBlend);
      const clampedPitch = clamp(effPitch, -0.48, 0.95);
      const cosP = Math.cos(clampedPitch);
      const sinP = Math.sin(clampedPitch);

      const pivot: Vec3 = {
        x: this.focusX + rightX * shoulderOffset,
        y: this.focusY + 1.48,
        z: this.focusZ + rightZ * shoulderOffset,
      };
      const backDir: Vec3 = { x: -fwdX * cosP, y: sinP, z: -fwdZ * cosP };

      let limit = 1000;
      if (boomDist < ARM_COLLIDE_DIST) {
        const hit = raycastTiles(world, pivot, backDir, boomDist);
        if (hit.hit) limit = Math.max(ARM_MIN, hit.dist - ARM_PADDING);
      }
      if (this.snapNext) {
        this.armLimit = limit;
      } else {
        this.armLimit =
          limit < this.armLimit
            ? limit
            : lerp(this.armLimit, limit, 1 - Math.exp(-ARM_RETRACT_LAMBDA * step));
      }
      const arm = Math.min(boomDist, this.armLimit);

      _desiredCamPos.set(
        pivot.x + backDir.x * arm,
        Math.max(0.45, pivot.y + backDir.y * arm),
        pivot.z + backDir.z * arm,
      );
      _lookAtPos.set(
        pivot.x + fwdX * 14 * cosP,
        pivot.y - sinP * 14,
        pivot.z + fwdZ * 14 * cosP,
      );
    } else {
      // first_person: the eye sits on the subject, so aiming carries no lag.
      const adsFov = this.sniperScope ? 26 : 50;
      targetFov = inVehicle ? 72 : lerp(76, adsFov, this.adsBlend);
      const eyeY = target.y + (inVehicle ? 1.42 : 1.58);
      const cosP = Math.cos(effPitch);
      const sinP = Math.sin(effPitch);
      _desiredCamPos.set(target.x + fwdX * 0.14, eyeY, target.z + fwdZ * 0.14);
      _lookAtPos.set(
        target.x + fwdX * 14 * cosP,
        eyeY - sinP * 14,
        target.z + fwdZ * 14 * cosP,
      );
    }

    let speedFov = 0;
    if (vehicle) {
      const speed01 = clamp(vehicle.speed / VEHICLE_TOP_SPEED, 0, 1);
      speedFov = 12 * speed01 + (vehicle.boosting ? 8 : 0);
    }

    if (this.snapNext) {
      this.currentPos.copy(_desiredCamPos);
      this.currentLook.copy(_lookAtPos);
      this.fovBase = targetFov;
      this.fovKick = speedFov;
    } else if (this.transition > 0) {
      // Glide between camera modes instead of teleporting.
      this.transition = Math.max(0, this.transition - step);
      const tPos = 1 - Math.exp(-12 * step);
      this.currentPos.lerp(_desiredCamPos, tPos);
      this.currentLook.lerp(_lookAtPos, tPos);
      this.fovBase = damp(this.fovBase, targetFov, FOV_LAMBDA, step);
      this.fovKick = damp(this.fovKick, speedFov, SPEED_FOV_LAMBDA, step);
    } else {
      this.currentPos.copy(_desiredCamPos);
      this.currentLook.copy(_lookAtPos);
      this.fovBase = damp(this.fovBase, targetFov, FOV_LAMBDA, step);
      this.fovKick = damp(this.fovKick, speedFov, SPEED_FOV_LAMBDA, step);
    }

    this.camera.position.copy(this.currentPos);
    if (this.shakeAmp > 0.001) {
      const tNow = performance.now() * 0.06;
      this.camera.position.x += Math.sin(tNow) * this.shakeAmp;
      this.camera.position.y += Math.cos(tNow * 1.37) * this.shakeAmp;
    }
    this.camera.lookAt(this.currentLook);

    const newFov = this.fovBase + this.fovKick;
    if (Math.abs(this.camera.fov - newFov) > 0.01) {
      this.camera.fov = newFov;
      this.camera.updateProjectionMatrix();
    }

    this.snapNext = false;
  }

  /** The boom length of the current mode, used for the lag clamp and the arm. */
  private boomDistance(inVehicle: boolean): number {
    if (this.mode === 'overview') return 27 * this.zoomScale;
    if (this.mode === 'isometric') return 17.5 * this.zoomScale;
    if (this.mode === 'third_person') {
      const base = inVehicle ? 7.8 : lerp(4.4, 2.85, this.adsBlend);
      return base * this.zoomScale;
    }
    return 0;
  }

  private findVehicle(world: WorldState, subject?: ActorState): VehicleState | undefined {
    if (world.vehicles.length === 0) return undefined;
    if (subject) {
      const driven = world.vehicles.find((v) => v.driverActorId === subject.id);
      if (driven) return driven;
    }
    return world.vehicles[0];
  }

  /**
   * Chase camera only: when the runner is not looking around, the camera
   * drifts behind them instead of staying where it was left.
   */
  private autoAlign(subject: ActorState | undefined, dt: number, aiming: boolean): void {
    if (this.mode !== 'third_person' || aiming || !subject) return;
    if (subject.movePhase === 'scripted') return;

    const vx = subject.velocity.x;
    const vz = subject.velocity.z;
    const speed = Math.hypot(vx, vz);
    const slow = speed < 1.5;

    let dirX: number;
    let dirZ: number;
    if (slow) {
      dirX = Math.sin(subject.yaw);
      dirZ = Math.cos(subject.yaw);
    } else {
      dirX = vx / speed;
      dirZ = vz / speed;
    }

    const dot = dirX * Math.sin(this.camYaw) + dirZ * Math.cos(this.camYaw);
    if (dot < -0.3) return;
    if (!slow && dot <= 0.3) return;

    const alignYaw = Math.atan2(dirX, dirZ);
    const diff = wrapAngle(alignYaw - this.camYaw);
    this.camYaw = wrapAngle(this.camYaw + diff * (1 - Math.exp(-AUTO_ALIGN_LAMBDA * dt)));
  }

  getAimRay(): { origin: Vec3; dir: Vec3 } {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    return {
      origin: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      dir: { x: dir.x, y: dir.y, z: dir.z },
    };
  }

  screenNdcToWorldRay(ndcX: number, ndcY: number): { origin: Vec3; dir: Vec3 } {
    const origin = this.camera.position.clone();
    const target = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera);
    const dir = target.sub(origin).normalize();
    return {
      origin: { x: origin.x, y: origin.y, z: origin.z },
      dir: { x: dir.x, y: dir.y, z: dir.z },
    };
  }

  projectToScreen(
    worldPos: Vec3,
    viewportWidth: number,
    viewportHeight: number,
  ): { x: number; y: number; visible: boolean } {
    _projVec.set(worldPos.x, worldPos.y, worldPos.z).project(this.camera);
    const visible = _projVec.z >= -1 && _projVec.z <= 1;
    return {
      x: ((_projVec.x + 1) * 0.5) * viewportWidth,
      y: ((1 - _projVec.y) * 0.5) * viewportHeight,
      visible,
    };
  }
}
