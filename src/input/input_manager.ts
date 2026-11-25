import { clamp, wrapAngle } from '../core/math.ts';
import type { InputCommand, InputProfileConfig } from '../core/types.ts';

export interface InputSettings {
  mouseSens: number;
  gamepadSens: number;
  deadzone: number;
  invertY: boolean;
  autoFollowVehicle: boolean;
  rumbleEnabled: boolean;
}

export interface GamepadSnapshot {
  connected: boolean;
  id: string;
  axes: number[];
  buttons: boolean[];
}

export interface FramePollResult {
  command: InputCommand;
  cameraCycle: boolean;
  rotateTile: boolean;
  pausePressed: boolean;
  creativeTileSlot: number;
  dpadSlot: number;
}

const DEFAULT_SETTINGS: InputSettings = {
  mouseSens: 1.0,
  gamepadSens: 1.0,
  deadzone: 0.16,
  invertY: false,
  autoFollowVehicle: true,
  rumbleEnabled: true,
};

const SETTINGS_STORAGE_KEY = 'clay_input_settings_v1';
const BINDINGS_STORAGE_KEY = 'clay_input_bindings_v1';

export class InputManager {
  private keysDown = new Set<string>();
  private keysJustPressed = new Set<string>();
  private mouseButtonsDown = new Set<number>();
  private mouseJustPressed = new Set<number>();
  private mouseCleanClicks = new Set<number>();
  private prevGamepadButtons: boolean[] = [];
  private usingGamepadCursor = false;

  private lookAccumX = 0;
  private lookAccumY = 0;
  private wheelDelta = 0;
  private pointerNdcX = 0;
  private pointerNdcY = 0;
  private dragDistSq = 0;
  private isDragging = false;
  private activeOrbitDrag = false;

  // --- Box selection -------------------------------------------------------
  // The corners of the drag rectangle, in normalised device coordinates.
  private dragStartNdcX = 0;
  private dragStartNdcY = 0;
  private dragEndNdcX = 0;
  private dragEndNdcY = 0;
  private boxDragging = false;
  private lastClickTime = 0;
  private lastClickButton = -1;
  private doubleClickPending = false;
  /** The last control-group slot pressed, and when, for double-tap recall. */
  private lastGroupSlot = 0;
  private lastGroupTime = 0;

  private virtualMoveX = 0;
  private virtualMoveZ = 0;
  private virtualActions = new Set<string>();
  private virtualJustPressed = new Set<string>();

  // Simulation-level edge latches preserved across 0-substep render frames (e.g., 120fps)
  private latchedJumpPressed = false;
  private latchedFirePressed = false;
  private latchedReloadPressed = false;
  private latchedInteractPressed = false;
  private latchedSelectClick = false;
  private latchedCommandClick = false;
  private latchedMoveAbilitySlot = 0;
  private latchedWeaponSlot = 0;

  private profile: InputProfileConfig;
  private defaultBindingsByProfile = new Map<string, Record<string, string>>();
  private customBindings: Record<string, string> = {};
  private settings: InputSettings = { ...DEFAULT_SETTINGS };
  private canvas: HTMLCanvasElement | null = null;

  /**
   * Camera yaw in world XZ: 0 faces +Z, PI faces -Z.
   */
  cameraYaw = 2.38;
  cameraPitch = 0.22;
  gamepadConnected = false;

  constructor(profile: InputProfileConfig) {
    this.profile = { ...profile, bindings: { ...profile.bindings } };
    this.defaultBindingsByProfile.set(profile.id, { ...profile.bindings });
    this.loadPersisted();
  }

