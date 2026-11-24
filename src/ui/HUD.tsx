import { FolderOpen, Gamepad2, HelpCircle, Moon, Music, Sun, VolumeX, Wifi } from 'lucide-react';
import type { CameraMode, GameModeManifest, RtsBuildingKind, TileDefinition } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import { Minimap } from './Minimap.tsx';

export interface ObjectiveScreenPos {
  label: string;
  distanceMeters: number;
  x: number;
  y: number;
  visible: boolean;
}

interface HUDProps {
  world: WorldState;
  manifest: GameModeManifest;
  fps: number;
  cameraMode: CameraMode;
  cameraYaw: number;
  accentColor: string;
  tickVersion: number;
  darkMode: boolean;
  musicOn: boolean;
  gamepadConnected: boolean;
  lanRoomCode?: string | null;
  lanPeerCount?: number;
  objectiveScreen: ObjectiveScreenPos | null;
  creativeTiles: TileDefinition[];
  selectedTileId: string;
  creativeRotY: number;
  onSelectCreativeTile: (id: string) => void;
  onRotateCreativeTile: () => void;
  onCycleCamera: () => void;
  onToggleDarkMode: () => void;
  onToggleMusic: () => void;
  onOpenPause: () => void;
  onOpenEditor: () => void;
  onOpenMaps: () => void;
  onOpenLan: () => void;
  onOpenSettings: (tab?: 'guide' | 'controller' | 'about') => void;
  onRestart: () => void;
  onRtsTrain: (kind: 'worker' | 'soldier' | 'tank') => void;
  onRtsBuild: (kind: RtsBuildingKind) => void;
  onRtsSelectAll: () => void;
  onRtsAttackMove: () => void;
  onToggleOpenWorld: () => void;
  onSaveCreative: () => void;
  onTouchStick: (x: number, z: number) => void;
  onTouchAction: (action: string, down: boolean) => void;
  onSelectWeapon?: (slotIndex: number) => void;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec * 100) % 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function HUD({
  world,
  manifest,
  fps,
  cameraMode,
  cameraYaw,
  accentColor,
  tickVersion,
  darkMode,
  musicOn,
  gamepadConnected,
  lanRoomCode,
  lanPeerCount = 0,
  objectiveScreen,
  creativeTiles,
  selectedTileId,
  creativeRotY,
  onSelectCreativeTile,
  onRotateCreativeTile,
  onCycleCamera,
  onToggleDarkMode,
  onToggleMusic,
  onOpenPause,
  onOpenEditor,
  onOpenMaps,
  onOpenLan,
  onOpenSettings,
  onRestart,
  onRtsTrain,
  onRtsBuild,
  onRtsSelectAll,
  onRtsAttackMove,
  onToggleOpenWorld,
  onSaveCreative,
  onTouchStick,
  onTouchAction,
  onSelectWeapon,
}: HUDProps) {
  const has = (w: string) => manifest.hudWidgets.includes(w as never);
  const player = world.getPlayerActor();
  const hud = world.hud;
  const activeGearId =
    player && player.gearIds.length > 0
      ? player.gearIds[player.activeGearIndex % player.gearIds.length]
      : null;
  const activeGearDef = activeGearId ? world.registry.getGear(activeGearId) : undefined;
  const isScopedSniper =
    activeGearId === 'sniper' &&
    (player?.adsBlend ?? 0) > 0.72 &&
    (cameraMode === 'first_person' || cameraMode === 'third_person');
  const spreadGapPx = Math.round(5 + Math.min(28, (hud.crosshairSpread ?? 0.025) * 420));
  const hitActive = (hud.hitmarkerTimer ?? 0) > 0;
  const hitColor = hud.hitmarkerCrit ? '#F59E0B' : accentColor;
  const dmgActive = (hud.damageIndicatorTimer ?? 0) > 0 && hud.damageDirAngle !== undefined;
  const dmgDeg = dmgActive ? -((hud.damageDirAngle! - cameraYaw) * (180 / Math.PI)) : 0;

  const camLabels: Record<CameraMode, string> = {
    overview: 'Overview',
    isometric: 'Isometric',
    third_person: '3rd Person',
    first_person: '1st Person',
  };

  const rtsBuildings: { kind: RtsBuildingKind; label: string; cost: number }[] = [
    { kind: 'supply_center', label: 'Supply', cost: 120 },
    { kind: 'barracks', label: 'Barracks', cost: 140 },
    { kind: 'war_factory', label: 'Factory', cost: 220 },
    { kind: 'turret', label: 'Turret', cost: 90 },
  ];

  const cardSurface =
    'rounded-[10px] border border-[#222526]/10 bg-[#F8F7F4]/94 text-[#222526] shadow-sm dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]/94 dark:text-[#EAE8E3]';
  const btnSurface =
    'rounded-lg border border-[#222526]/12 bg-[#F8F7F4]/92 px-2.5 py-1 text-xs font-medium text-[#222526] transition hover:bg-white dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]/92 dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D] whitespace-nowrap shrink-0';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none">
      {/* Top-Left Debug Line + Quick Bar */}
      <div className="pointer-events-auto absolute top-3.5 left-4 flex flex-col gap-1.5">
        <div className="font-mono-num flex items-center gap-2 text-[12px] font-medium tracking-tight text-[#3A3D3E] dark:text-[#C5C9D3]">
          <span>
            {manifest.name} · {world.placeName} #{world.seed} · {fps} fps
          </span>
          {gamepadConnected && (
            <span
              title="Gamepad connected"
              className="inline-flex items-center gap-1 rounded bg-[#222526]/10 px-1.5 py-0.5 text-[10px] font-semibold dark:bg-[#EAE8E3]/12"
            >
              <Gamepad2 className="h-3 w-3" /> Pad
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={onOpenPause} className={btnSurface}>
            Menu
          </button>
          <button onClick={onCycleCamera} className={btnSurface}>
            Cam: {camLabels[cameraMode]} (V)
          </button>
          <button onClick={onOpenEditor} className={btnSurface}>
            Editor
          </button>
          <button
            onClick={onToggleDarkMode}
            title="Toggle Day / Cozy Night Mode"
            className={`${btnSurface} inline-flex items-center gap-1`}
          >
            {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5" />}
            {darkMode ? 'Day' : 'Cozy Night'}
          </button>
          <button
            onClick={onToggleMusic}
            title="Toggle Chill Lo-Fi Music"
            className={`${btnSurface} inline-flex items-center gap-1`}
          >
            {musicOn ? <Music className="h-3.5 w-3.5" style={{ color: accentColor }} /> : <VolumeX className="h-3.5 w-3.5 opacity-65" />}
            {musicOn ? 'Lo-Fi On' : 'Lo-Fi'}
          </button>
          <button
            onClick={onOpenMaps}
            title="Save & Load Maps"
            className={`${btnSurface} inline-flex items-center gap-1`}
          >
            <FolderOpen className="h-3.5 w-3.5" /> Maps
          </button>
          <button
            onClick={onOpenLan}
            title="LAN Multiplayer"
            style={lanRoomCode ? { borderColor: accentColor } : undefined}
            className={`${btnSurface} inline-flex items-center gap-1`}
          >
            <Wifi className="h-3.5 w-3.5" style={lanRoomCode ? { color: accentColor } : undefined} />
            {lanRoomCode ? `LAN ${lanRoomCode} (${lanPeerCount})` : 'LAN'}
          </button>
          <button
            onClick={() => onOpenSettings('guide')}
            title="Controls, Controller Settings & About"
            className={`${btnSurface} inline-flex items-center gap-1`}
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Top-Center Timer / Score Card */}
      {(has('timer') || has('scoreboard')) && (
        <div className={`absolute top-3.5 left-1/2 -translate-x-1/2 px-5 py-2 text-center ${cardSurface}`}>
          {has('scoreboard') ? (
            <div className="flex items-center gap-4">
              <div className="text-right">
                <div className="text-[11px] font-medium text-[#686661] dark:text-[#A1A6B3]">Blue</div>
                <div className="font-mono-num text-xl font-bold" style={{ color: accentColor }}>
                  {hud.scoreBlue ?? 0}
                </div>
              </div>
              {has('timer') && (
                <div className="font-mono-num text-lg font-bold">
                  {formatTimer(hud.timerSeconds ?? 0)}
                </div>
              )}
              <div className="text-left">
                <div className="text-[11px] font-medium text-[#686661] dark:text-[#A1A6B3]">Red</div>
                <div className="font-mono-num text-xl font-bold text-[#4D4C48] dark:text-[#D5CFC6]">
                  {hud.scoreRed ?? 0}
                </div>
              </div>
            </div>
          ) : (
            <div>
              <div className="font-mono-num text-[22px] leading-tight font-bold">
                {formatTimer(hud.timerSeconds ?? 0)}
              </div>
              <div className="font-mono-num text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                best {hud.bestTimeSeconds != null ? formatTimer(hud.bestTimeSeconds) : '--:--.--'}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Top-Right Circular Minimap */}
      {has('minimap') && (
        <div className="absolute top-3.5 right-4">
          <Minimap
            world={world}
            accentColor={accentColor}
            cameraYaw={cameraYaw}
            tickVersion={tickVersion}
            darkMode={darkMode}
          />
        </div>
      )}

      {/* World-space Objective Marker */}
      {has('objective_marker') && objectiveScreen && objectiveScreen.visible && (
        <div
          className="absolute -translate-x-1/2 -translate-y-full text-center"
          style={{ left: objectiveScreen.x, top: objectiveScreen.y }}
        >
          <div className="mx-auto flex flex-col items-center">
            <svg width="16" height="20" viewBox="0 0 16 20">
              <polygon points="8,0 16,20 0,20" fill={accentColor} />
            </svg>
            <span className="font-mono-num mt-0.5 text-[11px] font-semibold text-[#222526] dark:text-[#EAE8E3]">
              {objectiveScreen.distanceMeters} m
            </span>
          </div>
        </div>
      )}

      {/* Sniper ADS Scope Reticle Overlay */}
      {has('crosshair') && isScopedSniper && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
          <div className="relative h-72 w-72 rounded-full border-2 border-[#222526]/70 shadow-[0_0_0_200vmax_rgba(16,18,24,0.68)] dark:border-[#EAE8E3]/70">
            <div className="absolute top-1/2 left-0 h-px w-full bg-[#222526]/55 dark:bg-[#EAE8E3]/55" />
            <div className="absolute top-0 left-1/2 h-full w-px bg-[#222526]/55 dark:bg-[#EAE8E3]/55" />
          </div>
        </div>
      )}

      {/* Dynamic Tactical Crosshair + Hitmarker X */}
      {has('crosshair') && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="relative h-0 w-0">
            <span
              className="absolute -left-[1px] w-[2px] h-2 bg-[#222526]/80 dark:bg-[#EAE8E3]/85"
              style={{ bottom: `${spreadGapPx}px` }}
            />
            <span
              className="absolute -left-[1px] w-[2px] h-2 bg-[#222526]/80 dark:bg-[#EAE8E3]/85"
              style={{ top: `${spreadGapPx}px` }}
            />
            <span
              className="absolute -top-[1px] h-[2px] w-2 bg-[#222526]/80 dark:bg-[#EAE8E3]/85"
              style={{ right: `${spreadGapPx}px` }}
            />
            <span
              className="absolute -top-[1px] h-[2px] w-2 bg-[#222526]/80 dark:bg-[#EAE8E3]/85"
              style={{ left: `${spreadGapPx}px` }}
            />
            <span
              className="absolute -top-[1.5px] -left-[1.5px] h-[3px] w-[3px] rounded-full"
              style={{ backgroundColor: (player?.adsBlend ?? 0) > 0.25 ? accentColor : '#222526' }}
            />

            {hitActive && (
              <svg
                width="26"
                height="26"
                viewBox="0 0 26 26"
                className="absolute -top-[13px] -left-[13px]"
              >
                <line x1="4" y1="4" x2="9" y2="9" stroke={hitColor} strokeWidth="2.2" strokeLinecap="round" />
                <line x1="22" y1="4" x2="17" y2="9" stroke={hitColor} strokeWidth="2.2" strokeLinecap="round" />
                <line x1="4" y1="22" x2="9" y2="17" stroke={hitColor} strokeWidth="2.2" strokeLinecap="round" />
                <line x1="22" y1="22" x2="17" y2="17" stroke={hitColor} strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            )}
          </div>
        </div>
      )}

      {/* Directional Damage Indicator Arc */}
      {dmgActive && (
        <div
          className="pointer-events-none absolute top-1/2 left-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2"
          style={{
            transform: `translate(-50%, -50%) rotate(${dmgDeg}deg)`,
            opacity: Math.min(1, (hud.damageIndicatorTimer ?? 0) * 1.6),
          }}
        >
          <div className="mx-auto h-3 w-12 rounded bg-red-500/85 shadow-sm" />
        </div>
      )}

      {/* Kill-Feed Elimination Toast */}
      {hud.killFeedTimer && hud.killFeedTimer > 0 && hud.killFeedText && (
        <div
          style={{ borderColor: accentColor }}
          className="pointer-events-none absolute top-24 left-1/2 -translate-x-1/2 rounded-lg border bg-[#222526]/90 px-3 py-1 text-[11px] font-bold tracking-wider text-white shadow-sm"
        >
          {hud.killFeedText}
        </div>
      )}

      {/* Mode Status Banner */}
      {hud.statusBanner ? (
        <div
          className={`pointer-events-auto absolute top-24 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1.5 px-6 py-3 text-center shadow-md ${cardSurface}`}
        >
          <div className="text-base font-bold">{hud.statusBanner}</div>
          {hud.subStatus && (
            <div className="text-xs text-[#686661] dark:text-[#A1A6B3]">{hud.subStatus}</div>
          )}
          <button
            onClick={onRestart}
            style={{ backgroundColor: accentColor }}
            className="mt-1 rounded-lg px-3.5 py-1 text-xs font-semibold text-white transition hover:opacity-90"
          >
            Play Again
          </button>
        </div>
      ) : (
        hud.subStatus && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 rounded-lg border border-[#222526]/8 bg-[#F8F7F4]/86 px-3.5 py-1 text-[11px] font-medium text-[#52504C] dark:border-[#EAE8E3]/12 dark:bg-[#1F232D]/88 dark:text-[#C5C9D3]">
            {hud.subStatus}
          </div>
        )
      )}

      {/* Mode-specific Bottom Telemetry Strip */}
      <div className="pointer-events-auto absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-wrap items-center justify-center gap-2">
        {has('health') && player && (
          <div className={`px-3.5 py-2 ${cardSurface}`}>
            <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">HP </span>
            <span className="font-mono-num text-sm font-bold">
              {Math.max(0, Math.round(player.health))}/{player.maxHealth}
            </span>
          </div>
        )}

        {has('ammo') && player && player.gearIds.length > 0 && (
          <div className={`flex items-center gap-2 px-3 py-1.5 ${cardSurface}`}>
            {player.gearIds.length > 1 && (
              <div className="flex items-center gap-1">
                {player.gearIds.map((gId, idx) => {
                  const g = world.registry.getGear(gId);
                  const active = idx === player.activeGearIndex % player.gearIds.length;
                  const shortLabel =
                    gId === 'ak_rifle'
                      ? 'AK'
                      : gId === 'shotgun'
                        ? 'SG'
                        : gId === 'sniper'
                          ? 'SNP'
                          : gId === 'pistol'
                            ? 'PST'
                            : gId === 'grenade'
                              ? 'GRN'
                              : g?.name ?? gId;
                  return (
                    <button
                      key={`${gId}_${idx}`}
                      onClick={() => onSelectWeapon?.(idx)}
                      style={active ? { backgroundColor: accentColor, color: '#FFFFFF' } : undefined}
                      className={`rounded px-1.5 py-0.5 text-[11px] font-semibold transition ${
                        active
                          ? ''
                          : 'bg-[#222526]/8 text-[#52504C] hover:bg-[#222526]/15 dark:bg-[#EAE8E3]/10 dark:text-[#C5C9D3]'
                      }`}
                    >
                      {idx + 1} {shortLabel}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex flex-col">
              <div className="flex items-baseline gap-1.5">
                <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">
                  {activeGearDef?.name ?? 'Gear'}
                </span>
                <span className="font-mono-num text-sm font-bold">
                  {player.reloadingTimer > 0
                    ? 'Reloading'
                    : activeGearDef?.behaviour === 'melee'
                      ? 'Ready'
                      : `${player.ammoInMag}/${activeGearDef?.magSize ?? player.ammoInMag}`}
                </span>
              </div>
              {player.reloadingTimer > 0 && activeGearDef && activeGearDef.reloadTime > 0 && (
                <div className="mt-0.5 h-1 w-full overflow-hidden rounded bg-[#222526]/15 dark:bg-[#EAE8E3]/15">
                  <div
                    className="h-full transition-all"
                    style={{
                      width: `${Math.max(5, Math.min(100, (1 - player.reloadingTimer / activeGearDef.reloadTime) * 100))}%`,
                      backgroundColor: accentColor,
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {has('wave_counter') && (
          <div className={`px-3.5 py-2 ${cardSurface}`}>
            <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">Wave </span>
            <span className="font-mono-num text-sm font-bold">
              {hud.waveNumber ?? 1}
              {hud.totalWaves ? `/${hud.totalWaves}` : ''}
            </span>
          </div>
        )}

        {has('resources') && (
          <div className={`flex items-center gap-3 px-3.5 py-2 ${cardSurface}`}>
            <div>
              <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">Supply </span>
              <span className="font-mono-num text-sm font-bold" style={{ color: accentColor }}>
                ${hud.resources ?? 0}
              </span>
            </div>
            {hud.baseHealth !== undefined && (
              <span className="font-mono-num text-xs">Base {hud.baseHealth}</span>
            )}
            {hud.blueHqHp !== undefined && (
              <span className="font-mono-num text-xs">
                HQ {Math.max(0, Math.round(hud.blueHqHp))} · Enemy HQ {Math.max(0, Math.round(hud.enemyHqHp ?? 0))}
              </span>
            )}
          </div>
        )}

        {has('wanted_level') && (
          <div className={`px-3.5 py-2 ${cardSurface}`}>
            <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">Wanted </span>
            <span className="font-mono-num text-sm font-bold text-[#E86F3A]">
              {'★'.repeat(hud.wantedLevel ?? 1)}
            </span>
          </div>
        )}

        {has('lap_counter') && (
          <div className={`flex items-center gap-3 px-3.5 py-2 ${cardSurface}`}>
            <span className="font-mono-num text-sm font-bold">
              Lap {hud.lap ?? 1}/{hud.totalLaps ?? 3}
            </span>
            <span className="font-mono-num text-xs text-[#686661] dark:text-[#A1A6B3]">
              Pos {hud.positionRank ?? 1}/{hud.totalRacers ?? 4}
            </span>
            <span className="font-mono-num text-xs" style={{ color: accentColor }}>
              Boost {hud.boostPct ?? 100}%
            </span>
          </div>
        )}

        {has('moves_bar') && (
          <div className={`px-3 py-1.5 text-xs text-[#686661] dark:text-[#A1A6B3] ${cardSurface}`}>
            Moves: Z Flip · X Roll · G Air Dash · C Slide · Space×2 Double Jump / Wall-Kick · Q/E Cam
          </div>
        )}

        {has('rts_panel') && (
          <div className={`flex max-w-[94vw] flex-wrap items-center justify-center gap-1.5 p-1.5 ${cardSurface}`}>
            <span className="px-2 text-xs text-[#686661] dark:text-[#A1A6B3]">
              Sel: {hud.selectedCount ?? 0}
            </span>

            {rtsBuildings.map((b) => {
              const activeBuild = hud.rtsBuildKind === b.kind;
              const canAfford = (hud.resources ?? 0) >= b.cost;
              return (
                <button
                  key={b.kind}
                  onClick={() => onRtsBuild(b.kind)}
                  disabled={!canAfford && !activeBuild}
                  style={activeBuild ? { backgroundColor: accentColor, color: '#FFFFFF' } : undefined}
                  className={`rounded-lg px-2 py-1 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                    activeBuild
                      ? ''
                      : canAfford
                        ? 'bg-[#E6E4DF] text-[#222526] hover:bg-[#D7D4CD] dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]'
                        : 'bg-[#E6E4DF]/50 text-[#686661] opacity-55 dark:bg-[#2A2F3D]/50 dark:text-[#A1A6B3]'
                  }`}
                >
                  Build {b.label} ({b.cost})
                </button>
              );
            })}

            <div className="mx-0.5 h-4 w-px bg-[#222526]/15 dark:bg-[#EAE8E3]/15" />

            <button
              onClick={() => onRtsTrain('worker')}
              disabled={(hud.resources ?? 0) < 50}
              className="rounded-lg bg-[#222526] px-2.5 py-1 text-xs font-medium text-white disabled:opacity-45 dark:bg-[#353B4C] whitespace-nowrap shrink-0"
            >
              +Worker (50)
            </button>
            <button
              onClick={() => onRtsTrain('soldier')}
              disabled={(hud.resources ?? 0) < 75}
              style={{ backgroundColor: accentColor }}
              className="rounded-lg px-2.5 py-1 text-xs font-medium text-white disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              +Soldier (75)
            </button>
            <button
              onClick={() => onRtsTrain('tank')}
              disabled={!hud.hasWarFactory || (hud.resources ?? 0) < 180}
              title={hud.hasWarFactory ? 'Build Heavy Clay Tank' : 'Build War Factory first'}
              style={hud.hasWarFactory ? { backgroundColor: '#D96B27' } : undefined}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                hud.hasWarFactory
                  ? 'text-white disabled:opacity-45'
                  : 'bg-[#E6E4DF] text-[#686661] opacity-55 dark:bg-[#2A2F3D] dark:text-[#A1A6B3]'
              }`}
            >
              +Tank (180)
            </button>

            <div className="mx-0.5 h-4 w-px bg-[#222526]/15 dark:bg-[#EAE8E3]/15" />

            <button
              onClick={onRtsSelectAll}
              className="rounded-lg bg-[#E6E4DF] px-2.5 py-1 text-xs font-medium text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3] whitespace-nowrap shrink-0"
            >
              Select All
            </button>
            <button
              onClick={onRtsAttackMove}
              className="rounded-lg bg-[#222526] px-2.5 py-1 text-xs font-medium text-white dark:bg-[#3E4558] whitespace-nowrap shrink-0"
            >
              Attack HQ
            </button>
          </div>
        )}

        {has('build_palette') && (
          <div className={`flex max-w-[92vw] items-center gap-1 overflow-x-auto p-1.5 ${cardSurface}`}>
            {creativeTiles.map((tile) => {
              const active = tile.id === selectedTileId;
              return (
                <button
                  key={tile.id}
                  onClick={() => onSelectCreativeTile(tile.id)}
                  style={active ? { backgroundColor: accentColor, color: '#FFFFFF' } : undefined}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                    active ? '' : 'text-[#222526] hover:bg-[#E6E4DF] dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D]'
                  }`}
                >
                  {tile.name}
                </button>
              );
            })}
            <div className="mx-1 h-4 w-px bg-[#222526]/15 dark:bg-[#EAE8E3]/15" />
            <button
              onClick={onRotateCreativeTile}
              className="rounded-lg bg-[#E6E4DF] px-2.5 py-1.5 text-xs font-medium text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3] whitespace-nowrap shrink-0"
            >
              Rot {creativeRotY * 90}° (R)
            </button>
            <button
              onClick={onToggleOpenWorld}
              className="rounded-lg bg-[#E6E4DF] px-2.5 py-1.5 text-xs font-medium text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3] whitespace-nowrap shrink-0"
            >
              {world.grid.openWorld ? 'Open World' : 'Bounded'}
            </button>
            <button
              onClick={onSaveCreative}
              style={{ backgroundColor: accentColor }}
              className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
            >
              Save JSON
            </button>
          </div>
        )}
      </div>

      {/* Touch Virtual Controls (visible on touch / narrow viewports) */}
      <div className="pointer-events-auto absolute bottom-5 left-4 flex gap-1 md:hidden">
        <button
          onPointerDown={() => onTouchStick(-1, 0)}
          onPointerUp={() => onTouchStick(0, 0)}
          className="h-11 w-11 rounded-lg bg-[#F8F7F4]/90 text-xs font-bold text-[#222526] dark:bg-[#1F232D]/90 dark:text-[#EAE8E3]"
        >
          ◀
        </button>
        <div className="flex flex-col gap-1">
          <button
            onPointerDown={() => onTouchStick(0, -1)}
            onPointerUp={() => onTouchStick(0, 0)}
            className="h-11 w-11 rounded-lg bg-[#F8F7F4]/90 text-xs font-bold text-[#222526] dark:bg-[#1F232D]/90 dark:text-[#EAE8E3]"
          >
            ▲
          </button>
          <button
            onPointerDown={() => onTouchStick(0, 1)}
            onPointerUp={() => onTouchStick(0, 0)}
            className="h-11 w-11 rounded-lg bg-[#F8F7F4]/90 text-xs font-bold text-[#222526] dark:bg-[#1F232D]/90 dark:text-[#EAE8E3]"
          >
            ▼
          </button>
        </div>
        <button
          onPointerDown={() => onTouchStick(1, 0)}
          onPointerUp={() => onTouchStick(0, 0)}
          className="h-11 w-11 rounded-lg bg-[#F8F7F4]/90 text-xs font-bold text-[#222526] dark:bg-[#1F232D]/90 dark:text-[#EAE8E3]"
        >
          ▶
        </button>
      </div>
      <div className="pointer-events-auto absolute right-4 bottom-5 flex gap-2 md:hidden">
        <button
          onPointerDown={() => onTouchAction('jump', true)}
          onPointerUp={() => onTouchAction('jump', false)}
          className="h-11 rounded-lg bg-[#222526] px-4 text-xs font-semibold text-white dark:bg-[#353B4C]"
        >
          Jump
        </button>
        <button
          onPointerDown={() => onTouchAction('fire', true)}
          onPointerUp={() => onTouchAction('fire', false)}
          style={{ backgroundColor: accentColor }}
          className="h-11 rounded-lg px-4 text-xs font-semibold text-white"
        >
          Action
        </button>
      </div>
    </div>
  );
}
