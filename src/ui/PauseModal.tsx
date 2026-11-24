import { FolderOpen, HelpCircle, Moon, Music, Sun, VolumeX, Wifi } from 'lucide-react';
import type { CameraMode } from '../core/types.ts';

interface PauseModalProps {
  gameName: string;
  placeName: string;
  seed: number;
  cameraMode: CameraMode;
  accentColor: string;
  darkMode: boolean;
  musicOn: boolean;
  lanRoomCode?: string | null;
  onResume: () => void;
  onRestart: () => void;
  onCycleCamera: () => void;
  onToggleDarkMode: () => void;
  onToggleMusic: () => void;
  onOpenCatalog: () => void;
  onOpenEditor: () => void;
  onOpenMaps: () => void;
  onOpenLan: () => void;
  onOpenSettings: (tab?: 'guide' | 'controller' | 'about') => void;
  onExitHome: () => void;
}

export function PauseModal({
  gameName,
  placeName,
  seed,
  cameraMode,
  accentColor,
  darkMode,
  musicOn,
  lanRoomCode,
  onResume,
  onRestart,
  onCycleCamera,
  onToggleDarkMode,
  onToggleMusic,
  onOpenCatalog,
  onOpenEditor,
  onOpenMaps,
  onOpenLan,
  onOpenSettings,
  onExitHome,
}: PauseModalProps) {
  const modalBtn =
    'rounded-lg border border-[#222526]/12 bg-white py-2 text-sm font-medium text-[#222526] hover:bg-[#E6E4DF] dark:border-[#EAE8E3]/14 dark:bg-[#2A2F3D] dark:text-[#EAE8E3] dark:hover:bg-[#353B4C]';

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#222526]/35 p-4 dark:bg-black/55">
      <div className="w-full max-w-[380px] rounded-[12px] border border-[#222526]/12 bg-[#F8F7F4] p-6 shadow-xl dark:border-[#EAE8E3]/14 dark:bg-[#1F232D]">
        <div className="text-xs font-medium text-[#686661] dark:text-[#A1A6B3]">
          {gameName} · {placeName} #{seed}
        </div>
        <h2 className="mt-1 text-xl font-bold text-[#222526] dark:text-[#EAE8E3]">Paused</h2>

        <div className="mt-5 flex flex-col gap-2">
          <button
            onClick={onResume}
            style={{ backgroundColor: accentColor }}
            className="rounded-lg py-2.5 text-sm font-bold text-white"
          >
            Resume
          </button>
          <button onClick={onRestart} className={modalBtn}>
            Restart Mode
          </button>
          <button onClick={onCycleCamera} className={modalBtn}>
            Camera: {cameraMode} (V)
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onToggleDarkMode}
              className={`${modalBtn} inline-flex items-center justify-center gap-1.5`}
            >
              {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5" />}
              {darkMode ? 'Day Mode' : 'Cozy Night'}
            </button>
            <button
              onClick={onToggleMusic}
              className={`${modalBtn} inline-flex items-center justify-center gap-1.5`}
            >
              {musicOn ? <Music className="h-3.5 w-3.5" style={{ color: accentColor }} /> : <VolumeX className="h-3.5 w-3.5 opacity-65" />}
              {musicOn ? 'Lo-Fi On' : 'Lo-Fi Off'}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onOpenMaps}
              className={`${modalBtn} inline-flex items-center justify-center gap-1.5`}
            >
              <FolderOpen className="h-3.5 w-3.5" /> Save / Load
            </button>
            <button
              onClick={onOpenLan}
              className={`${modalBtn} inline-flex items-center justify-center gap-1.5`}
            >
              <Wifi className="h-3.5 w-3.5" /> {lanRoomCode ? `LAN (${lanRoomCode})` : 'LAN Play'}
            </button>
          </div>
          <button
            onClick={() => onOpenSettings('guide')}
            className={`${modalBtn} inline-flex items-center justify-center gap-1.5`}
          >
            <HelpCircle className="h-3.5 w-3.5" /> Controls, Controller & About
          </button>
          <button onClick={onOpenEditor} className={modalBtn}>
            Open Place Editor
          </button>
          <button onClick={onOpenCatalog} className={modalBtn}>
            Open Catalog
          </button>
          <button
            onClick={onExitHome}
            className="mt-1 rounded-lg py-2 text-sm font-medium text-[#686661] hover:bg-[#E6E4DF] dark:text-[#A1A6B3] dark:hover:bg-[#2A2F3D]"
          >
            Exit to Home
          </button>
        </div>
      </div>
    </div>
  );
}