  private loadPersisted(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const rawSettings = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (rawSettings) {
        const parsed = JSON.parse(rawSettings) as Partial<InputSettings>;
        this.settings = {
          mouseSens: clamp(Number(parsed.mouseSens ?? DEFAULT_SETTINGS.mouseSens), 0.25, 3.0),
          gamepadSens: clamp(Number(parsed.gamepadSens ?? DEFAULT_SETTINGS.gamepadSens), 0.25, 3.0),
          deadzone: clamp(Number(parsed.deadzone ?? DEFAULT_SETTINGS.deadzone), 0.04, 0.45),
          invertY: Boolean(parsed.invertY ?? DEFAULT_SETTINGS.invertY),
          autoFollowVehicle: Boolean(parsed.autoFollowVehicle ?? DEFAULT_SETTINGS.autoFollowVehicle),
          rumbleEnabled: Boolean(parsed.rumbleEnabled ?? DEFAULT_SETTINGS.rumbleEnabled),
        };
      }
      const rawBindings = localStorage.getItem(BINDINGS_STORAGE_KEY);
      if (rawBindings) {
        const parsed = JSON.parse(rawBindings) as Record<string, string>;
        if (parsed && typeof parsed === 'object') {
          this.customBindings = { ...parsed };
          this.applyCustomBindings();
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  private saveSettings(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  private saveCustomBindings(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(BINDINGS_STORAGE_KEY, JSON.stringify(this.customBindings));
    } catch {
      // ignore
    }
  }

  private applyCustomBindings(): void {
    for (const [action, code] of Object.entries(this.customBindings)) {
      if (typeof code === 'string' && code.length > 0) {
        this.profile.bindings[action] = code;
      }
    }
  }

  setProfile(profile: InputProfileConfig): void {
    if (!this.defaultBindingsByProfile.has(profile.id)) {
      this.defaultBindingsByProfile.set(profile.id, { ...profile.bindings });
    }
    const base = this.defaultBindingsByProfile.get(profile.id) ?? profile.bindings;
    this.profile = { ...profile, bindings: { ...base } };
    this.applyCustomBindings();
    this.consumeSimEdges();
  }

  getSettings(): InputSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<InputSettings>): InputSettings {
    this.settings = {
      mouseSens: clamp(patch.mouseSens ?? this.settings.mouseSens, 0.25, 3.0),
      gamepadSens: clamp(patch.gamepadSens ?? this.settings.gamepadSens, 0.25, 3.0),
      deadzone: clamp(patch.deadzone ?? this.settings.deadzone, 0.04, 0.45),
      invertY: patch.invertY ?? this.settings.invertY,
      autoFollowVehicle: patch.autoFollowVehicle ?? this.settings.autoFollowVehicle,
      rumbleEnabled: patch.rumbleEnabled ?? this.settings.rumbleEnabled,
    };
    this.saveSettings();
    return this.getSettings();
  }

  resetDefaults(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    this.customBindings = {};
    const base = this.defaultBindingsByProfile.get(this.profile.id);
    if (base) {
      this.profile.bindings = { ...base };
    }
    this.saveSettings();
    this.saveCustomBindings();
  }

  get isOrbitDragging(): boolean {
    return this.activeOrbitDrag || Math.abs(this.lookAccumX) > 0.5;
  }

  getBindings(): Record<string, string> {
    return { ...this.profile.bindings };
  }

  rebindAction(action: string, code: string): void {
    this.profile.bindings[action] = code;
    this.customBindings[action] = code;
    this.saveCustomBindings();
  }

  getGamepadSnapshot(): GamepadSnapshot {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) {
      return { connected: false, id: 'No controller detected', axes: [], buttons: [] };
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected) {
        return {
          connected: true,
          id: gp.id,
          axes: Array.from(gp.axes).map((v) => Math.round(v * 100) / 100),
          buttons: Array.from(gp.buttons).map((b) => Boolean(b.pressed || b.value > 0.35)),
        };
      }
    }
    return { connected: false, id: 'No controller detected', axes: [], buttons: [] };
  }

