import * as THREE from 'three';
import {
  applyClayShader,
  CLAY_FOCUS_HEIGHT,
  getClayTimeOfDay,
  getClayTimePreset,
  onClayTimeOfDayChange,
  setClayTimeOfDay,
  type ClayShaderUniforms,
  type ClayTimeOfDay,
  type ClayTimePreset,
} from './clay_shader.ts';

export const CLAY_COLORS = {
  groundHex: '#E6E4DF',
  gridHex: '#D8D5CE',
  nightGroundHex: '#181B22',
  nightGridHex: '#252933',
  duskGroundHex: '#CDBFB2',
  duskGridHex: '#BFAE9F',
  clayPrimary: '#EAE8E3',
  claySecondary: '#DFDDD7',
  clayTrim: '#CFCBC4',
  recessDark: '#36393A',
  metalWire: '#8E8C86',
  enemyLight: '#B6B3AC',
  enemyDark: '#4D4C48',
  crateOrange: '#E86F3A',
  defaultAccent: '#19B3A6',
  lanternHex: '#FFC089',
} as const;

/**
 * The colours the clay takes in each time of day.
 *
 * The world stays monochrome in all three; only the temperature and the
 * brightness of the clay move, and the window panes are the one place where
 * a warm colour is allowed to appear.
 */
interface ClayPalette {
  clayPrimary: string;
  claySecondary: string;
  clayTrim: string;
  recessDark: string;
  metalWire: string;
  enemyLight: string;
  enemyDark: string;
  /** Albedo of the window panes. */
  windowColor: string;
  /** Emissive colour of the window panes. */
  windowEmissive: string;
  /** Emissive intensity of the window panes. */
  windowIntensity: number;
  /** Emissive intensity of the accent material. */
  accentIntensity: number;
}

const CLAY_PALETTES: Record<ClayTimeOfDay, ClayPalette> = {
  day: {
    clayPrimary: CLAY_COLORS.clayPrimary,
    claySecondary: CLAY_COLORS.claySecondary,
    clayTrim: CLAY_COLORS.clayTrim,
    recessDark: CLAY_COLORS.recessDark,
    metalWire: CLAY_COLORS.metalWire,
    enemyLight: CLAY_COLORS.enemyLight,
    enemyDark: CLAY_COLORS.enemyDark,
    windowColor: CLAY_COLORS.recessDark,
    windowEmissive: '#000000',
    windowIntensity: 0,
    accentIntensity: 0.6,
  },
  dusk: {
    clayPrimary: '#DCD3C7',
    claySecondary: '#CCC0B2',
    clayTrim: '#B8AB9C',
    recessDark: '#332F30',
    metalWire: '#7E766C',
    enemyLight: '#A3978A',
    enemyDark: '#463F3A',
    windowColor: '#2E2A2B',
    windowEmissive: '#FFB067',
    windowIntensity: 1.05,
    accentIntensity: 0.82,
  },
  night: {
    clayPrimary: '#5C606B',
    claySecondary: '#4A4E59',
    clayTrim: '#3B3F4A',
    recessDark: '#1C1F26',
    metalWire: '#686D78',
    enemyLight: '#7A7D88',
    enemyDark: '#2B2E37',
    windowColor: '#FFB668',
    windowEmissive: '#FF9C42',
    windowIntensity: 1.8,
    accentIntensity: 1.05,
  },
};

export class ClayMaterialLibrary {
  readonly clayPrimary: THREE.MeshStandardMaterial;
  readonly claySecondary: THREE.MeshStandardMaterial;
  readonly clayTrim: THREE.MeshStandardMaterial;
  readonly recessDark: THREE.MeshStandardMaterial;
  readonly windowGlow: THREE.MeshStandardMaterial;
  readonly metalWire: THREE.MeshStandardMaterial;
  readonly enemyLight: THREE.MeshStandardMaterial;
  readonly enemyDark: THREE.MeshStandardMaterial;
  readonly crateOrange: THREE.MeshStandardMaterial;
  readonly accent: THREE.MeshStandardMaterial;
  readonly accentEmissive: THREE.MeshStandardMaterial;
  readonly ghostPreview: THREE.MeshStandardMaterial;
  readonly shadowBlob: THREE.MeshBasicMaterial;
  /** Warm emissive material for lanterns and other small practical lights. */
  readonly lanternGlow: THREE.MeshStandardMaterial;

