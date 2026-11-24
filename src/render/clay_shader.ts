import * as THREE from 'three';

/**
 * The clay look, shared by the material library and the lighting rig.
 *
 * Two things live here:
 *
 *  - The GLSL every clay surface is patched with. It adds a matte plaster
 *    grain (two octaves of interpolated value noise), a contact occlusion
 *    close to the ground and a rim term that keeps the low-poly silhouette
 *    crisp. It also carries the screen-space ordered dither that dissolves
 *    whatever stands between the camera and the player.
 *
 *  - The three times of day. Both the rig and the library listen to the same
 *    table, so one call dresses the whole engine.
 */

/**
 * How far above the player's feet the dissolve aims. The reference shader
 * focuses on the player's chest; the extra height is what keeps the floor
 * from opening up under them.
 */
export const CLAY_FOCUS_HEIGHT = 0.5;

// ---------------------------------------------------------------------------
// Times of day
// ---------------------------------------------------------------------------

export type ClayTimeOfDay = 'day' | 'dusk' | 'night';

export interface ClayTimePreset {
  /** Human readable name, for the UI. */
  label: string;
  /** Background and fog haze. */
  haze: string;
  /** Colour of the infinite clay ground plane. */
  ground: string;
  /** Grid overlay background and line colours. */
  gridBg: string;
  gridLine: string;
  fogNear: number;
  fogFar: number;
  /** Hemisphere light: sky bounce and ground bounce. */
  ambientSky: string;
  ambientGround: string;
  ambientEnergy: number;
  /** Direction from the focus point towards the sun. */
  sunDir: readonly [number, number, number];
  /** How far the sun sits from the focus point, in metres. */
  sunDistance: number;
  sunColor: string;
  sunEnergy: number;
  /** Strength of the image based lighting. */
  environmentIntensity: number;
  /** Tone mapping exposure. */
  exposure: number;
  /** Emissive energy of the window panes and the lanterns; zero by day. */
  glowEnergy: number;
  /** Energy of the warm practical lights that ring the player. */
  lanternEnergy: number;
  /** Energy of the three large cozy lights that follow the focus. */
  cozyEnergy: number;
}

export const CLAY_TIME_PRESETS: Record<ClayTimeOfDay, ClayTimePreset> = {
  day: {
    label: 'Day',
    haze: '#E6E4DF',
    ground: '#E6E4DF',
    gridBg: '#E6E4DF',
    gridLine: '#D8D5CE',
    fogNear: 68,
    fogFar: 225,
    ambientSky: '#F2F4F8',
    ambientGround: '#C2BEB6',
    ambientEnergy: 0.68,
    sunDir: [-0.6, 1.25, 0.75],
    sunDistance: 68,
    sunColor: '#FFF8F0',
    sunEnergy: 1.72,
    environmentIntensity: 0.24,
    exposure: 1.1,
    glowEnergy: 0,
    lanternEnergy: 0,
    cozyEnergy: 0,
  },
  dusk: {
    label: 'Dusk',
    haze: '#D6B8A3',
    ground: '#CDBFB2',
    gridBg: '#CDBFB2',
    gridLine: '#BFAE9F',
    fogNear: 55,
    fogFar: 195,
    ambientSky: '#9E8FAD',
    ambientGround: '#6B5A52',
    ambientEnergy: 0.5,
    sunDir: [-0.95, 0.42, 0.55],
    sunDistance: 62,
    sunColor: '#FFB37A',
    sunEnergy: 1.25,
    environmentIntensity: 0.18,
    exposure: 1.05,
    glowEnergy: 1.1,
    lanternEnergy: 1.5,
    cozyEnergy: 3,
  },
  night: {
    label: 'Night',
    haze: '#181B22',
    ground: '#181B22',
    gridBg: '#181B22',
    gridLine: '#252933',
    fogNear: 50,
    fogFar: 185,
    ambientSky: '#4D5C8C',
    ambientGround: '#1F1C20',
    ambientEnergy: 0.72,
    sunDir: [0.45, 1.1, 0.7],
    sunDistance: 62,
    sunColor: '#9EB8FF',
    sunEnergy: 1.15,
    environmentIntensity: 0.16,
    exposure: 1.25,
    glowEnergy: 1.8,
    lanternEnergy: 1.8,
    cozyEnergy: 5,
  },
};

type TimeListener = (preset: ClayTimePreset, time: ClayTimeOfDay) => void;

const listeners = new Set<TimeListener>();
let currentTime: ClayTimeOfDay = 'day';

export function getClayTimeOfDay(): ClayTimeOfDay {
  return currentTime;
}

export function getClayTimePreset(): ClayTimePreset {
  return CLAY_TIME_PRESETS[currentTime];
}

