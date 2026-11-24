import { useEffect, useMemo, useRef, useState } from 'react';
import type { DataRegistry } from '../core/data_registry.ts';
import { CatalogPreviewViewport, type CatalogCategory } from '../render/preview_renderer.ts';

interface CatalogProps {
  registry: DataRegistry;
  accentColor: string;
  activeCharacterId: string;
  activePlaceId: string;
  darkMode: boolean;
  onUseCharacter: (charId: string) => void;
  onPlayPlace: (placeId: string) => void;
  onInspectTileInCreative: (tileId: string) => void;
  onBack: () => void;
}

const TABS: { id: CatalogCategory; label: string }[] = [
  { id: 'characters', label: 'Characters' },
  { id: 'tiles', label: 'Tiles' },
  { id: 'moves', label: 'Moves' },
  { id: 'gear', label: 'Gear' },
  { id: 'places', label: 'Places' },
];

export function Catalog({
  registry,
  accentColor,
  activeCharacterId,
  activePlaceId,
  darkMode,
  onUseCharacter,
  onPlayPlace,
  onInspectTileInCreative,
  onBack,
}: CatalogProps) {
  const [tab, setTab] = useState<CatalogCategory>('places');
  const [selectedIds, setSelectedIds] = useState<Record<CatalogCategory, string>>({
    characters: activeCharacterId,
    tiles: registry.tiles[0]?.id ?? 'block',
    moves: registry.moves[0]?.id ?? 'front_flip',
    gear: registry.gear[0]?.id ?? 'ak_rifle',
    places: activePlaceId,
  });

  const previewMountRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<CatalogPreviewViewport | null>(null);

  const items = useMemo((): {
    id: string;
    name: string;
    subtitle: string;
    description: string;
    badge?: string;
  }[] => {
    if (tab === 'characters') {
      return registry.characters.map((c) => ({
        id: c.id,
        name: c.name,
        subtitle: c.id === activeCharacterId ? 'Active character' : 'Clay figure',
        description: `${c.description} (${c.sourceHint}).`,
        badge: c.id === activeCharacterId ? '✓ yours' : undefined,
      }));
    }
    if (tab === 'tiles') {
      return registry.tiles.map((t) => ({
        id: t.id,
        name: t.name,
        subtitle: `1×1×1 m · ${t.tags.join(', ')}`,
        description: t.description,
      }));
    }
    if (tab === 'moves') {
      return registry.moves.map((m) => ({
        id: m.id,
        name: m.name,
        subtitle: `Hotkey ${m.hotkeyHint} · Cooldown ${m.cooldown}s`,
        description: m.description,
      }));
    }
    if (tab === 'gear') {
      return registry.gear.map((g) => ({
        id: g.id,
        name: g.name,
        subtitle: `${g.slot} · ${g.behaviour} · ${g.damage} dmg`,
        description: g.description,
      }));
    }
    return registry.places.map((p) => ({
      id: p.id,
      name: p.name,
      subtitle: p.subtitle,
      description: p.description,
    }));
  }, [tab, registry, activeCharacterId]);

  const currentId = selectedIds[tab];
  const currentItem = items.find((it) => it.id === currentId) ?? items[0];

  useEffect(() => {
    const el = previewMountRef.current;
    if (!el) return;
    const vp = new CatalogPreviewViewport(el, registry, accentColor);
    vp.setDarkMode(darkMode);
    previewRef.current = vp;

    const onResize = () => {
      if (previewMountRef.current) {
        vp.resize(previewMountRef.current.clientWidth, previewMountRef.current.clientHeight);
      }
    };
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      vp.dispose();
      previewRef.current = null;
    };
  }, [registry]);

  useEffect(() => {
    previewRef.current?.setAccent(accentColor);
  }, [accentColor]);

  useEffect(() => {
    previewRef.current?.setDarkMode(darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (currentItem) {
      previewRef.current?.showItem(tab, currentItem.id);
    }
  }, [tab, currentItem]);

  const handlePrimaryAction = () => {
    if (!currentItem) return;
    if (tab === 'characters') {
      onUseCharacter(currentItem.id);
    } else if (tab === 'places') {
      onPlayPlace(currentItem.id);
    } else if (tab === 'tiles') {
      onInspectTileInCreative(currentItem.id);
    } else {
      onPlayPlace(activePlaceId);
    }
  };

  const primaryLabel =
    tab === 'characters'
      ? 'Use this character'
      : tab === 'places'
        ? 'Play here'
        : tab === 'tiles'
          ? 'Build with this tile'
          : 'Try in Parkour';

  return (
    <div className="clay-blueprint-bg fixed inset-0 z-20 flex flex-col px-8 py-6 md:px-12 md:py-8">
      {/* Header */}
      <div className="mx-auto w-full max-w-[1160px]">
        <h1 className="text-[28px] font-bold tracking-tight text-[#222526] dark:text-[#EAE8E3]">Catalog</h1>

        <div className="mt-4 flex flex-wrap items-center gap-6">
          <span className="w-40 text-sm font-medium text-[#3A3D3E] dark:text-[#A1A6B3]">Show</span>
          <div className="flex flex-wrap items-center gap-2">
            {TABS.map((t) => {
              const active = t.id === tab;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`rounded-lg px-4 py-2 text-sm font-medium transition whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#222526] text-[#F8F7F4] dark:bg-[#EAE8E3] dark:text-[#171A21]'
                      : 'text-[#3A3D3E] hover:bg-[#222526]/8 dark:text-[#C5C9D3] dark:hover:bg-[#EAE8E3]/10'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 h-px w-full bg-[#222526]/12 dark:bg-[#EAE8E3]/14" />
      </div>

      {/* Main Split */}
      <div className="mx-auto mt-6 grid min-h-0 w-full max-w-[1160px] flex-1 grid-cols-1 gap-8 md:grid-cols-[260px_1fr]">
        {/* Left List */}
        <div className="flex min-h-0 flex-col justify-between">
          <div className="flex flex-col gap-1 overflow-y-auto pr-2">
            {items.map((item) => {
              const selected = item.id === currentItem?.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSelectedIds((prev) => ({ ...prev, [tab]: item.id }))}
                  style={
                    selected
                      ? { backgroundColor: '#1F2D2E', borderColor: accentColor, color: '#FFFFFF' }
                      : undefined
                  }
                  className={`flex items-center justify-between rounded-lg border-2 px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    selected
                      ? 'shadow-sm'
                      : 'border-transparent text-[#222526] hover:bg-[#222526]/8 dark:text-[#EAE8E3] dark:hover:bg-[#EAE8E3]/10'
                  }`}
                >
                  <span className="truncate">{item.name}</span>
                  {item.badge && (
                    <span className="ml-2 text-xs opacity-85 whitespace-nowrap shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="pt-4">
            <button
              onClick={onBack}
              className="rounded-lg px-3 py-2 text-sm font-medium text-[#222526] transition hover:bg-[#222526]/8 dark:text-[#EAE8E3] dark:hover:bg-[#EAE8E3]/10 whitespace-nowrap shrink-0"
            >
              Back
            </button>
          </div>
        </div>

        {/* Right Live 3D Preview + Metadata + Primary CTA */}
        <div className="flex min-h-0 flex-col">
          <div
            ref={previewMountRef}
            className="h-[320px] w-full overflow-hidden rounded-[8px] border border-[#222526]/10 bg-[#DFDDD7] dark:border-[#EAE8E3]/14 dark:bg-[#181B22] md:h-[380px]"
          />

          {currentItem && (
            <div className="mt-4 flex flex-col">
              <h2 className="text-[22px] font-bold tracking-tight text-[#222526] dark:text-[#EAE8E3]">
                {currentItem.name}
              </h2>
              <div className="mt-0.5 text-xs font-medium text-[#686661] dark:text-[#A1A6B3]">
                {currentItem.subtitle}
              </div>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#4A4945] dark:text-[#C5C9D3]">
                {currentItem.description}
              </p>

              <button
                onClick={handlePrimaryAction}
                style={{ backgroundColor: accentColor }}
                className="mt-4 w-full rounded-lg px-6 py-3 text-center text-sm font-bold text-white shadow-sm transition hover:opacity-95 whitespace-nowrap shrink-0"
              >
                {primaryLabel}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
