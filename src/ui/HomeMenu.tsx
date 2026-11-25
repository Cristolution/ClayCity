import { FolderOpen, HelpCircle, Moon, Music, Sun, VolumeX, Wifi } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DataRegistry } from '../core/data_registry.ts';
import type { GameModeManifest } from '../core/types.ts';
import type { PlaceParams } from '../gen/place_params.ts';
import { PlaceMaker } from './PlaceMaker.tsx';

interface HomeMenuProps {
  registry: DataRegistry;
  accentColor: string;
  activeCharacterId: string;
  selectedGameId: string;
  selectedPlaceId: string;
  selectedSeed: number;
  darkMode: boolean;
  musicOn: boolean;
  lanRoomCode?: string | null;
  lanPeerCount?: number;
  onChangeAccent: (hex: string) => void;
  onToggleDarkMode: () => void;
  onToggleMusic: () => void;
  onSelectGame: (gameId: string) => void;
  onSelectPlace: (placeId: string) => void;
  onChangeSeed: (seed: number) => void;
  /** The map maker's parameters for the place being configured. */
  placeParams: PlaceParams;
  onChangePlaceParams: (next: { seed: number; params: PlaceParams }) => void;
  /** Opens the path painter, for the modes that play on a drawn line. */
  onOpenPainter: () => void;
  /** True when a path has already been drawn for this place. */
  hasDrawnPath: boolean;
  onOpenCatalog: () => void;
  onOpenEditor: () => void;
  onOpenLan: () => void;
  onOpenMaps: () => void;
  onOpenSettings: (tab?: 'guide' | 'controller' | 'about') => void;
  onPlay: (gameId: string, placeId: string, seed: number) => void;
}

const ACCENT_PRESETS = [
  { name: 'Teal', hex: '#19B3A6' },
  { name: 'Cobalt', hex: '#2B7CE9' },
  { name: 'Terracotta', hex: '#D96B27' },
  { name: 'Olive', hex: '#4E9A51' },
  { name: 'Charcoal', hex: '#3A3D3E' },
];

type MenuStep = 'home' | 'games' | 'configure';

