import { Gamepad2, Info, Keyboard, RotateCcw, Sliders, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { audioBuses } from '../audio/audio_buses.ts';
import type { GamepadSnapshot, InputManager, InputSettings } from '../input/input_manager.ts';

export type SettingsTab = 'guide' | 'controller' | 'audio' | 'about';

interface SettingsGuideModalProps {
  initialTab?: SettingsTab;
  inputManager: InputManager;
  accentColor: string;
  onClose: () => void;
}

const REBINDABLE_ACTIONS: Array<{ action: string; label: string }> = [
  { action: 'moveForward', label: 'Move Forward' },
  { action: 'moveBackward', label: 'Move Backward' },
  { action: 'moveLeft', label: 'Strafe / Move Left' },
  { action: 'moveRight', label: 'Strafe / Move Right' },
  { action: 'jump', label: 'Jump / Double Jump / Wall-Kick' },
  { action: 'sprint', label: 'Sprint / Boost' },
  { action: 'crouch', label: 'Crouch / Slide' },
  { action: 'move1', label: 'Move 1 (Flip / Vault)' },
  { action: 'move2', label: 'Move 2 (Roll)' },
  { action: 'move3', label: 'Move 3 (Clay Air Dash)' },
  { action: 'cameraRotateLeft', label: 'Rotate Camera Left' },
  { action: 'cameraRotateRight', label: 'Rotate Camera Right' },
  { action: 'cameraCycle', label: 'Cycle Camera Mode' },
  { action: 'reload', label: 'Reload / Rotate Tile' },
  { action: 'interact', label: 'Interact / Enter Vehicle' },
  { action: 'drift', label: 'Drift' },
  { action: 'attackMove', label: 'Attack-Move' },
  { action: 'stop', label: 'Stop' },
  { action: 'holdPosition', label: 'Hold Position' },
  { action: 'guard', label: 'Guard' },
  { action: 'centreSelection', label: 'Centre On Selection' },
  { action: 'selectAll', label: 'Select All' },
  { action: 'destroySelection', label: 'Destroy Selection' },
  { action: 'upgrade', label: 'Upgrade Tower' },
  { action: 'startWave', label: 'Start Wave' },
  { action: 'panForward', label: 'Pan Camera Forward' },
  { action: 'panBackward', label: 'Pan Camera Backward' },
  { action: 'panLeft', label: 'Pan Camera Left' },
  { action: 'panRight', label: 'Pan Camera Right' },
];

export function SettingsGuideModal({
  initialTab = 'guide',
  inputManager,
  accentColor,
  onClose,
}: SettingsGuideModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [settings, setSettings] = useState<InputSettings>(() => inputManager.getSettings());
  const [bindings, setBindings] = useState<Record<string, string>>(() => inputManager.getBindings());
  const [listeningAction, setListeningAction] = useState<string | null>(null);
  const [padSnap, setPadSnap] = useState<GamepadSnapshot>(() => inputManager.getGamepadSnapshot());

  useEffect(() => {
    if (tab !== 'controller') return;
    let rafId = 0;
    const poll = () => {
      setPadSnap(inputManager.getGamepadSnapshot());
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, [tab, inputManager]);

  useEffect(() => {
    if (!listeningAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setListeningAction(null);
        return;
      }
      inputManager.rebindAction(listeningAction, e.code);
      setBindings(inputManager.getBindings());
      setListeningAction(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [listeningAction, inputManager]);

  const updateSetting = (patch: Partial<InputSettings>) => {
    const next = inputManager.updateSettings(patch);
    setSettings(next);
  };

  const handleReset = () => {
    inputManager.resetDefaults();
    setSettings(inputManager.getSettings());
    setBindings(inputManager.getBindings());
    setListeningAction(null);
  };

  const tabBtn = (id: SettingsTab, label: string, Icon: typeof Keyboard) => {
    const active = tab === id;
    return (
      <button
        onClick={() => setTab(id)}
        style={active ? { backgroundColor: accentColor, color: '#FFFFFF' } : undefined}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
          active
            ? ''
            : 'bg-[#E6E4DF]/70 text-[#222526] hover:bg-[#E6E4DF] dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]'
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
        {label}
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#222526]/45 p-4 dark:bg-black/65">
      <div className="flex max-h-[88vh] w-full max-w-[820px] flex-col overflow-hidden rounded-[14px] border border-[#222526]/12 bg-[#F8F7F4] text-[#222526] shadow-2xl dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222526]/10 px-6 py-4 dark:border-[#EAE8E3]/12">
          <div className="flex flex-wrap items-center gap-2">
            {tabBtn('guide', 'Control Guide', Keyboard)}
            {tabBtn('controller', 'Controller & Input Settings', Sliders)}
            {tabBtn('audio', 'Audio', Volume2)}
            {tabBtn('about', 'About & License', Info)}
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#686661] hover:bg-[#E6E4DF] dark:text-[#A1A6B3] dark:hover:bg-[#2A2F3D]"
          >
            <X className="h-4 w-4" /> Close
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'guide' && (
            <div className="flex flex-col gap-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                  <h3 className="text-sm font-bold">Character Movement & Parkour</h3>
                  <ul className="mt-2.5 space-y-1.5 text-xs text-[#4A4945] dark:text-[#C5C9D3]">
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">WASD / Arrows</span> — Camera-relative move
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">Space (Tap / Hold)</span> — Variable Jump + Ledge Mantle
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">Space in Mid-Air</span> — Air Double Jump or Wall-Kick off nearby walls
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">Shift + C</span> — Sprint & Clay Slide under arches
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">Z / X / G</span> — Front Flip · Roll · Clay Air Dash
                    </li>
                  </ul>
                </div>

                <div className="rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                  <h3 className="text-sm font-bold">Camera, Combat & Sandbox</h3>
                  <ul className="mt-2.5 space-y-1.5 text-xs text-[#4A4945] dark:text-[#C5C9D3]">
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">Q / E or Mouse Drag</span> — Rotate camera yaw 360°
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">V / Scroll Wheel</span> — Cycle camera view & zoom
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">LMB / RMB / R</span> — Fire (or Place Tile) · Aim (or Remove Tile) · Reload / Rotate
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">F</span> — Enter / Exit Vehicle (Car, Bike, Tank)
                    </li>
                    <li>
                      <span className="font-mono-num font-semibold text-[#222526] dark:text-[#EAE8E3]">RTS Generals</span> — LMB Select Units / Place Building · RMB Move or Attack Target · 1-4 Quick Train/Select All
                    </li>
                  </ul>
                </div>
              </div>

              <div className="rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <div className="flex items-center gap-2">
                  <Gamepad2 className="h-4 w-4" style={{ color: accentColor }} />
                  <h3 className="text-sm font-bold">Standard Gamepad Layout (Xbox / PlayStation / DualSense / Switch Pro)</h3>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-[#4A4945] dark:text-[#C5C9D3] sm:grid-cols-3">
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">Left Stick:</strong> Move / Steer</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">Right Stick:</strong> Rotate & Pitch Camera</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">A / Cross:</strong> Jump / Double Jump / Select</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">B / Circle:</strong> Crouch / Slide / Command</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">X / Square:</strong> Vehicle / Reload / Select</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">Y / Triangle:</strong> Cycle Camera Mode</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">LB / L3:</strong> Sprint / Boost</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">RB:</strong> Air Dash (Parkour) / Cycle Gear</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">LT / RT:</strong> Aim / Fire (or Place Tile)</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">D-Pad:</strong> Slots 1–4 / RTS Quick Train</div>
                  <div><strong className="text-[#222526] dark:text-[#EAE8E3]">Start / Menu:</strong> Pause Menu</div>
                </div>
              </div>
            </div>
          )}

          {tab === 'controller' && (
            <div className="flex flex-col gap-5">
              {/* Sliders & Toggles */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="flex flex-col gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold">Sensitivity & Tuning</h3>
                    <button
                      onClick={handleReset}
                      className="inline-flex items-center gap-1 rounded-md bg-[#E6E4DF] px-2.5 py-1 text-[11px] font-semibold text-[#222526] hover:bg-[#DAD7D0] dark:bg-[#353B4C] dark:text-[#EAE8E3]"
                    >
                      <RotateCcw className="h-3 w-3" /> Reset Defaults
                    </button>
                  </div>

                  <label className="flex flex-col gap-1 text-xs">
                    <div className="flex justify-between">
                      <span>Mouse Look Sensitivity</span>
                      <span className="font-mono-num font-semibold">{settings.mouseSens.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={2.5}
                      step={0.05}
                      value={settings.mouseSens}
                      onChange={(e) => updateSetting({ mouseSens: parseFloat(e.target.value) })}
                      style={{ accentColor }}
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-xs">
                    <div className="flex justify-between">
                      <span>Gamepad Stick Sensitivity</span>
                      <span className="font-mono-num font-semibold">{settings.gamepadSens.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={2.5}
                      step={0.05}
                      value={settings.gamepadSens}
                      onChange={(e) => updateSetting({ gamepadSens: parseFloat(e.target.value) })}
                      style={{ accentColor }}
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-xs">
                    <div className="flex justify-between">
                      <span>Analog Stick Deadzone</span>
                      <span className="font-mono-num font-semibold">{Math.round(settings.deadzone * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={0.4}
                      step={0.01}
                      value={settings.deadzone}
                      onChange={(e) => updateSetting({ deadzone: parseFloat(e.target.value) })}
                      style={{ accentColor }}
                    />
                  </label>

                  <div className="mt-1 flex flex-col gap-2 text-xs">
                    <label className="flex cursor-pointer items-center justify-between">
                      <span>Invert Camera Y Axis</span>
                      <input
                        type="checkbox"
                        checked={settings.invertY}
                        onChange={(e) => updateSetting({ invertY: e.target.checked })}
                        style={{ accentColor }}
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between">
                      <span>Auto-Follow Camera While Driving</span>
                      <input
                        type="checkbox"
                        checked={settings.autoFollowVehicle}
                        onChange={(e) => updateSetting({ autoFollowVehicle: e.target.checked })}
                        style={{ accentColor }}
                      />
                    </label>
                    <div className="flex items-center justify-between">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={settings.rumbleEnabled}
                          onChange={(e) => updateSetting({ rumbleEnabled: e.target.checked })}
                          style={{ accentColor }}
                        />
                        <span>Gamepad Vibration / Rumble</span>
                      </label>
                      <button
                        onClick={() => inputManager.triggerRumble(0.75, 220)}
                        disabled={!padSnap.connected}
                        className="inline-flex items-center gap-1 rounded bg-[#222526] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-40 dark:bg-[#353B4C]"
                      >
                        <Volume2 className="h-3 w-3" /> Test Rumble
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Gamepad Tester */}
                <div className="flex flex-col gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold">Live Controller Tester</h3>
                    <span
                      style={padSnap.connected ? { color: accentColor } : undefined}
                      className="text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]"
                    >
                      {padSnap.connected ? 'Connected' : 'Press any button on controller'}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                    {padSnap.id}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[0, 1, 2, 3].map((idx) => {
                      const val = padSnap.axes[idx] ?? 0;
                      const pct = Math.min(100, Math.max(0, (val + 1) * 50));
                      const labels = ['L-Stick X', 'L-Stick Y', 'R-Stick X', 'R-Stick Y'];
                      return (
                        <div key={idx} className="rounded bg-[#F8F7F4] p-2 dark:bg-[#1F232D]">
                          <div className="flex justify-between text-[10px]">
                            <span>{labels[idx]}</span>
                            <span className="font-mono-num">{val.toFixed(2)}</span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#222526]/12 dark:bg-white/10">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${pct}%`, backgroundColor: accentColor }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {Array.from({ length: 16 }).map((_, idx) => {
                      const active = padSnap.buttons[idx] ?? false;
                      const names = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Bk', 'St', 'L3', 'R3', 'Up', 'Dn', 'Lf', 'Rt'];
                      return (
                        <span
                          key={idx}
                          style={active ? { backgroundColor: accentColor, color: '#FFF' } : undefined}
                          className={`rounded px-2 py-0.5 font-mono-num text-[10px] font-semibold ${
                            active
                              ? ''
                              : 'bg-[#E6E4DF] text-[#686661] dark:bg-[#1F232D] dark:text-[#A1A6B3]'
                          }`}
                        >
                          {names[idx] ?? `B${idx}`}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Key Rebinding */}
              <div className="rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">Custom Key Bindings</h3>
                  <span className="text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                    {listeningAction ? 'Press any key (Esc to cancel)...' : 'Click a binding to change'}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {REBINDABLE_ACTIONS.map(({ action, label }) => {
                    const code = bindings[action] ?? 'Unbound';
                    const listening = listeningAction === action;
                    return (
                      <div
                        key={action}
                        className="flex items-center justify-between rounded-lg border border-[#222526]/10 bg-[#F8F7F4] px-2.5 py-1.5 text-xs dark:border-[#EAE8E3]/10 dark:bg-[#1F232D]"
                      >
                        <span className="truncate pr-2">{label}</span>
                        <button
                          onClick={() => setListeningAction(action)}
                          style={listening ? { backgroundColor: accentColor, color: '#FFF' } : undefined}
                          className={`rounded px-2 py-0.5 font-mono-num text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                            listening
                              ? ''
                              : 'bg-[#E6E4DF] text-[#222526] hover:bg-[#D7D4CD] dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                          }`}
                        >
                          {listening ? 'Listening...' : code}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <div className="flex items-center gap-2">
                  <Volume2 className="h-4 w-4" style={{ color: accentColor }} />
                  <h3 className="text-sm font-bold">Mix</h3>
                </div>
                <p className="mt-1 text-xs text-[#686661] dark:text-[#A1A6B3]">
                  Music, effects and ambience run on their own buses, so each can be
                  faded or silenced without touching the others.
                </p>

                <div className="mt-4 space-y-4">
                  {(
                    [
                      ['music', 'Music'],
                      ['sfx', 'Effects'],
                      ['ambience', 'Ambience'],
                    ] as const
                  ).map(([bus, label]) => (
                    <div key={bus} className="flex items-center gap-3">
                      <button
                        onClick={() => audioBuses.toggleMuted(bus)}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-xs transition ${
                          audioBuses.isMuted(bus)
                            ? 'border-[#222526]/15 bg-[#E6E4DF] text-[#686661] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D]'
                            : 'border-transparent text-white'
                        }`}
                        style={audioBuses.isMuted(bus) ? undefined : { backgroundColor: accentColor }}
                        aria-label={audioBuses.isMuted(bus) ? `Unmute ${label}` : `Mute ${label}`}
                      >
                        {audioBuses.isMuted(bus) ? (
                          <VolumeX className="h-4 w-4" />
                        ) : (
                          <Volume2 className="h-4 w-4" />
                        )}
                      </button>
                      <span className="w-16 shrink-0 text-xs font-medium text-[#222526] dark:text-[#EAE8E3]">
                        {label}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={audioBuses.getVolume(bus)}
                        onChange={(e) => audioBuses.setVolume(bus, Number(e.target.value))}
                        className="h-1 flex-1 cursor-pointer accent-[#19B3A6]"
                        aria-label={`${label} volume`}
                      />
                      <span className="font-mono-num w-10 shrink-0 text-right text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                        {Math.round(audioBuses.getVolume(bus) * 100)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'about' && (
            <div className="flex flex-col gap-4 text-xs leading-relaxed text-[#4A4945] dark:text-[#C5C9D3]">
              <div className="rounded-[10px] border border-[#222526]/10 bg-white p-5 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <h3 className="text-base font-bold text-[#222526] dark:text-[#EAE8E3]">Clay Engine</h3>
                <p className="mt-2">
                  Clay Engine is a modular, deterministic 3D clay-architectural sandbox and multi-genre game engine.
                  It runs twelve distinct game modes—including Parkour Summit, Creative Builder, Tag, CTF, Team Deathmatch,
                  Bomb Defusal, Survival Waves, Tower Defense, Street Chase, Circuit Racing, Tank Skirmish, Gladiator Arena,
                  and Generals-style RTS—inside one shared modular tile & character world.
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg bg-[#F8F7F4] p-3 dark:bg-[#1F232D]">
                    <div className="font-semibold text-[#222526] dark:text-[#EAE8E3]">Deterministic Core</div>
                    <div className="mt-0.5">60Hz fixed timestep, Mulberry32 seeded PRNG, WFC + Markov terrain synthesis.</div>
                  </div>
                  <div className="rounded-lg bg-[#F8F7F4] p-3 dark:bg-[#1F232D]">
                    <div className="font-semibold text-[#222526] dark:text-[#EAE8E3]">Procedural Clay PBR</div>
                    <div className="mt-0.5">Instanced WebGL2 tile meshing, GLSL micro-grain + edge wear shaders, Day & Cozy Night lighting.</div>
                  </div>
                  <div className="rounded-lg bg-[#F8F7F4] p-3 dark:bg-[#1F232D]">
                    <div className="font-semibold text-[#222526] dark:text-[#EAE8E3]">Local LAN Ready</div>
                    <div className="mt-0.5">Built-in WebSocket LAN lobby & room sync exclusively for local Wi-Fi / Ethernet players.</div>
                  </div>
                </div>
              </div>

              <div className="rounded-[10px] border border-[#222526]/10 bg-white p-5 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <h4 className="text-sm font-bold text-[#222526] dark:text-[#EAE8E3]">License — Apache-2.0</h4>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-[#F8F7F4] p-3 font-mono-num text-[11px] leading-snug text-[#222526] dark:bg-[#1F232D] dark:text-[#C5C9D3]">
{`Copyright 2026 Clay Engine Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at:
  http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.`}
                </pre>
              </div>

              <div className="rounded-[10px] border border-[#222526]/10 bg-white p-5 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <h4 className="text-sm font-bold text-[#222526] dark:text-[#EAE8E3]">Open-Source Credits</h4>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div>• Three.js (MIT) — WebGL 3D Engine</div>
                  <div>• React 19 (MIT) — HUD & Menu UI</div>
                  <div>• Lucide Icons (ISC) — UI Iconography</div>
                  <div>• Tailwind CSS (MIT) — Design System</div>
                  <div>• Express & ws (MIT) — LAN Server</div>
                  <div>• Vitest (MIT) — Simulation Tests</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