/** Subscribes to time-of-day changes; the returned function unsubscribes. */
export function onClayTimeOfDayChange(cb: TimeListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Switches the whole engine to a time of day. Listeners are notified even
 * when the time did not change, so a caller can use this to force a re-apply.
 */
export function setClayTimeOfDay(time: ClayTimeOfDay): void {
  const next: ClayTimeOfDay = time in CLAY_TIME_PRESETS ? time : 'day';
  currentTime = next;
  const preset = CLAY_TIME_PRESETS[next];
  for (const cb of [...listeners]) cb(preset, next);
}

// ---------------------------------------------------------------------------
// Shared uniforms
// ---------------------------------------------------------------------------

export interface ClayShaderUniforms {
  /** 1 while the engine is in its cool night palette. */
  dark: { value: number };
  /** World space point the dissolve aims at. */
  focus: { value: THREE.Vector3 };
  /** Radius of the tube of geometry that may be dissolved, in metres. */
  fadeRadius: { value: number };
  /** Global multiplier of the dissolve; 0 disables it completely. */
  fadeStrength: { value: number };
  /** Radius of the sphere around the focus that is never dissolved. */
  keepRadius: { value: number };
}

export interface ClayShaderOptions {
  /** Amplitude of the fine hash grain. */
  grainStrength?: number;
  /** Strength of the contact occlusion near the ground. */
  aoStrength?: number;
  /** Amplitude of the plaster mottling. */
  plasterStrength?: number;
  /** Multiplier of the specular reflectance; the reference clay uses 0.25. */
  specularScale?: number;
  /** Whether this surface may be dissolved by the dither. */
  dissolve?: boolean;
}

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------

const CLAY_COMMON_GLSL = /* glsl */ `
uniform float uClayDark;
uniform vec3 uClayFocus;
uniform float uClayFadeRadius;
uniform float uClayFadeStrength;
uniform float uClayKeepRadius;
varying vec3 vClayWorldPos;
varying vec3 vClayWorldNormal;

float clayHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}

// Interpolated value noise. The plaster grain needs a smooth field, a plain
// hash would read as salt and pepper rather than as a hand worked surface.
float clayValueNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = clayHash( i );
  float n100 = clayHash( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = clayHash( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = clayHash( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = clayHash( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = clayHash( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = clayHash( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = clayHash( i + vec3( 1.0, 1.0, 1.0 ) );
  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );
  return mix( mix( nx00, nx10, f.y ), mix( nx01, nx11, f.y ), f.z );
}

// The 4x4 Bayer matrix of the reference shader, written without an array:
// fragment arrays cannot be indexed with a runtime value in GLSL ES 1.00.
// The matrix is the usual recursive one, {0,8,2,10, 12,4,14,6, 3,11,1,9, 15,7,13,5}.
float clayBayer2( vec2 p ) {
  vec2 q = floor( mod( p, 2.0 ) );
  float v = 0.0;
  v += step( 1.0, q.x ) * ( 1.0 - step( 0.5, q.y ) ) * 2.0;
  v += step( 1.0, q.x ) * step( 0.5, q.y );
  v += ( 1.0 - step( 1.0, q.x ) ) * step( 0.5, q.y ) * 3.0;
  return v;
}

float clayBayer4( vec2 p ) {
  vec2 q = floor( mod( p, 4.0 ) );
  return ( clayBayer2( q ) * 4.0 + clayBayer2( floor( q * 0.5 ) ) + 0.5 ) / 16.0;
}
`;

/**
 * How much of this fragment wants to be dissolved.
 *
 * Only geometry that is clearly between the camera and the focus, inside a
 * tube around the view ray and above the player's feet is affected, so the
 * floor never opens up and the city keeps its silhouette.
 */
const CLAY_FADE_GLSL = /* glsl */ `
float clayFadeFactor() {
  vec3 clayCam = cameraPosition;
  vec3 clayToFocus = uClayFocus - clayCam;
  float clayFocusDist = length( clayToFocus );
  vec3 clayRay = clayToFocus / max( clayFocusDist, 0.001 );
  vec3 clayRel = vClayWorldPos - clayCam;
  float clayAlong = dot( clayRel, clayRay );
  float clayPerp = length( clayRel - clayRay * clayAlong );

  float clayInFront = 1.0 - smoothstep( clayFocusDist - 1.6, clayFocusDist - 0.6, clayAlong );
  float clayInTube = 1.0 - smoothstep( uClayFadeRadius * 0.55, uClayFadeRadius, clayPerp );
  float clayAboveFeet = smoothstep( uClayFocus.y - 0.45, uClayFocus.y - 0.25, vClayWorldPos.y );

  // A sphere around the focus is never dissolved. The player, their vehicle
  // and their weapon all live inside it, so the dissolve can never eat the
  // thing it was supposed to protect.
  float clayKeep = smoothstep( uClayKeepRadius * 0.88, uClayKeepRadius, length( vClayWorldPos - uClayFocus ) );

  return clayInFront * clayInTube * clayAboveFeet * clayKeep * uClayFadeStrength;
}
`;

const CLAY_VERTEX_PARS = /* glsl */ `
varying vec3 vClayWorldPos;
varying vec3 vClayWorldNormal;
`;

const CLAY_VERTEX_BODY = /* glsl */ `
{
  vec4 clayWp = vec4( transformed, 1.0 );
  vec3 clayWn = objectNormal;
  #ifdef USE_INSTANCING
    clayWp = instanceMatrix * clayWp;
    clayWn = mat3( instanceMatrix ) * clayWn;
  #endif
  clayWp = modelMatrix * clayWp;
  clayWn = mat3( modelMatrix ) * clayWn;
  float wnLen = length( clayWn );
  vClayWorldPos = clayWp.xyz;
  vClayWorldNormal = wnLen > 0.0001 ? clayWn / wnLen : vec3( 0.0, 1.0, 0.0 );
}
`;

/**
 * Patches a MeshStandardMaterial into the clay look.
 *
 * The patch keeps the three.js lighting model intact and only adds to it:
 * the plaster grain and the contact occlusion change the albedo, the
 * specular scale keeps the surface matte, and the dissolve punches holes in
 * whatever hides the player.
 */
export function applyClayShader(
  mat: THREE.MeshStandardMaterial,
  uniforms: ClayShaderUniforms,
  options: ClayShaderOptions = {},
): void {
  const grain = options.grainStrength ?? 0.032;
  const ao = options.aoStrength ?? 0.14;
  const plaster = options.plasterStrength ?? 0.05;
  const specular = options.specularScale ?? 0.25;
  const dissolve = options.dissolve ?? true;

  mat.customProgramCacheKey = () =>
    `clay_std_v3_${grain}_${ao}_${plaster}_${specular}_${dissolve ? 1 : 0}`;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uClayDark = uniforms.dark;
    // three.js uploads the { value } wrapper for every uniform, so the focus
    // vector is handed over wrapped but kept by reference: mutating the
    // vector in place is what makes the dissolve follow the player.
    shader.uniforms.uClayFocus = uniforms.focus;
    shader.uniforms.uClayFadeRadius = uniforms.fadeRadius;
    shader.uniforms.uClayFadeStrength = uniforms.fadeStrength;
    shader.uniforms.uClayKeepRadius = uniforms.keepRadius;
    mat.userData.clayShader = shader;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CLAY_VERTEX_PARS}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${CLAY_VERTEX_BODY}`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CLAY_COMMON_GLSL}\n${CLAY_FADE_GLSL}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        ${
          dissolve
            ? `if ( uClayFadeStrength > 0.0 && uClayFocus.y > -500.0 ) {
          if ( clayFadeFactor() > clayBayer4( gl_FragCoord.xy ) ) discard;
        }`
            : ''
        }`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `{
          // Two octaves of value noise give the plaster its grain: the broad
          // one mottles the big walls, the tight one keeps close up surfaces
          // from looking like flat paint.
          float clayPlaster = 1.0;
          if ( ${plaster.toFixed(4)} > 0.0 ) {
            float clayNoise = clayValueNoise( vClayWorldPos * 1.7 ) * 0.74 + clayValueNoise( vClayWorldPos * 7.5 ) * 0.26;
            clayPlaster = 1.0 + ( clayNoise - 0.5 ) * ${plaster.toFixed(4)} * 2.0;
          }
          float clayMicro = ( clayHash( floor( vClayWorldPos * 14.0 ) ) - 0.5 ) * ${grain.toFixed(4)};

          // Contact AO near the ground and gentle architectural elevation separation
          float groundAo = mix( 1.0 - ${ao.toFixed(3)}, 1.0, smoothstep( 0.0, 0.95, vClayWorldPos.y ) );
          float upDot = clamp( abs( vClayWorldNormal.y ), 0.0, 1.0 );
          float faceLift = mix( 0.955, 1.035, upDot );

          // Silhouette edge contrast, safe after normal_fragment_begin
          float viewLen = length( vViewPosition );
          vec3 clayViewDir = viewLen > 0.0001 ? vViewPosition / viewLen : vec3( 0.0, 0.0, 1.0 );
          float fresnelEdge = pow( 1.0 - clamp( abs( dot( clayViewDir, nonPerturbedNormal ) ), 0.0, 1.0 ), 2.6 );
          float edgeShade = mix( 1.0, uClayDark > 0.5 ? 1.12 : 0.94, fresnelEdge * 0.65 );

          diffuseColor.rgb = clamp( diffuseColor.rgb * clayPlaster * groundAo * faceLift * edgeShade + clayMicro, 0.02, 1.0 );
        }
        #include <lights_physical_fragment>
        {
          // Matte plaster: a quarter of the usual reflectance keeps a faint
          // sheen on the rounded edges without turning them shiny.
          material.specularColor *= ${specular.toFixed(3)};
          material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, metalnessFactor );
        }`,
      );
  };
}
