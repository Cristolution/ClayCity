import { Download, FolderOpen, HardDrive, Play, Save, Server, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PlaceDefinition, SavedPlaceFile } from '../core/types.ts';
import type { WorldState } from '../core/world.ts';
import {
  buildSavedMapFromWorld,
  deleteLocalMap,
  deleteServerMap,
  fetchServerMaps,
  listLocalSavedMaps,
  parseMapJsonFile,
  saveLocalMap,
  saveServerMap,
} from '../net/map_storage.ts';

interface MapLibraryModalProps {
  currentPlace: PlaceDefinition;
  world: WorldState;
  accentColor: string;
  canSaveCurrent: boolean;
  onLoadSavedMap: (saved: SavedPlaceFile, openEditor?: boolean) => void;
  onClose: () => void;
}

export function MapLibraryModal({
  currentPlace,
  world,
  accentColor,
  canSaveCurrent,
  onLoadSavedMap,
  onClose,
}: MapLibraryModalProps) {
  const [tab, setTab] = useState<'local' | 'server'>('local');
  const [mapName, setMapName] = useState(() => `${currentPlace.name} Custom`);
  const [shareToLanServer, setShareToLanServer] = useState(true);
  const [localMaps, setLocalMaps] = useState<SavedPlaceFile[]>(() => listLocalSavedMaps());
  const [serverMaps, setServerMaps] = useState<SavedPlaceFile[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void fetchServerMaps().then(setServerMaps);
  }, []);

  const handleSaveCurrent = async () => {
    const file = buildSavedMapFromWorld(mapName, currentPlace, world);
    const updatedLocal = saveLocalMap(file);
    setLocalMaps(updatedLocal);
    if (shareToLanServer) {
      const savedServer = await saveServerMap(file);
      if (savedServer) {
        const latest = await fetchServerMaps();
        setServerMaps(latest);
        setStatusMsg(`Saved "${file.name}" (${file.overrides.length} tiles) to Browser & LAN Library.`);
        return;
      }
    }
    setStatusMsg(`Saved "${file.name}" (${file.overrides.length} tiles) to Browser Library.`);
  };

  const handleDownloadJson = (file: SavedPlaceFile) => {
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = (file.id || file.name).toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
    a.href = url;
    a.download = `${slug}.claymap.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      const parsed = parseMapJsonFile(text);
      const nextLocal = saveLocalMap(parsed);
      setLocalMaps(nextLocal);
      setStatusMsg(`Imported "${parsed.name}" (${parsed.overrides.length} tiles).`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to parse .claymap.json file.');
    } finally {
      e.target.value = '';
    }
  };

  const activeList = tab === 'local' ? localMaps : serverMaps;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#222526]/45 p-4 dark:bg-black/65">
      <div className="flex max-h-[88vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[14px] border border-[#222526]/12 bg-[#F8F7F4] text-[#222526] shadow-2xl dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3]">
        <div className="flex items-center justify-between border-b border-[#222526]/10 px-6 py-4 dark:border-[#EAE8E3]/12">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4" style={{ color: accentColor }} />
            <h2 className="text-base font-bold">Saved Maps & Map Loader</h2>
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#686661] hover:bg-[#E6E4DF] dark:text-[#A1A6B3] dark:hover:bg-[#2A2F3D]"
          >
            <X className="h-4 w-4" /> Close
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-6">
          {canSaveCurrent && (
            <div className="flex flex-col gap-2.5 rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
              <div className="text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">
                Save Current Map ({world.grid.tiles.size} tiles · Seed #{world.seed})
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={mapName}
                  onChange={(e) => setMapName(e.target.value)}
                  placeholder="Enter map name..."
                  className="min-w-[200px] flex-1 rounded-lg border border-[#222526]/15 bg-[#F8F7F4] px-3 py-2 text-xs text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#1F232D] dark:text-[#EAE8E3]"
                />
                <button
                  onClick={() => void handleSaveCurrent()}
                  style={{ backgroundColor: accentColor }}
                  className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold text-white whitespace-nowrap shrink-0"
                >
                  <Save className="h-3.5 w-3.5" /> Save Map
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#4A4945] dark:text-[#C5C9D3]">
                <input
                  type="checkbox"
                  checked={shareToLanServer}
                  onChange={(e) => setShareToLanServer(e.target.checked)}
                  style={{ accentColor }}
                />
                <span>Also publish to LAN / Server Shared Map Library</span>
              </label>
            </div>
          )}

          {/* Library Tabs + File Import */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setTab('local')}
                style={tab === 'local' ? { backgroundColor: accentColor, color: '#FFF' } : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  tab === 'local'
                    ? ''
                    : 'bg-[#E6E4DF] text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" /> Browser Slots ({localMaps.length})
              </button>
              <button
                onClick={() => {
                  setTab('server');
                  void fetchServerMaps().then(setServerMaps);
                }}
                style={tab === 'server' ? { backgroundColor: accentColor, color: '#FFF' } : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  tab === 'server'
                    ? ''
                    : 'bg-[#E6E4DF] text-[#222526] dark:bg-[#2A2F3D] dark:text-[#EAE8E3]'
                }`}
              >
                <Server className="h-3.5 w-3.5" /> LAN Shared Maps ({serverMaps.length})
              </button>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.claymap.json"
                className="hidden"
                onChange={(e) => void handleUploadFile(e)}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#222526]/15 bg-white px-3 py-1.5 text-xs font-semibold text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/15 dark:bg-[#2A2F3D] dark:text-[#EAE8E3]"
              >
                <Upload className="h-3.5 w-3.5" /> Import .claymap.json
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className="rounded-lg border border-[#222526]/10 bg-white px-3 py-2 text-xs font-medium dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
              {statusMsg}
            </div>
          )}

          {/* List */}
          {activeList.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-[#222526]/15 p-8 text-center text-xs text-[#686661] dark:border-[#EAE8E3]/15 dark:text-[#A1A6B3]">
              {tab === 'local'
                ? 'No maps saved in browser storage yet. Save your current world or import a .claymap.json file.'
                : 'No maps published to the LAN / server library yet.'}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {activeList.map((m) => {
                const mapId = m.id || m.name;
                return (
                  <div
                    key={mapId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-3.5 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]"
                  >
                    <div>
                      <div className="text-sm font-bold">{m.name}</div>
                      <div className="font-mono-num mt-0.5 text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                        {m.gridWidth}×{m.gridDepth} · {m.overrides.length} tiles · Seed #{m.seed} · {m.heightProfile}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => onLoadSavedMap(m, false)}
                        style={{ backgroundColor: accentColor }}
                        className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold text-white"
                      >
                        <Play className="h-3 w-3" /> Load & Play
                      </button>
                      <button
                        onClick={() => onLoadSavedMap(m, true)}
                        className="rounded-lg bg-[#E6E4DF] px-2.5 py-1.5 text-xs font-semibold text-[#222526] dark:bg-[#353B4C] dark:text-[#EAE8E3]"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => handleDownloadJson(m)}
                        title="Download .claymap.json"
                        className="rounded-lg border border-[#222526]/12 p-1.5 text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/15 dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={async () => {
                          if (tab === 'local') {
                            setLocalMaps(deleteLocalMap(mapId));
                          } else {
                            await deleteServerMap(mapId);
                            setServerMaps(await fetchServerMaps());
                          }
                        }}
                        title="Delete saved map"
                        className="rounded-lg border border-[#222526]/12 p-1.5 text-[#686661] hover:bg-red-500/10 hover:text-red-500 dark:border-[#EAE8E3]/15 dark:text-[#A1A6B3]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
