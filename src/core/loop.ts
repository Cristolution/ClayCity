// Fixed-timestep simulation loop helper + FPS meter

/**
 * How many simulation steps one frame is allowed to run.
 *
 * A frame that runs long used to run the whole simulation again and again
 * to catch up — five times at 10 fps — which multiplied the AI, pathfinding
 * and combat cost exactly when the machine could least afford it. Two steps
 * is enough to keep the world moving at a low frame rate; any surplus time
 * is dropped so the simulation slows down instead of collapsing.
 */
const MAX_SUBSTEPS = 2;

export class FixedLoop {
  readonly fixedDt = 1 / 60;
  private accumulator = 0;
  private frameTimes: number[] = [];
  fps = 60;

  step(frameDeltaSeconds: number, onTick: (dt: number) => void): void {
    const clamped = Math.min(Math.max(frameDeltaSeconds, 0), 0.1);
    this.accumulator += clamped;

    // Track smoothed FPS
    if (frameDeltaSeconds > 0.0001) {
      this.frameTimes.push(frameDeltaSeconds);
      if (this.frameTimes.length > 30) this.frameTimes.shift();
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      this.fps = Math.round(1 / avg);
    }

    let substeps = 0;
    while (this.accumulator >= this.fixedDt && substeps < MAX_SUBSTEPS) {
      onTick(this.fixedDt);
      this.accumulator -= this.fixedDt;
      substeps++;
    }

    // Surplus time is dropped rather than carried forward. Carrying it would
    // make the next frame run longer still, which is how a slow machine
    // ends up running the simulation three times per frame.
    if (substeps >= MAX_SUBSTEPS && this.accumulator >= this.fixedDt) {
      this.accumulator %= this.fixedDt;
    }
  }

  reset(): void {
    this.accumulator = 0;
  }

  /**
   * Interpolation factor between the last simulation step and the next one,
   * in [0, 1].
   *
   * The simulation advances in fixed 1/60 s steps but the display may run at
   * any rate. Drawing the world at the raw simulation state makes the motion
   * look like a 60 Hz slideshow on a 144 Hz screen. The renderer instead draws
   * `lerp(previousState, currentState, alpha)`, which restores display-rate
   * smoothness without touching the physics.
   */
  get alpha(): number {
    return Math.min(Math.max(this.accumulator / this.fixedDt, 0), 1);
  }
}
