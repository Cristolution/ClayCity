// Fixed-timestep simulation loop helper + FPS meter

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
    while (this.accumulator >= this.fixedDt && substeps < 5) {
      onTick(this.fixedDt);
      this.accumulator -= this.fixedDt;
      substeps++;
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