  triggerRumble(intensity = 0.45, durationMs = 120): void {
    if (!this.settings.rumbleEnabled) return;
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected && gp.vibrationActuator) {
        try {
          void gp.vibrationActuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration: clamp(durationMs, 30, 600),
            weakMagnitude: clamp(intensity, 0, 1),
            strongMagnitude: clamp(intensity * 0.75, 0, 1),
          });
        } catch {
          // ignore unsupported browser actuator
        }
        break;
      }
    }
  }

  attach(canvas: HTMLCanvasElement): () => void {
    this.canvas = canvas;

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (!this.keysDown.has(e.code)) {
        this.keysJustPressed.add(e.code);
      }
      this.keysDown.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keysDown.delete(e.code);
    };

    const onBlur = () => {
      this.keysDown.clear();
      this.mouseButtonsDown.clear();
      this.isDragging = false;
      this.activeOrbitDrag = false;
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.target !== canvas) return;
      this.usingGamepadCursor = false;
      if (!this.mouseButtonsDown.has(e.button)) {
        this.mouseJustPressed.add(e.button);
      }
      this.mouseButtonsDown.add(e.button);
      this.dragDistSq = 0;
      this.isDragging = true;
      this.updatePointerNdc(e);

      // Box selection starts from the pointer, and a second click in quick
      // succession is the conventional "select everything of this type".
      this.dragStartNdcX = this.pointerNdcX;
      this.dragStartNdcY = this.pointerNdcY;
      this.dragEndNdcX = this.pointerNdcX;
      this.dragEndNdcY = this.pointerNdcY;
      this.boxDragging = false;

      const now = performance.now();
      if (this.lastClickButton === e.button && now - this.lastClickTime < 320) {
        this.doubleClickPending = true;
      }
      this.lastClickButton = e.button;
      this.lastClickTime = now;

      if (
        this.profile.pointerLockRecommended &&
        e.button === 0 &&
        document.pointerLockElement !== canvas
      ) {
        try {
          canvas.requestPointerLock?.();
        } catch {
          // Pointer lock may be blocked in sandboxed iframes; drag-look remains active
        }
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (this.mouseButtonsDown.has(e.button) && this.dragDistSq < 36) {
        this.mouseCleanClicks.add(e.button);
      }
      this.mouseButtonsDown.delete(e.button);
      if (this.mouseButtonsDown.size === 0) {
        this.isDragging = false;
        this.activeOrbitDrag = false;
        this.boxDragging = false;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      this.usingGamepadCursor = false;
      this.updatePointerNdc(e);
      const locked = document.pointerLockElement === canvas;
      const rightOrMidDrag = this.mouseButtonsDown.has(1) || this.mouseButtonsDown.has(2);
      const leftDragInOrbitMode =
        this.mouseButtonsDown.has(0) &&
        this.profile.id !== 'creative' &&
        this.profile.id !== 'rts' &&
        this.profile.id !== 'topdown' &&
        this.profile.id !== 'towerDefense' &&
        this.profile.id !== 'vehicle';

      // In the modes that select by dragging, the left button draws the
      // selection rectangle instead of turning the camera.
      if (this.mouseButtonsDown.has(0) && !leftDragInOrbitMode && !locked) {
        this.dragEndNdcX = this.pointerNdcX;
        this.dragEndNdcY = this.pointerNdcY;
        const dx = this.dragEndNdcX - this.dragStartNdcX;
        const dy = this.dragEndNdcY - this.dragStartNdcY;
        if (dx * dx + dy * dy > 0.0004) this.boxDragging = true;
      }

      if (locked || rightOrMidDrag || leftDragInOrbitMode) {
        const ySign = this.settings.invertY ? -1 : 1;
        this.lookAccumX += e.movementX * this.settings.mouseSens;
        this.lookAccumY += e.movementY * this.settings.mouseSens * ySign;
        this.dragDistSq += e.movementX * e.movementX + e.movementY * e.movementY;
        if (this.dragDistSq > 16) this.activeOrbitDrag = true;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.target === canvas) {
        this.wheelDelta += e.deltaY;
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (e.target === canvas) e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    canvas.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      this.canvas = null;
    };
  }

  private updatePointerNdc(e: MouseEvent): void {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  setVirtualStick(x: number, z: number): void {
    this.virtualMoveX = clamp(x, -1, 1);
    this.virtualMoveZ = clamp(z, -1, 1);
  }

  setVirtualAction(action: string, down: boolean): void {
    if (down) {
      if (!this.virtualActions.has(action)) this.virtualJustPressed.add(action);
      this.virtualActions.add(action);
    } else {
      this.virtualActions.delete(action);
    }
  }

  consumeWheelDelta(): number {
    const d = this.wheelDelta;
    this.wheelDelta = 0;
    return d;
  }

  consumeJustPressedCode(code: string): boolean {
    if (this.keysJustPressed.has(code)) {
      this.keysJustPressed.delete(code);
      return true;
    }
    return false;
  }

  /**
   * Clears latched simulation edge triggers ONLY once FixedLoop has consumed a physics substep.
   * Prevents dropped jumps/clicks/abilities on 120Hz+ displays where alternating frames run 0 substeps.
   */
  consumeSimEdges(): void {
    this.latchedJumpPressed = false;
    this.latchedFirePressed = false;
    this.latchedReloadPressed = false;
    this.latchedInteractPressed = false;
    this.latchedSelectClick = false;
    this.latchedCommandClick = false;
    this.latchedMoveAbilitySlot = 0;
    this.latchedWeaponSlot = 0;
  }

  private isActionHeld(action: string): boolean {
    if (this.virtualActions.has(action)) return true;
    const code = this.profile.bindings[action];
    if (!code) return false;
    if (code.startsWith('Mouse')) {
      return this.mouseButtonsDown.has(Number(code.slice(5)));
    }
    return this.keysDown.has(code);
  }

  private isActionJustPressed(action: string): boolean {
    if (this.virtualJustPressed.has(action)) return true;
    const code = this.profile.bindings[action];
    if (!code) return false;
    if (code.startsWith('Mouse')) {
      return this.mouseJustPressed.has(Number(code.slice(5)));
    }
    return this.keysJustPressed.has(code);
  }

  /**
   * The camera pan axis, which an RTS reads separately from the movement
   * intent. Keeping them apart is what lets WASD pan the camera while S is
   * free to mean "Stop".
   */
  private panAxisX(): number {
    let x = 0;
    if (this.isActionHeld('panLeft')) x -= 1;
    if (this.isActionHeld('panRight')) x += 1;
    return x;
  }

  private panAxisZ(): number {
    let z = 0;
    if (this.isActionHeld('panForward')) z -= 1;
    if (this.isActionHeld('panBackward')) z += 1;
    return z;
  }

  /**
   * Polls raw render-frame input, latches simulation edge triggers until FixedLoop consumes them,
   * and returns the latest InputCommand + UI-level one-shot events.
   */
  sampleRenderFrame(dt: number): FramePollResult {
    let moveX = this.virtualMoveX;
    let moveZ = this.virtualMoveZ;

    if (this.isActionHeld('moveForward') || this.keysDown.has('ArrowUp')) moveZ -= 1;
    if (this.isActionHeld('moveBackward') || this.keysDown.has('ArrowDown')) moveZ += 1;
    if (this.isActionHeld('moveLeft') || this.keysDown.has('ArrowLeft')) moveX -= 1;
    if (this.isActionHeld('moveRight') || this.keysDown.has('ArrowRight')) moveX += 1;

    // Q / E and [ / ] rotate camera view smoothly in all modes
    const rotSpeed = 680 * dt;
    if (this.isActionHeld('cameraRotateLeft') || this.keysDown.has('BracketLeft')) {
      this.lookAccumX -= rotSpeed;
    }
    if (this.isActionHeld('cameraRotateRight') || this.keysDown.has('BracketRight')) {
      this.lookAccumX += rotSpeed;
    }

    let gpJumpHeld = false;
    let gpJumpJust = false;
    let gpCrouchHeld = false;
    let gpSprintHeld = false;
    let gpFireHeld = false;
    let gpFireJust = false;
    let gpAimHeld = false;
    let gpInteractJust = false;
    let gpReloadJust = false;
    let gpCamJust = false;
    let gpPauseJust = false;
    let gpSelectJust = false;
    let gpCommandJust = false;
    let gpRotateJust = false;
    let gpMove3Just = false;
    let dpadSlot = 0;

    if (typeof navigator !== 'undefined' && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      let gp: Gamepad | null = null;
      for (let i = 0; i < pads.length; i++) {
        if (pads[i] && pads[i]!.connected) {
          gp = pads[i];
          break;
        }
      }
      this.gamepadConnected = Boolean(gp);

      if (gp) {
        const dz = this.settings.deadzone;
        const applyDeadzone = (v: number) => {
          const av = Math.abs(v);
          if (av <= dz) return 0;
          return (Math.sign(v) * (av - dz)) / Math.max(0.05, 1 - dz);
        };

        const ax0 = applyDeadzone(gp.axes[0] ?? 0);
        const ax1 = applyDeadzone(gp.axes[1] ?? 0);
        const ax2 = applyDeadzone(gp.axes[2] ?? 0);
        const ax3 = applyDeadzone(gp.axes[3] ?? 0);
        moveX += ax0;
        moveZ += ax1;

        const ySign = this.settings.invertY ? -1 : 1;
        if (ax2 !== 0) {
          this.lookAccumX += ax2 * 860 * this.settings.gamepadSens * dt;
          this.usingGamepadCursor = true;
        }
        if (ax3 !== 0) {
          this.lookAccumY += ax3 * 540 * this.settings.gamepadSens * ySign * dt;
          this.usingGamepadCursor = true;
        }

        const isDown = (idx: number) => {
          const b = gp!.buttons[idx];
          return Boolean(b && (b.pressed || b.value > 0.35));
        };
        const just = (idx: number) => isDown(idx) && !this.prevGamepadButtons[idx];

        gpJumpHeld = isDown(0);
        gpJumpJust = just(0);
        gpCrouchHeld = isDown(1);
        const bJust = just(1);
        const xJust = just(2);
        gpCamJust = just(3);
        gpSprintHeld = isDown(4) || isDown(10); // LB or L3
        const rbJust = just(5);
        gpAimHeld = isDown(6); // LT
        const ltJust = just(6);
        gpFireHeld = isDown(7); // RT
        gpFireJust = just(7);
        gpPauseJust = just(9); // Start

        gpInteractJust = xJust;
        gpReloadJust = just(11) || (this.profile.id === 'shooter' && xJust);
        gpRotateJust = this.profile.id === 'creative' && ltJust;

        if (this.profile.id === 'rts') {
          if (gpJumpJust || xJust) gpSelectJust = true;
          if (bJust || gpFireJust) gpCommandJust = true;
        } else if (this.profile.id === 'creative' || this.profile.id === 'topdown') {
          if (gpFireJust || xJust) {
            gpFireJust = true;
            gpSelectJust = true;
          }
          if (bJust) gpCommandJust = true;
        } else if (rbJust) {
          if (this.profile.id === 'parkour') {
            gpMove3Just = true;
          } else {
            dpadSlot = 9;
          }
        }

        // D-pad (12 Up, 13 Down, 14 Left, 15 Right) -> slots 1..4
        if (just(12)) dpadSlot = 1;
        else if (just(15)) dpadSlot = 2;
        else if (just(13)) dpadSlot = 3;
        else if (just(14)) dpadSlot = 4;

        if (ax0 !== 0 || ax1 !== 0 || gpJumpJust || xJust || bJust || gpFireJust) {
          this.usingGamepadCursor = true;
        }

        for (let i = 0; i < gp.buttons.length; i++) {
          this.prevGamepadButtons[i] = isDown(i);
        }
      } else if (this.prevGamepadButtons.length > 0) {
        this.prevGamepadButtons = [];
      }
    }

    const adsHeld = this.isActionHeld('aim') || this.mouseButtonsDown.has(2) || gpAimHeld;
    const adsSensMult = adsHeld && this.profile.id === 'shooter' ? 0.6 : 1.0;
    const sens = 0.0032 * adsSensMult;
    this.cameraYaw = wrapAngle(this.cameraYaw - this.lookAccumX * sens);
    this.cameraPitch = clamp(this.cameraPitch + this.lookAccumY * sens, -0.55, 1.15);

    const lookDeltaX = this.lookAccumX;
    const lookDeltaY = this.lookAccumY;
    this.lookAccumX = 0;
    this.lookAccumY = 0;

    let moveSlot = 0;
    if (this.isActionJustPressed('move1')) moveSlot = 1;
    else if (this.isActionJustPressed('move2')) moveSlot = 2;
    else if (this.isActionJustPressed('move3') || gpMove3Just) moveSlot = 3;
    else if (dpadSlot >= 1 && dpadSlot <= 4 && this.profile.id !== 'shooter') moveSlot = dpadSlot;

    let weaponSlot = 0;
    if (this.profile.id === 'shooter' && dpadSlot === 9) {
      weaponSlot = 9;
    } else if (this.profile.id === 'shooter' && dpadSlot >= 1 && dpadSlot <= 4) {
      weaponSlot = dpadSlot;
    }

    let creativeTileSlot = dpadSlot >= 1 && dpadSlot <= 4 ? dpadSlot : 0;
    for (let i = 1; i <= 8; i++) {
      if (this.keysJustPressed.has(`Digit${i}`)) {
        creativeTileSlot = i;
        if (i <= 4) weaponSlot = i;
      }
    }

    const cleanRightClick =
      this.mouseCleanClicks.has(2) ||
      this.keysJustPressed.has('Delete') ||
      this.keysJustPressed.has('Backspace') ||
      gpCommandJust;

    // Accumulate sim edge triggers so 0-substep frames at 120fps never drop them
    if (this.isActionJustPressed('jump') || gpJumpJust) this.latchedJumpPressed = true;
    if (
      this.isActionJustPressed('fire') ||
      // The left button is a fallback for the modes with no fire binding. In
      // the modes that bind it to place a tile, it must not also fire.
      (!this.profile.bindings.placeTile || this.profile.bindings.placeTile !== 'Mouse0') &&
        this.mouseJustPressed.has(0) ||
      gpFireJust
    ) {
      this.latchedFirePressed = true;
    }
    if (this.isActionJustPressed('reload') || this.keysJustPressed.has('KeyR') || gpReloadJust) {
      this.latchedReloadPressed = true;
    }
    if (this.isActionJustPressed('interact') || this.keysJustPressed.has('KeyF') || gpInteractJust) {
      this.latchedInteractPressed = true;
    }
    if (this.mouseJustPressed.has(0) || gpSelectJust) this.latchedSelectClick = true;
    if (cleanRightClick) this.latchedCommandClick = true;
    if (moveSlot > 0) this.latchedMoveAbilitySlot = moveSlot;
    if (weaponSlot > 0) this.latchedWeaponSlot = weaponSlot;

    // --- Mode-specific orders ------------------------------------------------
    const ctrlHeld = this.keysDown.has('ControlLeft') || this.keysDown.has('ControlRight');
    const shiftHeld = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');

    // Control groups: Ctrl+number assigns, number recalls, pressing the same
    // number twice in a row cycles through the units in that group.
    let groupSlot = 0;
    let groupAssign = false;
    let groupCycle = false;
    for (let i = 1; i <= 9; i++) {
      if (!this.keysJustPressed.has(`Digit${i}`)) continue;
      groupSlot = i;
      groupAssign = ctrlHeld;
      const now = performance.now();
      if (this.lastGroupSlot === i && now - this.lastGroupTime < 400) groupCycle = true;
      this.lastGroupSlot = i;
      this.lastGroupTime = now;
      break;
    }

    // Ctrl+A selects everything, which is the convention in every RTS that
    // has it. A takes priority for attack-move when Ctrl is not held.
    const selectAll = ctrlHeld && this.isActionJustPressed('selectAll');
    const attackMove =
      !ctrlHeld &&
      (this.isActionJustPressed('attackMove') || this.keysJustPressed.has('KeyA'));

    const doubleClick = this.doubleClickPending;
    this.doubleClickPending = false;

    const pointerLocked =
      typeof document !== 'undefined' && this.canvas !== null && document.pointerLockElement === this.canvas;
    const effectiveNdcX = this.usingGamepadCursor || pointerLocked ? 0 : this.pointerNdcX;
    const effectiveNdcY = this.usingGamepadCursor || pointerLocked ? 0 : this.pointerNdcY;

    const command: InputCommand = {
      moveX: clamp(moveX, -1, 1),
      moveZ: clamp(moveZ, -1, 1),
      panX: clamp(this.panAxisX(), -1, 1),
      panZ: clamp(this.panAxisZ(), -1, 1),
      lookDeltaX,
      lookDeltaY,
      cameraYaw: this.cameraYaw,
      cameraPitch: this.cameraPitch,
      jumpPressed: this.latchedJumpPressed,
      jumpHeld: this.isActionHeld('jump') || gpJumpHeld,
      sprintHeld: this.isActionHeld('sprint') || gpSprintHeld,
      crouchHeld:
        this.isActionHeld('crouch') || this.keysDown.has('ControlLeft') || gpCrouchHeld,
      firePressed: this.latchedFirePressed,
      fireHeld: this.isActionHeld('fire') || this.mouseButtonsDown.has(0) || gpFireHeld,
      aimHeld: adsHeld,
      reloadPressed: this.latchedReloadPressed,
      interactPressed: this.latchedInteractPressed,
      moveAbilitySlot: this.latchedMoveAbilitySlot,
      weaponSlot: this.latchedWeaponSlot,
      pointerNdcX: effectiveNdcX,
      pointerNdcY: effectiveNdcY,
      selectClick: this.latchedSelectClick,
      commandClick: this.latchedCommandClick,

      attackMovePressed: attackMove,
      stopPressed: this.isActionJustPressed('stop'),
      holdPositionPressed: this.isActionJustPressed('holdPosition'),
      guardPressed: this.isActionJustPressed('guard'),
      centreSelectionPressed: this.isActionJustPressed('centreSelection'),
      selectAllPressed: selectAll,
      destroySelectionPressed: this.isActionJustPressed('destroySelection'),
      groupSlot,
      groupAssign,
      groupCycle,
      queueOrder: shiftHeld,
      shiftHeld,
      ctrlHeld,
      dragging: this.boxDragging,
      dragStartNdcX: this.dragStartNdcX,
      dragStartNdcY: this.dragStartNdcY,
      dragEndNdcX: this.dragEndNdcX,
      dragEndNdcY: this.dragEndNdcY,
      doubleClickPressed: doubleClick,
      driftHeld: this.isActionHeld('drift'),
      startWavePressed: this.isActionJustPressed('startWave'),
      upgradePressed: this.isActionJustPressed('upgrade'),
    };

    const cameraCycle =
      this.isActionJustPressed('cameraCycle') || this.keysJustPressed.has('KeyV') || gpCamJust;
    const rotateTile =
      this.isActionJustPressed('rotateTile') || this.keysJustPressed.has('KeyR') || gpRotateJust;
    const pausePressed =
      this.isActionJustPressed('pause') ||
      this.keysJustPressed.has('Escape') ||
      this.keysJustPressed.has('Tab') ||
      gpPauseJust;

    this.keysJustPressed.clear();
    this.mouseJustPressed.clear();
    this.mouseCleanClicks.clear();
    this.virtualJustPressed.clear();

    return { command, cameraCycle, rotateTile, pausePressed, creativeTileSlot, dpadSlot };
  }

  sampleAndClearFrame(dt: number): FramePollResult {
    const res = this.sampleRenderFrame(dt);
    this.consumeSimEdges();
    return res;
  }
}