  /**
   * Uniforms the renderer drives. The dissolve aims at `clayFocus`, opens a
   * tube of `clayFadeRadius` metres around the view ray and is scaled by
   * `clayFadeStrength`.
   */
  readonly clayFocus = new THREE.Vector3(0, -1000, 0);
  readonly clayFadeRadius = { value: 1.7 };
  readonly clayFadeStrength = { value: 1 };
  /** Radius of the sphere around the focus that is never dissolved. */
  readonly clayKeepRadius = { value: 2.1 };

  private darkModeUniform = { value: 0 };
  private shaderUniforms: ClayShaderUniforms;
  private unsubscribeTime: () => void;

  constructor(accentHex: string = CLAY_COLORS.defaultAccent) {
    this.shaderUniforms = {
      dark: this.darkModeUniform,
      focus: { value: this.clayFocus },
      fadeRadius: this.clayFadeRadius,
      fadeStrength: this.clayFadeStrength,
      keepRadius: this.clayKeepRadius,
    };

    this.clayPrimary = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.clayPrimary,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    applyClayShader(this.clayPrimary, this.shaderUniforms, {
      grainStrength: 0.032,
      aoStrength: 0.14,
      plasterStrength: 0.038,
      dissolve: true,
    });

    this.claySecondary = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.claySecondary,
      roughness: 0.94,
      metalness: 0.0,
      flatShading: true,
    });
    // The secondary clay is the floor and the stair treads. It carries the
    // plaster grain but never dissolves, because a hole in the ground reads
    // far worse than a wall that briefly hides the player.
    applyClayShader(this.claySecondary, this.shaderUniforms, {
      grainStrength: 0.036,
      aoStrength: 0.16,
      plasterStrength: 0.035,
      dissolve: false,
    });

    this.clayTrim = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.clayTrim,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
    });
    applyClayShader(this.clayTrim, this.shaderUniforms, {
      grainStrength: 0.028,
      aoStrength: 0.12,
      plasterStrength: 0.03,
      dissolve: true,
    });

    this.recessDark = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.recessDark,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
    });
    applyClayShader(this.recessDark, this.shaderUniforms, {
      grainStrength: 0.026,
      aoStrength: 0.1,
      plasterStrength: 0.022,
      dissolve: true,
    });

    this.windowGlow = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.recessDark,
      emissive: '#000000',
      emissiveIntensity: 0,
      roughness: 0.35,
      metalness: 0.05,
      flatShading: true,
    });
    applyClayShader(this.windowGlow, this.shaderUniforms, {
      grainStrength: 0.01,
      aoStrength: 0.04,
      plasterStrength: 0,
      specularScale: 0.6,
      dissolve: true,
    });

    this.metalWire = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.metalWire,
      roughness: 0.5,
      metalness: 0.42,
      flatShading: true,
    });
    applyClayShader(this.metalWire, this.shaderUniforms, {
      grainStrength: 0.02,
      aoStrength: 0.08,
      plasterStrength: 0.015,
      specularScale: 0.55,
      dissolve: true,
    });

    this.enemyLight = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.enemyLight,
      roughness: 0.9,
      metalness: 0.0,
      flatShading: true,
    });
    // Actors are never dissolved: an ally that flickers out of existence
    // halfway across the courtyard reads as a bug, not as a style.
    applyClayShader(this.enemyLight, this.shaderUniforms, {
      grainStrength: 0.024,
      aoStrength: 0.1,
      plasterStrength: 0.028,
      dissolve: false,
    });

    this.enemyDark = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.enemyDark,
      roughness: 0.85,
      metalness: 0.05,
      flatShading: true,
    });
    applyClayShader(this.enemyDark, this.shaderUniforms, {
      grainStrength: 0.024,
      aoStrength: 0.1,
      plasterStrength: 0.022,
      dissolve: false,
    });

    this.crateOrange = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.crateOrange,
      roughness: 0.78,
      metalness: 0.02,
      flatShading: true,
    });
    applyClayShader(this.crateOrange, this.shaderUniforms, {
      grainStrength: 0.022,
      aoStrength: 0.1,
      plasterStrength: 0.022,
      dissolve: false,
    });

    this.accent = new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.62,
      metalness: 0.06,
      flatShading: true,
    });
    applyClayShader(this.accent, this.shaderUniforms, {
      grainStrength: 0.02,
      aoStrength: 0.08,
      plasterStrength: 0.015,
      dissolve: false,
    });

    this.accentEmissive = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.6,
      roughness: 0.4,
      metalness: 0.1,
    });

    this.ghostPreview = new THREE.MeshStandardMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      roughness: 0.5,
      metalness: 0.05,
    });

    this.shadowBlob = new THREE.MeshBasicMaterial({
      color: 0x222526,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });

    this.lanternGlow = new THREE.MeshStandardMaterial({
      color: CLAY_COLORS.lanternHex,
      emissive: CLAY_COLORS.lanternHex,
      emissiveIntensity: 0,
      roughness: 0.4,
      metalness: 0.0,
      flatShading: true,
    });

    this.unsubscribeTime = onClayTimeOfDayChange((preset, time) => {
      this.applyTimeOfDay(preset, time);
    });
    this.applyTimeOfDay(getClayTimePreset(), getClayTimeOfDay());
  }

  /**
   * Points the dissolve at the player.
   *
   * @param feetY The height the player is standing at, not the height of
   *   their head: the dissolve aims a little above the feet so the floor
   *   stays closed under them.
   */
  setFocus(x: number, feetY: number, z: number): void {
    this.clayFocus.set(x, feetY + CLAY_FOCUS_HEIGHT, z);
  }

  /** Global multiplier of the dissolve; 0 turns it off. */
  setFadeStrength(strength: number): void {
    this.clayFadeStrength.value = strength;
  }

  /** Radius of the tube of geometry the dissolve may open, in metres. */
  setFadeRadius(radius: number): void {
    this.clayFadeRadius.value = radius;
  }

  /** Switches the library to one of the three times of day. */
  setTimeOfDay(time: ClayTimeOfDay): void {
    setClayTimeOfDay(time);
  }

  /** The current time of day. */
  getTimeOfDay(): ClayTimeOfDay {
    return getClayTimeOfDay();
  }

  /**
   * The engine's "Cozy Night" toggle. It is the night preset of the three
   * times of day, so the toggle and the preset can never disagree.
   */
  setDarkMode(dark: boolean): void {
    setClayTimeOfDay(dark ? 'night' : 'day');
  }

  setAccentColor(hex: string): void {
    this.accent.color.set(hex);
    this.accentEmissive.color.set(hex);
    this.accentEmissive.emissive.set(hex);
    this.ghostPreview.color.set(hex);
  }

  private applyTimeOfDay(preset: ClayTimePreset, time: ClayTimeOfDay): void {
    const palette = CLAY_PALETTES[time];
    this.darkModeUniform.value = time === 'night' ? 1 : 0;

    this.clayPrimary.color.set(palette.clayPrimary);
    this.claySecondary.color.set(palette.claySecondary);
    this.clayTrim.color.set(palette.clayTrim);
    this.recessDark.color.set(palette.recessDark);
    this.metalWire.color.set(palette.metalWire);
    this.enemyLight.color.set(palette.enemyLight);
    this.enemyDark.color.set(palette.enemyDark);

    this.windowGlow.color.set(palette.windowColor);
    this.windowGlow.emissive.set(palette.windowEmissive);
    this.windowGlow.emissiveIntensity = palette.windowIntensity;

    this.lanternGlow.emissiveIntensity = preset.glowEnergy * 1.4;
    this.accentEmissive.emissiveIntensity = palette.accentIntensity;
  }

  dispose(): void {
    this.unsubscribeTime();
    this.clayPrimary.dispose();
    this.claySecondary.dispose();
    this.clayTrim.dispose();
    this.recessDark.dispose();
    this.windowGlow.dispose();
    this.metalWire.dispose();
    this.enemyLight.dispose();
    this.enemyDark.dispose();
    this.crateOrange.dispose();
    this.accent.dispose();
    this.accentEmissive.dispose();
    this.ghostPreview.dispose();
    this.shadowBlob.dispose();
    this.lanternGlow.dispose();
  }
}