export function HomeMenu({
  registry,
  accentColor,
  activeCharacterId,
  selectedGameId,
  selectedPlaceId,
  selectedSeed,
  darkMode,
  musicOn,
  lanRoomCode,
  lanPeerCount = 0,
  onChangeAccent,
  onToggleDarkMode,
  onToggleMusic,
  onSelectGame,
  onSelectPlace,
  onChangeSeed,
  placeParams,
  onChangePlaceParams,
  onOpenPainter,
  hasDrawnPath,
  onOpenCatalog,
  onOpenEditor,
  onOpenLan,
  onOpenMaps,
  onOpenSettings,
  onPlay,
}: HomeMenuProps) {
  const [step, setStep] = useState<MenuStep>('home');
  const [mapMakerOpen, setMapMakerOpen] = useState(false);

  // Escape closes the map maker, which is the convention for a modal.
  useEffect(() => {
    if (!mapMakerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMapMakerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mapMakerOpen]);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');

  const activeGame: GameModeManifest =
    registry.getGame(selectedGameId) ?? registry.games[0];
  const activePlace =
    registry.getPlace(selectedPlaceId) ??
    registry.getPlace(activeGame.defaultPlaceId) ??
    registry.places[0];
  const activeChar =
    registry.getCharacter(activeCharacterId) ?? registry.characters[0];

  const categories = ['All', 'Sandbox', 'Movement', 'Action', 'Shooter', 'Strategy'];
  const filteredGames =
    categoryFilter === 'All'
      ? registry.games
      : registry.games.filter((g) => g.category === categoryFilter);

  const secondaryBtn =
    'rounded-[10px] border border-[#222526]/12 bg-[#F8F7F4] px-5 py-3 text-left text-sm font-semibold text-[#222526] transition hover:bg-white dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D]';

  return (
    <div className="clay-blueprint-bg fixed inset-0 z-20 flex flex-col justify-between px-8 py-8 md:px-14 md:py-10">
      {/* Top Bar */}
      <div className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <span className="text-2xl font-bold tracking-tight text-[#222526] dark:text-[#EAE8E3] whitespace-nowrap shrink-0">
            Clay Engine
          </span>
          <span className="hidden text-sm text-[#686661] dark:text-[#A1A6B3] md:inline">
            One world · Shared clay kit · Twelve games
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => onOpenSettings('guide')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#222526]/12 bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold text-[#222526] transition hover:bg-white dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D] whitespace-nowrap shrink-0"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            Controls · Settings · About
          </button>

          <button
            onClick={onToggleDarkMode}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#222526]/12 bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold text-[#222526] transition hover:bg-white dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D] whitespace-nowrap shrink-0"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5" />}
            {darkMode ? 'Day Mode' : 'Cozy Night'}
          </button>

          <button
            onClick={onToggleMusic}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#222526]/12 bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold text-[#222526] transition hover:bg-white dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D] whitespace-nowrap shrink-0"
          >
            {musicOn ? <Music className="h-3.5 w-3.5" style={{ color: accentColor }} /> : <VolumeX className="h-3.5 w-3.5 opacity-65" />}
            {musicOn ? 'Chill Lo-Fi On' : 'Chill Lo-Fi'}
          </button>

          <div className="mx-1 h-4 w-px bg-[#222526]/15 dark:bg-[#EAE8E3]/15" />

          <span className="mr-0.5 text-xs font-medium text-[#686661] dark:text-[#A1A6B3]">Accent</span>
          {ACCENT_PRESETS.map((p) => (
            <button
              key={p.hex}
              title={p.name}
              onClick={() => onChangeAccent(p.hex)}
              style={{ backgroundColor: p.hex }}
              className={`h-5 w-5 rounded-full transition ${
                accentColor === p.hex
                  ? 'ring-2 ring-[#222526] ring-offset-2 dark:ring-[#EAE8E3] dark:ring-offset-[#171A21]'
                  : 'opacity-75 hover:opacity-100'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Main Nested Menu Content */}
      <div className="mx-auto my-auto w-full max-w-[1160px] py-6">
        {step === 'home' && (
          <div className="grid grid-cols-1 gap-8 md:grid-cols-[360px_1fr]">
            <div className="flex flex-col gap-2">
              <div className="mb-2 text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">Start</div>
              <button
                onClick={() => setStep('games')}
                style={{ backgroundColor: accentColor }}
                className="rounded-[10px] px-5 py-3.5 text-left text-base font-bold text-white shadow-sm transition hover:opacity-95"
              >
                Play Games (12 Modes)
              </button>
              <button
                onClick={onOpenLan}
                className={`${secondaryBtn} flex items-center justify-between`}
              >
                <span className="inline-flex items-center gap-2">
                  <Wifi className="h-4 w-4" style={{ color: accentColor }} />
                  {lanRoomCode ? `LAN Room: ${lanRoomCode}` : 'LAN Multiplayer (Local Wi-Fi)'}
                </span>
                {lanRoomCode && (
                  <span className="font-mono-num text-xs opacity-75">{lanPeerCount} online</span>
                )}
              </button>
              <button onClick={onOpenCatalog} className={secondaryBtn}>
                Catalog · Characters, Tiles, Moves, Gear, Places
              </button>
              <button onClick={onOpenEditor} className={secondaryBtn}>
                Place Editor & Creative Sandbox
              </button>
              <button
                onClick={onOpenMaps}
                className={`${secondaryBtn} flex items-center gap-2`}
              >
                <FolderOpen className="h-4 w-4 opacity-75" />
                Saved Maps & Map Loader
              </button>
              <button
                onClick={() => onPlay('rts', 'valley_front', 7)}
                className={secondaryBtn}
              >
                Quick Launch · RTS Generals (Valley Front)
              </button>
            </div>

            <div className="flex flex-col justify-between rounded-[12px] border border-[#222526]/10 bg-[#F8F7F4]/92 p-7 dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]/94">
              <div>
                <div className="text-xs font-medium text-[#686661] dark:text-[#A1A6B3]">
                  Current Loadout · {activeChar.name} · {activePlace.name} #{selectedSeed}
                </div>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-[#222526] dark:text-[#EAE8E3]">
                  {activeGame.name}
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#4A4945] dark:text-[#C5C9D3]">
                  {activeGame.summary}
                </p>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  onClick={() => onPlay(activeGame.id, activePlace.id, selectedSeed)}
                  style={{ backgroundColor: accentColor }}
                  className="rounded-lg px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:opacity-95 whitespace-nowrap shrink-0"
                >
                  Resume / Play {activeGame.name}
                </button>
                <button
                  onClick={() => setStep('configure')}
                  className="rounded-lg border border-[#222526]/15 bg-white px-4 py-2.5 text-sm font-medium text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/14 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C] whitespace-nowrap shrink-0"
                >
                  Place & Seed Settings
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'games' && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setStep('home')}
                  className="rounded-lg px-3 py-1.5 text-sm font-medium text-[#222526] hover:bg-[#222526]/8 dark:text-[#EAE8E3] dark:hover:bg-[#EAE8E3]/10"
                >
                  Back
                </button>
                <h2 className="text-xl font-bold text-[#222526] dark:text-[#EAE8E3]">Select Game Mode</h2>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setCategoryFilter(cat)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition whitespace-nowrap shrink-0 ${
                      categoryFilter === cat
                        ? 'bg-[#222526] text-[#F8F7F4] dark:bg-[#EAE8E3] dark:text-[#171A21]'
                        : 'text-[#3A3D3E] hover:bg-[#222526]/8 dark:text-[#C5C9D3] dark:hover:bg-[#EAE8E3]/10'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid max-h-[58vh] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {filteredGames.map((g) => {
                const selected = g.id === activeGame.id;
                const defPlace = registry.getPlace(g.defaultPlaceId);
                return (
                  <button
                    key={g.id}
                    onClick={() => {
                      onSelectGame(g.id);
                      onSelectPlace(g.defaultPlaceId);
                      onChangeSeed(defPlace?.defaultSeed ?? 7);
                      setStep('configure');
                    }}
                    style={selected ? { borderColor: accentColor } : undefined}
                    className="flex flex-col justify-between rounded-[10px] border-2 border-[#222526]/10 bg-[#F8F7F4] p-4 text-left transition hover:bg-white dark:border-[#EAE8E3]/12 dark:bg-[#1F232D] dark:hover:bg-[#272C39]"
                  >
                    <div>
                      <div className="text-xs font-medium text-[#686661] dark:text-[#A1A6B3]">
                        {g.category} · {defPlace?.name ?? g.defaultPlaceId}
                      </div>
                      <div className="mt-1 text-base font-bold text-[#222526] dark:text-[#EAE8E3]">{g.name}</div>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#4A4945] dark:text-[#C5C9D3]">
                        {g.summary}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {step === 'configure' && (
          <div className="mx-auto max-h-[calc(100vh-9rem)] max-w-[780px] overflow-y-auto rounded-[12px] border border-[#222526]/10 bg-[#F8F7F4] p-7 dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-[#686661] dark:text-[#A1A6B3]">{activeGame.category}</div>
                <h2 className="text-2xl font-bold text-[#222526] dark:text-[#EAE8E3]">{activeGame.name}</h2>
              </div>
              <button
                onClick={() => setStep('games')}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-[#222526] hover:bg-[#E6E4DF] dark:text-[#EAE8E3] dark:hover:bg-[#2A2F3D]"
              >
                Change Mode
              </button>
            </div>

            <p className="mt-2 text-sm text-[#4A4945] dark:text-[#C5C9D3]">{activeGame.summary}</p>

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">Place</label>
                <select
                  value={activePlace.id}
                  onChange={(e) => {
                    const p = registry.getPlace(e.target.value);
                    onSelectPlace(e.target.value);
                    if (p) onChangeSeed(p.defaultSeed);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-[#222526]/15 bg-white px-3 py-2 text-sm text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
                >
                  {registry.places.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.subtitle}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">World Seed</label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="number"
                    value={selectedSeed}
                    onChange={(e) => onChangeSeed(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="font-mono-num flex-1 rounded-lg border border-[#222526]/15 bg-white px-3 py-2 text-sm text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
                  />
                  <button
                    onClick={() => onChangeSeed(Math.floor(Date.now() % 9999) + 1)}
                    className="rounded-lg bg-[#222526] px-3 py-2 text-xs font-medium text-white dark:bg-[#3A4154]"
                  >
                    Random
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 text-xs text-[#686661] dark:text-[#A1A6B3]">
              Character: <span className="font-semibold text-[#222526] dark:text-[#EAE8E3]">{activeChar.name}</span> · Default Camera:{' '}
              <span className="font-semibold text-[#222526] dark:text-[#EAE8E3]">{activeGame.defaultCamera}</span>
            </div>

            <div className="mt-5 border-t border-[#222526]/10 pt-4 dark:border-[#EAE8E3]/12">
              {(activeGame.id === 'racing' || activeGame.id === 'tower_defense') && (
                <button
                  onClick={onOpenPainter}
                  className="mb-2 flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-[#222526] transition hover:bg-[#222526]/6 dark:text-[#EAE8E3] dark:hover:bg-[#EAE8E3]/8"
                >
                  <span>
                    {activeGame.id === 'racing' ? 'Draw the Circuit' : 'Draw the Creep Lane'}
                  </span>
                  <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">
                    {hasDrawnPath ? 'Edit your line' : 'Draw your own line'}
                  </span>
                </button>
              )}
              <button
                onClick={() => setMapMakerOpen((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-[#222526] transition hover:bg-[#222526]/6 dark:text-[#EAE8E3] dark:hover:bg-[#EAE8E3]/8"
              >
                <span>Map Maker</span>
                <span className="text-xs text-[#686661] dark:text-[#A1A6B3]">
                  {mapMakerOpen ? 'Hide' : 'Paint zones, shape the city'}
                </span>
              </button>
              {mapMakerOpen && (
                <div className="mt-3">
                  <PlaceMaker
                    seed={selectedSeed}
                    params={placeParams}
                    onChange={onChangePlaceParams}
                    onClose={() => setMapMakerOpen(false)}
                    accentColor={accentColor}
                  />
                </div>
              )}
            </div>

            {/* The primary action stays pinned to the bottom of the card, so it
                never scrolls away when the map maker is open above it. */}
            <div className="sticky bottom-0 -mx-7 mt-6 flex items-center gap-3 border-t border-[#222526]/10 bg-[#F8F7F4] px-7 py-4 dark:border-[#EAE8E3]/12 dark:bg-[#1F232D]">
              <button
                onClick={() => onPlay(activeGame.id, activePlace.id, selectedSeed)}
                style={{ backgroundColor: accentColor }}
                className="flex-1 rounded-lg px-6 py-3 text-center text-sm font-bold text-white shadow-sm transition hover:opacity-95"
              >
                Play {activeGame.name}
              </button>
              <button
                onClick={onOpenCatalog}
                className="rounded-lg border border-[#222526]/15 bg-white px-4 py-3 text-sm font-medium text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]"
              >
                Catalog
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Footer Controls Hint */}
      <div className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-2 text-xs text-[#686661] dark:text-[#A1A6B3]">
        <span>WASD Move · Q/E Rotate View · Z/X Moves · Space Jump/Vault · Shift Sprint · C Slide · V Camera · Gamepad Ready</span>
        <span>120 fps target · Deterministic seeded worlds</span>
      </div>
    </div>
  );
}
