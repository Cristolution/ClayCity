import { useMemo, useState } from 'react';
import type { DataRegistry } from '../core/data_registry.ts';
import type { HeightProfile, PlaceDefinition, TileDefinition } from '../core/types.ts';
import {
  buildPlacementCatalogue,
  CREATIVE_SECTIONS,
} from '../games/creative/catalog.ts';

interface EditorPanelProps {
  registry: DataRegistry;
  accentColor: string;
  currentPlace: PlaceDefinition;
  currentSeed: number;
  selectedTileId: string;
  openWorld: boolean;
  onSelectTile: (tileId: string) => void;
  onRegenerate: (generatorId: string, seed: number, heightProfile: HeightProfile) => void;
  onToggleOpenWorld: () => void;
  onAddZoneAtPlayer: (kind: 'spawn_a' | 'spawn_b' | 'zone_a' | 'zone_b' | 'summit') => void;
  onAddCustomTile: (tile: TileDefinition) => void;
  onSavePlace: (name: string) => void;
  onExportJson: () => string;
  onImportJson: (jsonText: string) => void;
  onOpenMapLibrary: () => void;
  onClose: () => void;
}

export function EditorPanel({
  registry,
  accentColor,
  currentPlace,
  currentSeed,
  selectedTileId,
  openWorld,
  onSelectTile,
  onRegenerate,
  onToggleOpenWorld,
  onAddZoneAtPlayer,
  onAddCustomTile,
  onSavePlace,
  onExportJson,
  onImportJson,
  onOpenMapLibrary,
  onClose,
}: EditorPanelProps) {
  const [seedInput, setSeedInput] = useState(String(currentSeed));
  const [genId, setGenId] = useState(currentPlace.generatorId);
  const [heightProfile, setHeightProfile] = useState<HeightProfile>(currentPlace.heightProfile);
  const [placeName, setPlaceName] = useState(currentPlace.name);
  const [jsonBuffer, setJsonBuffer] = useState('');
  const [customTileName, setCustomTileName] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState<string>(CREATIVE_SECTIONS[0]);

  const catalogue = useMemo(() => buildPlacementCatalogue(registry), [registry]);

  const handleRegen = () => {
    const num = Math.max(1, parseInt(seedInput, 10) || 1);
    setSeedInput(String(num));
    onRegenerate(genId, num, heightProfile);
    setStatusMsg(`Generated #${num} with ${genId}`);
  };

  const handleRandomSeed = () => {
    const nextSeed = Math.floor(Date.now() % 9999) + 1;
    setSeedInput(String(nextSeed));
    onRegenerate(genId, nextSeed, heightProfile);
    setStatusMsg(`Generated #${nextSeed}`);
  };

  const handleCreateCustomTile = () => {
    const trimmed = customTileName.trim();
    if (!trimmed) return;
    const id = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    onAddCustomTile({
      id,
      name: trimmed,
      description: 'User-authored custom clay block.',
      meshKind: 'block',
      sockets: { px: 'wall', nx: 'wall', py: 'flat', ny: 'solid', pz: 'wall', nz: 'wall' },
      collision: 'solid',
      walkableTop: true,
      climbable: false,
      tags: ['custom', 'creative'],
      weight: 4,
      starterCreative: true,
    });
    onSelectTile(id);
    setCustomTileName('');
    setStatusMsg(`Added tile "${trimmed}" to data registry`);
  };

  const inputCls =
    'rounded-lg border border-[#222526]/15 bg-white px-2.5 py-1.5 text-xs text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]';

  return (
    <div className="pointer-events-auto fixed top-20 left-4 z-30 flex max-h-[80vh] w-[320px] flex-col gap-3 overflow-y-auto rounded-[12px] border border-[#222526]/12 bg-[#F8F7F4] p-4 shadow-lg dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3]">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-[#222526] dark:text-[#EAE8E3]">Place Editor</h3>
        <button
          onClick={onClose}
          className="rounded-md px-2 py-1 text-xs font-medium text-[#686661] hover:bg-[#E6E4DF] dark:text-[#A1A6B3] dark:hover:bg-[#2A2F3D]"
        >
          Close
        </button>
      </div>

      {/* Generator & Seed */}
      <div className="flex flex-col gap-2 border-t border-[#222526]/10 pt-3 dark:border-[#EAE8E3]/12">
        <div className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">Generator & Seed</div>
        <select value={genId} onChange={(e) => setGenId(e.target.value)} className={inputCls}>
          {registry.generators.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>

        <select
          value={heightProfile}
          onChange={(e) => setHeightProfile(e.target.value as HeightProfile)}
          className={inputCls}
        >
          <option value="flat">Height: Flat</option>
          <option value="terraced">Height: Terraced</option>
          <option value="hillside">Height: Hillside</option>
          <option value="canal">Height: Canal</option>
          <option value="ring">Height: Ring</option>
        </select>

        <div className="flex gap-1.5">
          <input
            type="number"
            value={seedInput}
            onChange={(e) => setSeedInput(e.target.value)}
            className={`font-mono-num w-24 ${inputCls}`}
          />
          <button
            onClick={handleRegen}
            style={{ backgroundColor: accentColor }}
            className="flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
          >
            Regenerate
          </button>
          <button
            onClick={handleRandomSeed}
            className="rounded-lg bg-[#222526] px-2.5 py-1.5 text-xs font-medium text-white dark:bg-[#353B4C] whitespace-nowrap shrink-0"
          >
            Random
          </button>
        </div>
      </div>

      {/* Catalogue */}
      <div className="flex flex-col gap-2 border-t border-[#222526]/10 pt-3 dark:border-[#EAE8E3]/12">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">
            Catalogue (LMB Place / RMB Remove)
          </span>
          <button
            onClick={onToggleOpenWorld}
            className="rounded bg-[#E6E4DF] px-2 py-0.5 text-[11px] font-medium text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
          >
            {openWorld ? 'Open' : 'Bounded'}
          </button>
        </div>

        <div className="flex flex-wrap gap-1">
          {CREATIVE_SECTIONS.map((section) => {
            const count = catalogue.filter((e) => e.section === section).length;
            const active = section === openSection;
            return (
              <button
                key={section}
                onClick={() => setOpenSection(section)}
                style={active ? { backgroundColor: accentColor, color: '#FFFFFF' } : undefined}
                className={`rounded-md border px-2 py-1 text-[11px] font-semibold ${
                  active
                    ? 'border-transparent'
                    : 'border-[#222526]/10 bg-white text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]'
                }`}
              >
                {section} <span className="opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-1">
          {catalogue
            .filter((e) => e.section === openSection)
            .map((entry) => (
              <button
                key={entry.id}
                title={entry.blurb}
                onClick={() => {
                  onSelectTile(entry.id);
                  setStatusMsg(`${entry.name} selected`);
                }}
                style={
                  entry.id === selectedTileId
                    ? { backgroundColor: '#1F2D2E', borderColor: accentColor, color: '#FFF' }
                    : undefined
                }
                className={`truncate rounded-md border px-2 py-1 text-left text-[11px] font-medium ${
                  entry.id === selectedTileId
                    ? ''
                    : 'border-[#222526]/10 bg-white text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/12 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]'
                }`}
              >
                {entry.name}
              </button>
            ))}
        </div>

        <div className="mt-1 flex gap-1">
          <input
            type="text"
            placeholder="New tile name..."
            value={customTileName}
            onChange={(e) => setCustomTileName(e.target.value)}
            className="flex-1 rounded-md border border-[#222526]/15 bg-white px-2 py-1 text-xs text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
          />
          <button
            onClick={handleCreateCustomTile}
            className="rounded-md bg-[#222526] px-2.5 py-1 text-xs font-medium text-white dark:bg-[#353B4C]"
          >
            +Tile
          </button>
        </div>
      </div>

      {/* Zones & Spawns */}
      <div className="flex flex-col gap-1.5 border-t border-[#222526]/10 pt-3 dark:border-[#EAE8E3]/12">
        <div className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">Set Zone at Player</div>
        <div className="flex flex-wrap gap-1">
          {(['spawn_a', 'spawn_b', 'zone_a', 'zone_b', 'summit'] as const).map((zk) => (
            <button
              key={zk}
              onClick={() => {
                onAddZoneAtPlayer(zk);
                setStatusMsg(`Placed ${zk} at player`);
              }}
              className="rounded-md border border-[#222526]/15 bg-white px-2 py-1 text-[11px] font-medium text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/14 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]"
            >
              {zk}
            </button>
          ))}
        </div>
      </div>

      {/* Save / Load JSON */}
      <div className="flex flex-col gap-1.5 border-t border-[#222526]/10 pt-3 dark:border-[#EAE8E3]/12">
        <div className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">Save / Load Place</div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={placeName}
            onChange={(e) => setPlaceName(e.target.value)}
            className={`flex-1 ${inputCls}`}
          />
          <button
            onClick={() => {
              onSavePlace(placeName);
              setStatusMsg(`Saved "${placeName}" to Places`);
            }}
            style={{ backgroundColor: accentColor }}
            className="rounded-lg px-3 py-1 text-xs font-semibold text-white"
          >
            Save
          </button>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={() => setJsonBuffer(onExportJson())}
            className="flex-1 rounded-md bg-[#E6E4DF] py-1 text-xs font-medium text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
          >
            Export JSON
          </button>
          <button
            onClick={() => {
              if (!jsonBuffer.trim()) return;
              onImportJson(jsonBuffer);
              setStatusMsg('Loaded Place from JSON');
            }}
            className="flex-1 rounded-md bg-[#222526] py-1 text-xs font-medium text-white dark:bg-[#353B4C]"
          >
            Load JSON
          </button>
        </div>
        <button
          onClick={onOpenMapLibrary}
          className="mt-0.5 w-full rounded-md border border-[#222526]/15 bg-white py-1.5 text-xs font-semibold text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
        >
          Open Saved Maps Library (.claymap.json)
        </button>
        {jsonBuffer && (
          <textarea
            value={jsonBuffer}
            onChange={(e) => setJsonBuffer(e.target.value)}
            rows={4}
            className="font-mono-num w-full rounded-md border border-[#222526]/15 bg-white p-1.5 text-[10px] text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
          />
        )}
      </div>

      {statusMsg && <div className="text-[11px] font-medium text-[#3A3D3E] dark:text-[#C5C9D3]">{statusMsg}</div>}
    </div>
  );
}
