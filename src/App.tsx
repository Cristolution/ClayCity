import { useCallback, useEffect, useRef, useState } from 'react';
import { ambience } from './audio/ambience.ts';
import { audioBuses } from './audio/audio_buses.ts';
import { updateFootsteps } from './audio/footsteps.ts';
import { kartEngine } from './audio/kart_engine.ts';
import { lofiAudio } from './audio/lofi.ts';
import { useUiSounds } from './audio/ui_sounds.ts';
import { combatSfx } from './audio/sfx.ts';
import { defaultRegistry } from './core/data_registry.ts';
import type { GameContext, GameMode } from './core/game_mode.ts';
import { FixedLoop } from './core/loop.ts';
import { dampAngle } from './core/math.ts';
import { deserializePlaceFile, serializePlaceFile, tileKey } from './core/serialization.ts';
import type {
  CameraMode,
  HeightProfile,
  PlaceDefinition,
  RtsBuildingKind,
  SavedPlaceFile,
  TileDefinition,
  Vec3,
} from './core/types.ts';
import { WorldState } from './core/world.ts';
import { CreativeGameMode } from './games/creative/index.ts';
import { createGameMode } from './games/registry.ts';
import { RtsGameMode } from './games/rts/index.ts';
import { generatePlaceWorld } from './gen/world_gen.ts';
import { DEFAULT_PLACE_PARAMS, type PlaceParams } from './gen/place_params.ts';
import { InputManager } from './input/input_manager.ts';
import {
  LanClient,
  type LanChatMessage,
  type LanPeerState,
  type LanRoomSummary,
  type LanTileEdit,
} from './net/lan_client.ts';
import {
  buildSavedMapFromWorld,
  savedMapToPlaceDefinition,
  saveLocalMap,
  saveServerMap,
} from './net/map_storage.ts';
import type { ClayTimeOfDay } from './render/clay_shader.ts';
import { ClayWorldRenderer } from './render/renderer.ts';
import { findPathAStar, getNavGrid, NavGrid } from './sim/nav.ts';
import { findSafeGroundY, raycastTiles } from './sim/physics.ts';
import { Catalog } from './ui/Catalog.tsx';
import { TrackPainter } from './ui/TrackPainter.tsx';
import { EditorPanel } from './ui/EditorPanel.tsx';
import { HomeMenu } from './ui/HomeMenu.tsx';
import { HUD, type ObjectiveScreenPos } from './ui/HUD.tsx';
import { LanModal } from './ui/LanModal.tsx';
import { MapLibraryModal } from './ui/MapLibraryModal.tsx';
import { PauseModal } from './ui/PauseModal.tsx';
import { SettingsGuideModal, type SettingsTab } from './ui/SettingsGuideModal.tsx';

type ScreenMode = 'home' | 'play' | 'catalog';

/** The map maker's time knob, mapped onto the presets the renderer knows. */
const TIME_BY_KNOB: ClayTimeOfDay[] = ['day', 'dusk', 'night'];

export default function App() {
  const [screen, setScreen] = useState<ScreenMode>('home');

  // Every button in the game gets a click and a hover, without any of them
  // having to ask for it.
  useUiSounds();

  // The ambient bed waits for a real gesture. The app boots a background
  // session on load, which is not a gesture, and a browser will not let an
  // audio context start outside one.
  useEffect(() => {
    const startAmbience = () => {
      ambience.start();
      window.removeEventListener('pointerdown', startAmbience);
      window.removeEventListener('keydown', startAmbience);
    };
    window.addEventListener('pointerdown', startAmbience);
    window.addEventListener('keydown', startAmbience);
    return () => {
      window.removeEventListener('pointerdown', startAmbience);
      window.removeEventListener('keydown', startAmbience);
    };
  }, []);
  const [accentColor, setAccentColor] = useState('#19B3A6');
  const [activeCharacterId, setActiveCharacterId] = useState('clay_knight');
  const [activeGameId, setActiveGameId] = useState('parkour');
  const [activePlaceId, setActivePlaceId] = useState('summit_climb');
  const [activeSeed, setActiveSeed] = useState(7);
  /** The map maker's parameters for the place being configured. */
  const [placeParams, setPlaceParams] = useState<PlaceParams>(DEFAULT_PLACE_PARAMS);
  /** A path the player drew: the racing circuit, or the tower defense lane. */
  const [drawnPath, setDrawnPath] = useState<Vec3[] | null>(null);
  const [painterOpen, setPainterOpen] = useState(false);

  const [cameraMode, setCameraMode] = useState<CameraMode>('isometric');
  const [fps, setFps] = useState(60);
  const [tickVersion, setTickVersion] = useState(0);
  const [paused, setPaused] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedCreativeTile, setSelectedCreativeTile] = useState('stairs');
  const [creativeRotY, setCreativeRotY] = useState(0);
  const [objectiveScreen, setObjectiveScreen] = useState<ObjectiveScreenPos | null>(null);
  const [gamepadConnected, setGamepadConnected] = useState(false);
  const [musicOn, setMusicOn] = useState(false);
  // The time of day is one setting, not two. The dark mode toggle and the
  // map maker's time knob both drive it, so the world can never look like one
  // thing while the interface says another.
  const [timeOfDay, setTimeOfDay] = useState<ClayTimeOfDay>(() => {
    try {
      return localStorage.getItem('clay_dark_mode') === '1' ? 'night' : 'day';
    } catch {
      return 'day';
    }
  });
  const darkMode = timeOfDay === 'night';

  // Modals: Control Guide / Controller Settings / About, Saved Maps, LAN Multiplayer
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [mapLibraryOpen, setMapLibraryOpen] = useState(false);
  const [lanModalOpen, setLanModalOpen] = useState(() => {
    try {
      return Boolean(new URLSearchParams(window.location.search).get('lanRoom'));
    } catch {
      return false;
    }
  });
  const [initialLanCode] = useState(() => {
    try {
      return (new URLSearchParams(window.location.search).get('lanRoom') || '').toUpperCase();
    } catch {
      return '';
    }
  });

  // LAN state mirrors
  const [lanConnected, setLanConnected] = useState(false);
  const [lanRoom, setLanRoom] = useState<LanRoomSummary | null>(null);
  const [lanSelfPeerId, setLanSelfPeerId] = useState<string | null>(null);
  const [lanPeers, setLanPeers] = useState<LanPeerState[]>([]);
  const [lanRooms, setLanRooms] = useState<LanRoomSummary[]>([]);
  const [lanChat, setLanChat] = useState<LanChatMessage[]>([]);
  const [lanLatency, setLanLatency] = useState<number | null>(null);
  const [lanError, setLanError] = useState<string | null>(null);

  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<ClayWorldRenderer | null>(null);
  const worldRef = useRef<WorldState>(new WorldState(defaultRegistry, 7));
  const modeRef = useRef<GameMode>(createGameMode('parkour'));
  const loopRef = useRef<FixedLoop>(new FixedLoop());
  const inputRef = useRef<InputManager>(
    new InputManager(defaultRegistry.getInputProfile('parkour')!),
  );
  const navRef = useRef<NavGrid | null>(null);
  const lanRef = useRef<LanClient>(new LanClient());
  const suppressNetTileRef = useRef(false);
  const customPlaceSnapshotRef = useRef<SavedPlaceFile | null>(null);

  const screenRef = useRef(screen);
  screenRef.current = screen;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const accentRef = useRef(accentColor);
  accentRef.current = accentColor;
  const charRef = useRef(activeCharacterId);
  charRef.current = activeCharacterId;
  const darkModeRef = useRef(darkMode);
  darkModeRef.current = darkMode;
  const modalOpenRef = useRef(false);
  modalOpenRef.current = Boolean(settingsTab || mapLibraryOpen || lanModalOpen);

  const toggleDarkMode = useCallback(() => {
    setTimeOfDay((t) => (t === 'night' ? 'day' : 'night'));
  }, []);

  const toggleMusic = useCallback(() => {
    const next = lofiAudio.toggle();
    audioBuses.setMuted('music', !next);
    setMusicOn(next);
  }, []);

  const buildContext = useCallback((world: WorldState): GameContext => {
    return {
      world,
      playerCharacterId: charRef.current,
      accentColor: accentRef.current,
      getInput: () => {
        const cmd = inputRef.current.sampleRenderFrame(1 / 60).command;
        if (rendererRef.current) {
          const r = rendererRef.current.cameraRig;
          if (r.mode === 'third_person' || r.mode === 'first_person') {
            const aim = r.getAimRay();
            cmd.worldRayOrigin = aim.origin;
            cmd.worldRayDir = aim.dir;
          } else {
            const ray = r.screenNdcToWorldRay(cmd.pointerNdcX, cmd.pointerNdcY);
            cmd.worldRayOrigin = ray.origin;
            cmd.worldRayDir = ray.dir;
          }
        }
        return cmd;
      },
      setCameraMode: (mode: CameraMode) => {
        rendererRef.current?.cameraRig.setMode(mode);
        setCameraMode(mode);
      },
      getBestTime: (key: string) => {
        try {
          const val = localStorage.getItem(`clay_best_${key}`);
          return val ? parseFloat(val) : null;
        } catch {
          return null;
        }
      },
      saveBestTime: (key: string, seconds: number) => {
        try {
          localStorage.setItem(`clay_best_${key}`, String(seconds));
        } catch {
          // ignore storage quota errors
        }
      },
      findSafeGroundY: (x: number, z: number) => findSafeGroundY(world, x, z),
      findNearestNavStep: (from: Vec3, to: Vec3) => {
        if (!navRef.current) navRef.current = getNavGrid(world);
        const path = findPathAStar(navRef.current, from, to);
        if (path.length === 0) return null;
        const p = path[0];
        return { x: p.x, y: findSafeGroundY(world, p.x, p.y), z: p.y };
      },
      raycastTile: (origin: Vec3, dir: Vec3, maxDist: number) =>
        raycastTiles(world, origin, dir, maxDist),
    };
  }, []);

  const applyTileEditFromNetwork = useCallback((world: WorldState, edit: LanTileEdit) => {
    suppressNetTileRef.current = true;
    try {
      if (edit.removed) {
        world.removeTile(edit.x, edit.y, edit.z);
      } else if (edit.tileId) {
        world.setTile(edit.x, edit.y, edit.z, edit.tileId, edit.rotY ?? 0);
      }
    } finally {
      suppressNetTileRef.current = false;
    }
  }, []);

  const launchSession = useCallback(
    (
      gameId: string,
      placeId: string,
      seed: number,
      openEd = false,
      savedOverride?: SavedPlaceFile | null,
    ) => {
      let world: WorldState;
      let resolvedPlace: PlaceDefinition;
      let resolvedSeed = seed;

      if (savedOverride) {
        resolvedPlace = savedMapToPlaceDefinition(savedOverride);
        defaultRegistry.registerPlace(resolvedPlace);
        customPlaceSnapshotRef.current = savedOverride;
        world = new WorldState(defaultRegistry, savedOverride.seed);
        world.placeId = resolvedPlace.id;
        world.placeName = resolvedPlace.name;
        world.grid = {
          width: savedOverride.gridWidth,
          depth: savedOverride.gridDepth,
          maxHeight: 14,
          originX: 0,
          originZ: 0,
          openWorld: Boolean(savedOverride.openWorld),
          tiles: new Map(),
        };
        for (const ov of savedOverride.overrides) {
          world.grid.tiles.set(tileKey(ov.x, ov.y, ov.z), { ...ov });
        }
        world.zones = savedOverride.zones.map((z) => ({ ...z }));
        world.paths = savedOverride.paths.map((p) => p.map((pt) => ({ ...pt })));
        resolvedSeed = savedOverride.seed;
      } else {
        customPlaceSnapshotRef.current = null;
        const place = defaultRegistry.getPlace(placeId) ?? defaultRegistry.places[0];
        resolvedPlace = place;
        const preset =
          defaultRegistry.getGenerator(place.generatorId) ?? defaultRegistry.generators[0];
        const generated = generatePlaceWorld(place, preset, defaultRegistry, seed, placeParams);
        resolvedSeed = generated.actualSeed;

        world = new WorldState(defaultRegistry, generated.actualSeed);
        world.placeId = place.id;
        world.placeName = place.name;
        world.grid = generated.grid;
        world.zones = place.zones.map((z) => ({ ...z }));
        world.paths = place.paths.map((p) => p.map((pt) => ({ ...pt })));

        for (const c of generated.crates) {
          world.spawnProp({ kind: 'crate', position: c });
        }
      }

      // Wire VFX, SFX, Recoil, Gamepad Rumble, and LAN network relays
      world.events.on('combat:fire', (e) => {
        const origin = e.payload?.origin as Vec3 | undefined;
        const gearId = String(e.payload?.gearId ?? 'ak_rifle');
        if (origin) {
          rendererRef.current?.vfx.spawnMuzzleFlash(origin);
        }
        const isLocal = e.payload?.actorId === world.getPlayerActor()?.id;
        if (isLocal) {
          const pitchKick = (e.payload?.recoilPitch as number | undefined) ?? 0.015;
          const yawKick = (e.payload?.recoilYaw as number | undefined) ?? 0;
          rendererRef.current?.cameraRig.addRecoilKick(pitchKick, yawKick);
          inputRef.current.triggerRumble(gearId === 'shotgun' || gearId === 'sniper' ? 0.38 : 0.18, 55);
        }
        if (screenRef.current === 'play') {
          combatSfx.playShot(gearId);
        }
      });
      world.events.on('combat:tracer', (e) => {
        const from = e.payload?.from as Vec3 | undefined;
        const to = e.payload?.to as Vec3 | undefined;
        if (from && to) {
          rendererRef.current?.vfx.spawnTracer(from, to);
          const hitKind = String(e.payload?.hitKind ?? 'none');
          if (hitKind !== 'none') {
            rendererRef.current?.vfx.spawnImpact(
              to,
              hitKind !== 'tile',
              Boolean(e.payload?.hitCrit),
            );
          }
          if (e.payload?.actorId === world.getPlayerActor()?.id) {
            lanRef.current.sendCombatEvent({ kind: 'fire', from, to });
          }
        }
      });
      world.events.on('combat:hitmarker', (e) => {
        const crit = Boolean(e.payload?.crit);
        const kill = Boolean(e.payload?.kill);
        if (screenRef.current === 'play') {
          combatSfx.playHitmarker(crit, kill);
        }
        inputRef.current.triggerRumble(crit || kill ? 0.35 : 0.15, 45);
      });
      world.events.on('combat:reload', (e) => {
        if (screenRef.current === 'play' && e.payload?.actorId === world.getPlayerActor()?.id) {
          combatSfx.playReload();
        }
      });
      world.events.on('combat:explosion', (e) => {
        const pos = e.payload?.position as Vec3 | undefined;
        const radius = (e.payload?.radius as number | undefined) ?? 2;
        if (pos) {
          rendererRef.current?.vfx.spawnPulse(pos, radius);
          rendererRef.current?.cameraRig.addShake(0.11);
          if (screenRef.current === 'play') {
            combatSfx.playExplosion();
          }
          inputRef.current.triggerRumble(0.65, 160);
          lanRef.current.sendCombatEvent({ kind: 'explosion', from: pos, damage: radius });
        }
      });
      world.events.on('actor:jump', (e) => {
        if (e.payload?.actorId === world.getPlayerActor()?.id && e.payload?.kind !== 'ground') {
          inputRef.current.triggerRumble(0.22, 60);
        }
      });
      world.events.on('tile:placed', (e) => {
        if (suppressNetTileRef.current) return;
        const t = e.payload?.tile as { x: number; y: number; z: number; tileId: string; rotY: number } | undefined;
        if (t && lanRef.current.currentRoom) {
          lanRef.current.sendTilePlace(t.x, t.y, t.z, t.tileId, t.rotY);
        }
      });
      world.events.on('tile:removed', (e) => {
        if (suppressNetTileRef.current) return;
        const t = e.payload?.tile as { x: number; y: number; z: number } | undefined;
        if (t && lanRef.current.currentRoom) {
          lanRef.current.sendTileRemove(t.x, t.y, t.z);
        }
      });

      const newMode = createGameMode(gameId);
      modeRef.current?.dispose(buildContext(worldRef.current));
      modeRef.current = newMode;
      worldRef.current = world;
      navRef.current = getNavGrid(world);

      world.events.on('*', (evt) => {
        modeRef.current.onEvent(evt, buildContext(world));
      });

      const prof =
        defaultRegistry.getInputProfile(newMode.manifest.inputProfile) ??
        defaultRegistry.inputProfiles[0];
      inputRef.current.setProfile(prof);

      const ctx = buildContext(world);
      newMode.init(ctx);

      const spawnedPlayer = world.getPlayerActor();
      inputRef.current.cameraYaw = spawnedPlayer ? spawnedPlayer.yaw : 2.38;
      inputRef.current.cameraPitch = 0.22;

      // A path the player drew is the circuit the racing mode drives and the
      // lane the tower defense creeps walk.
      world.setCustomPath(drawnPath);

      rendererRef.current?.setWorld(world);
      rendererRef.current?.cameraRig.setMode(newMode.manifest.defaultCamera);
      rendererRef.current?.cameraRig.snapToTarget();

      // Escape may have closed the map maker moments ago. That press must not
      // carry over into the game and pause it on the first frame.
      inputRef.current.consumeJustPressedCode('Escape');
      setPaused(false);


      setCameraMode(newMode.manifest.defaultCamera);
      setActiveGameId(gameId);
      setActivePlaceId(resolvedPlace.id);
      setActiveSeed(resolvedSeed);
      setPaused(false);
      setEditorOpen(openEd);
      setScreen('play');
      loopRef.current.reset();
    },
    // The drawn path has to be in here, or the session would always start
    // with the path as it was when this callback was made.
    [buildContext, drawnPath],
  );

  // Wire LAN client callbacks
  useEffect(() => {
    const lan = lanRef.current;
    lan.callbacks = {
      onStatusChange: (c) => setLanConnected(c),
      onRoomsUpdated: (r) => setLanRooms([...r]),
      onJoinedRoom: (room, peerId, peerList, tileEdits, customPlace) => {
        setLanRoom(room);
        setLanSelfPeerId(peerId);
        setLanPeers([...peerList]);
        setLanError(null);
        setLanChat([]);
        if (room.started) {
          launchSession(room.gameId, room.placeId, room.seed, false, customPlace);
          for (const edit of tileEdits) {
            applyTileEditFromNetwork(worldRef.current, edit);
          }
          setLanModalOpen(false);
        }
      },
      onLeftRoom: () => {
        setLanRoom(null);
        setLanPeers([]);
        setLanChat([]);
        // Remove remote peer actors from current world
        worldRef.current.actors = worldRef.current.actors.filter((a) => !a.id.startsWith('lan_peer_'));
      },
      onPeersChanged: (peerList, room) => {
        setLanPeers([...peerList]);
        if (room) setLanRoom(room);
      },
      onMatchStarted: (room, customPlace) => {
        setLanRoom(room);
        setLanModalOpen(false);
        launchSession(room.gameId, room.placeId, room.seed, false, customPlace);
      },
      onCombatEvent: (evt) => {
        if (evt.kind === 'fire' && evt.from && evt.to) {
          rendererRef.current?.vfx.spawnTracer(evt.from, evt.to);
        } else if (evt.kind === 'explosion' && evt.from) {
          rendererRef.current?.vfx.spawnPulse(evt.from, evt.damage ?? 2);
        }
      },
      onTileEdit: (edit) => {
        applyTileEditFromNetwork(worldRef.current, edit);
      },
      onChatMessage: (msg) => {
        setLanChat((prev) => [...prev.slice(-39), msg]);
      },
      onLatency: (ms) => setLanLatency(ms),
      onError: (msg) => setLanError(msg),
    };
    if (initialLanCode) {
      lan.connect();
    }
    return () => {
      lan.disconnect();
    };
  }, [applyTileEditFromNetwork, initialLanCode, launchSession, drawnPath]);

  // Initialize persistent Three.js renderer + simulation loop once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const renderer = new ClayWorldRenderer(mount, worldRef.current, accentRef.current);
    renderer.setTimeOfDay(darkModeRef.current ? 'night' : 'day');
    rendererRef.current = renderer;

    const detachInput = inputRef.current.attach(renderer.canvas);

    const onResize = () => {
      renderer.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', onResize);

    // Boot initial session in background
    launchSession('parkour', 'summit_climb', 7, false);
    setScreen('home');

    let lastTime = performance.now();
    let uiCounter = 0;

    const tick = () => {
      const now = performance.now();
      const frameDt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (screenRef.current === 'play' && !pausedRef.current && !modalOpenRef.current) {
        const ctx = buildContext(worldRef.current);
        const latestCmd = inputRef.current.sampleRenderFrame(frameDt);

        if (latestCmd.cameraCycle) {
          const next = renderer.cameraRig.cycleMode(modeRef.current.manifest.allowedCameras);
          setCameraMode(next);
        }
        if (latestCmd.rotateTile && modeRef.current instanceof CreativeGameMode) {
          modeRef.current.onEvent({ type: 'creative:rotate' }, ctx);
          setCreativeRotY(modeRef.current.rotY);
        }
        if (latestCmd.creativeTileSlot > 0 && modeRef.current instanceof CreativeGameMode) {
          // Every tile is placeable. The old filter hid eight of them,
          // including the tower pad and the obstacle that the tower defense
          // and survival modes are built on.
          const starter = defaultRegistry.tiles;
          const chosen = starter[latestCmd.creativeTileSlot - 1];
          if (chosen) {
            setSelectedCreativeTile(chosen.id);
            modeRef.current.onEvent(
              { type: 'creative:select_tile', payload: { tileId: chosen.id } },
              ctx,
            );
          }
        }
        if (modeRef.current instanceof RtsGameMode) {
          // The number keys are control groups in an RTS, so training is on the
          // gamepad d-pad only; the keyboard route is Shift+6/7/8 in the mode.
          const rtsSlot = latestCmd.dpadSlot >= 1 && latestCmd.dpadSlot <= 4 ? latestCmd.dpadSlot : 0;
          if (rtsSlot === 1) modeRef.current.onEvent({ type: 'rts:train_worker' }, ctx);
          else if (rtsSlot === 2) modeRef.current.onEvent({ type: 'rts:train_soldier' }, ctx);
          else if (rtsSlot === 3) modeRef.current.onEvent({ type: 'rts:train_tank' }, ctx);
          else if (rtsSlot === 4) modeRef.current.onEvent({ type: 'rts:select_all' }, ctx);
        } else if (latestCmd.dpadSlot === 9 && modeRef.current.manifest.inputProfile !== 'shooter') {
          const p = worldRef.current.getPlayerActor();
          if (p && p.gearIds.length > 1) {
            p.activeGearIndex = (p.activeGearIndex + 1) % p.gearIds.length;
          }
        }
        if (latestCmd.pausePressed) {
          setPaused((p) => !p);
        }

        const wheel = inputRef.current.consumeWheelDelta();
        if (wheel !== 0) renderer.cameraRig.adjustZoom(wheel);

        loopRef.current.step(frameDt, (dt) => {
          // Record where everything was before this step, so the renderer can
          // draw between the last two simulation states and remove the judder
          // of a 60 Hz world on a faster display.
          worldRef.current.snapshotPrevTransforms();

          const r = renderer.cameraRig;
          const cmd = latestCmd.command;
          if (r.mode === 'third_person' || r.mode === 'first_person') {
            const aim = r.getAimRay();
            cmd.worldRayOrigin = aim.origin;
            cmd.worldRayDir = aim.dir;
          } else {
            const ray = r.screenNdcToWorldRay(cmd.pointerNdcX, cmd.pointerNdcY);
            cmd.worldRayOrigin = ray.origin;
            cmd.worldRayDir = ray.dir;
          }

          const stepCtx: GameContext = {
            ...ctx,
            getInput: () => cmd,
          };

          modeRef.current.update(dt, stepCtx);
          worldRef.current.elapsedTime += dt;
          worldRef.current.tickCount++;

          // Consume edge triggers on the exact substep that executed them (never dropped at 120fps)
          inputRef.current.consumeSimEdges();
          cmd.jumpPressed = false;
          cmd.firePressed = false;
          cmd.reloadPressed = false;
          cmd.interactPressed = false;
          cmd.selectClick = false;
          cmd.commandClick = false;
          cmd.moveAbilitySlot = 0;
          cmd.weaponSlot = 0;
        });

        // LAN peer sync: broadcast local player & interpolate remote LAN peers into world
        const lan = lanRef.current;
        const player = worldRef.current.getPlayerActor();
        if (lan.currentRoom && lan.connected && player) {
          const activeGear =
            player.gearIds[player.activeGearIndex % Math.max(1, player.gearIds.length)] ?? null;
          lan.sendPlayerState({
            characterId: player.characterId,
            team: player.team === 'red' ? 'red' : 'blue',
            position: player.position,
            velocity: player.velocity,
            yaw: player.yaw,
            pitch: player.pitch,
            health: player.health,
            maxHealth: player.maxHealth,
            grounded: player.grounded,
            crouching: player.crouching,
            sprinting: player.sprinting,
            activeMoveId: player.activeMoveId,
            activeGearId: activeGear,
            alive: player.alive,
            kills: player.kills,
            deaths: player.deaths,
          });

          const activeRemoteIds = new Set<string>();
          for (const rp of lan.peers.values()) {
            if (rp.peerId === lan.selfPeerId) continue;
            const actorId = `lan_peer_${rp.peerId}`;
            activeRemoteIds.add(actorId);
            let remoteActor = worldRef.current.actors.find((a) => a.id === actorId);
            if (!remoteActor) {
              remoteActor = worldRef.current.spawnActor({
                id: actorId,
                isPlayer: false,
                characterId: rp.characterId,
                team: rp.team,
                aiRole: 'none',
                position: rp.position,
                yaw: rp.yaw,
                gearIds: rp.activeGearId ? [rp.activeGearId] : [],
              });
            }
            const lerpAlpha = Math.min(1, frameDt * 14);
            remoteActor.position.x += (rp.position.x - remoteActor.position.x) * lerpAlpha;
            remoteActor.position.y += (rp.position.y - remoteActor.position.y) * lerpAlpha;
            remoteActor.position.z += (rp.position.z - remoteActor.position.z) * lerpAlpha;
            remoteActor.velocity = { ...rp.velocity };
            remoteActor.yaw = dampAngle(remoteActor.yaw, rp.yaw, 16, frameDt);
            remoteActor.pitch = rp.pitch;
            remoteActor.characterId = rp.characterId;
            remoteActor.team = rp.team;
            remoteActor.health = rp.health;
            remoteActor.maxHealth = rp.maxHealth;
            remoteActor.grounded = rp.grounded;
            remoteActor.crouching = rp.crouching;
            remoteActor.sprinting = rp.sprinting;
            remoteActor.activeMoveId = rp.activeMoveId;
            remoteActor.activeMoveTimer = rp.activeMoveId ? 0.25 : 0;
            remoteActor.alive = rp.alive;
            remoteActor.gearIds = rp.activeGearId ? [rp.activeGearId] : [];
          }
          worldRef.current.actors = worldRef.current.actors.filter(
            (a) => !a.id.startsWith('lan_peer_') || activeRemoteIds.has(a.id),
          );
        }

        // Gently auto-follow vehicle heading when driving a car/motorcycle unless disabled or orbiting
        const playerVeh = player?.vehicleId
          ? worldRef.current.vehicles.find((v) => v.id === player.vehicleId)
          : undefined;
        const vehDef = playerVeh ? defaultRegistry.getVehicle(playerVeh.vehicleDefId) : undefined;
        if (
          inputRef.current.getSettings().autoFollowVehicle &&
          playerVeh &&
          vehDef &&
          !vehDef.hasTurret &&
          (renderer.cameraRig.mode === 'third_person' || renderer.cameraRig.mode === 'first_person') &&
          !inputRef.current.isOrbitDragging
        ) {
          inputRef.current.cameraYaw = dampAngle(
            inputRef.current.cameraYaw,
            playerVeh.yaw,
            4.5,
            frameDt,
          );
        }

        // Update ghost preview if Creative mode
        if (modeRef.current instanceof CreativeGameMode && modeRef.current.ghostPos) {
          const def = defaultRegistry.getTile(modeRef.current.selectedTileId);
          if (def) {
            const g = modeRef.current.ghostPos;
            renderer.setGhostPreview(true, def.meshKind, g.x, g.y, g.z, modeRef.current.rotY);
          }
        } else {
          renderer.setGhostPreview(false, 'block', 0, 0, 0, 0);
        }

        // Footsteps, the engine note and the ambience bed.
        if (player) {
          updateFootsteps(worldRef.current, player, frameDt);
        }
        const driving = player?.vehicleId
          ? worldRef.current.vehicles.find((v) => v.id === player.vehicleId)
          : undefined;
        if (driving) {
          kartEngine.start();
          const topSpeed = 28;
          kartEngine.update(
            Math.min(1, Math.abs(driving.speed) / topSpeed),
            driving.boosting,
            Math.min(1, Math.abs(driving.speed) / topSpeed),
          );
        } else {
          kartEngine.stop();
        }
        ambience.update(performance.now());

        const activeGearId =
          player && player.gearIds.length > 0
            ? player.gearIds[player.activeGearIndex % player.gearIds.length]
            : null;
        renderer.cameraRig.setAimState(player?.adsBlend ?? 0, activeGearId === 'sniper');

        renderer.syncAndRender(
          frameDt,
          inputRef.current.cameraYaw,
          inputRef.current.cameraPitch,
          loopRef.current.alpha,
        );

        uiCounter++;
        if (uiCounter % 3 === 0) {
          setFps(loopRef.current.fps);
          setGamepadConnected(inputRef.current.gamepadConnected);
          setTickVersion((v) => (v + 1) % 1000000);

          const obj = worldRef.current.hud.objective;
          if (obj && obj.active && player) {
            const proj = renderer.cameraRig.projectToScreen(
              obj.position,
              window.innerWidth,
              window.innerHeight,
            );
            const distM = Math.round(
              Math.hypot(
                obj.position.x - player.position.x,
                obj.position.y - player.position.y,
                obj.position.z - player.position.z,
              ),
            );
            setObjectiveScreen({
              label: obj.label,
              distanceMeters: distM,
              x: proj.x,
              y: proj.y,
              visible: proj.visible,
            });
          } else {
            setObjectiveScreen(null);
          }
        }
      }

      renderer.scheduleNextFrame(tick);
    };

    renderer.scheduleNextFrame(tick);

    return () => {
      window.removeEventListener('resize', onResize);
      detachInput();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [buildContext, launchSession]);

  useEffect(() => {
    document.documentElement.style.setProperty('--clay-accent', accentColor);
    rendererRef.current?.setAccentColor(accentColor);
  }, [accentColor]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    rendererRef.current?.setTimeOfDay(timeOfDay);
    ambience.setTime(timeOfDay);
    try {
      localStorage.setItem('clay_dark_mode', darkMode ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [darkMode, timeOfDay]);

  const activeManifest = defaultRegistry.getGame(activeGameId) ?? defaultRegistry.games[0];
  const activePlace = defaultRegistry.getPlace(activePlaceId) ?? defaultRegistry.places[0];
  const creativeTiles: TileDefinition[] = defaultRegistry.tiles;

  const handleLoadSavedMap = (saved: SavedPlaceFile, openEd = false) => {
    setMapLibraryOpen(false);
    const targetMode = openEd ? 'creative' : activeGameId;
    launchSession(targetMode, saved.id || activePlace.id, saved.seed, openEd, saved);
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#E6E4DF] dark:bg-[#181B22]">
      {/* Dedicated isolated WebGL canvas container */}
      <div ref={canvasMountRef} className="fixed inset-0 h-full w-full" />

      {screen === 'play' && (
        <HUD
          world={worldRef.current}
          manifest={activeManifest}
          fps={fps}
          cameraMode={cameraMode}
          cameraYaw={inputRef.current.cameraYaw}
          accentColor={accentColor}
          tickVersion={tickVersion}
          darkMode={darkMode}
          musicOn={musicOn}
          gamepadConnected={gamepadConnected}
          lanRoomCode={lanRoom?.code ?? null}
          lanPeerCount={lanPeers.length}
          objectiveScreen={objectiveScreen}
          creativeTiles={creativeTiles}
          selectedTileId={selectedCreativeTile}
          creativeRotY={creativeRotY}
          onSelectCreativeTile={(tileId) => {
            setSelectedCreativeTile(tileId);
            modeRef.current.onEvent(
              { type: 'creative:select_tile', payload: { tileId } },
              buildContext(worldRef.current),
            );
          }}
          onRotateCreativeTile={() => {
            modeRef.current.onEvent({ type: 'creative:rotate' }, buildContext(worldRef.current));
            if (modeRef.current instanceof CreativeGameMode) {
              setCreativeRotY(modeRef.current.rotY);
            }
          }}
          onCycleCamera={() => {
            if (!rendererRef.current) return;
            const next = rendererRef.current.cameraRig.cycleMode(activeManifest.allowedCameras);
            setCameraMode(next);
          }}
          onToggleDarkMode={toggleDarkMode}
          onToggleMusic={toggleMusic}
          onOpenPause={() => setPaused(true)}
          onOpenEditor={() => setEditorOpen((o) => !o)}
          onOpenMaps={() => setMapLibraryOpen(true)}
          onOpenLan={() => setLanModalOpen(true)}
          onOpenSettings={(tab = 'guide') => setSettingsTab(tab)}
          onRestart={() =>
            launchSession(
              activeGameId,
              activePlaceId,
              activeSeed,
              editorOpen,
              customPlaceSnapshotRef.current,
            )
          }
          onRtsTrain={(kind) => {
            const eventType =
              kind === 'worker'
                ? 'rts:train_worker'
                : kind === 'tank'
                  ? 'rts:train_tank'
                  : 'rts:train_soldier';
            modeRef.current.onEvent({ type: eventType }, buildContext(worldRef.current));
          }}
          onRtsBuild={(kind: RtsBuildingKind) => {
            modeRef.current.onEvent(
              { type: 'rts:set_build', payload: { kind } },
              buildContext(worldRef.current),
            );
          }}
          onRtsSelectAll={() => {
            modeRef.current.onEvent({ type: 'rts:select_all' }, buildContext(worldRef.current));
          }}
          onRtsAttackMove={() => {
            modeRef.current.onEvent({ type: 'rts:attack_move' }, buildContext(worldRef.current));
          }}
          onToggleOpenWorld={() => {
            worldRef.current.grid.openWorld = !worldRef.current.grid.openWorld;
            setTickVersion((v) => v + 1);
          }}
          onSaveCreative={() => {
            const saved = buildSavedMapFromWorld(activePlace.name, activePlace, worldRef.current);
            saveLocalMap(saved);
            void saveServerMap(saved);
            worldRef.current.hud.statusBanner = `Saved "${saved.name}" (${saved.overrides.length} tiles)`;
          }}
          onTouchStick={(x, z) => inputRef.current.setVirtualStick(x, z)}
          onTouchAction={(act, down) => inputRef.current.setVirtualAction(act, down)}
          onSelectWeapon={(slotIdx) => {
            const p = worldRef.current.getPlayerActor();
            if (!p || slotIdx < 0 || slotIdx >= p.gearIds.length) return;
            p.activeGearIndex = slotIdx;
            const gDef = defaultRegistry.getGear(p.gearIds[slotIdx]);
            p.ammoInMag = gDef?.magSize ?? 0;
            p.reloadingTimer = 0;
            setTickVersion((v) => v + 1);
          }}
        />
      )}

      {screen === 'play' && editorOpen && (
        <EditorPanel
          registry={defaultRegistry}
          accentColor={accentColor}
          currentPlace={activePlace}
          currentSeed={activeSeed}
          selectedTileId={selectedCreativeTile}
          openWorld={worldRef.current.grid.openWorld}
          onSelectTile={(tileId) => {
            setSelectedCreativeTile(tileId);
            modeRef.current.onEvent(
              { type: 'creative:select_tile', payload: { tileId } },
              buildContext(worldRef.current),
            );
          }}
          onRegenerate={(genId, seed, heightProfile: HeightProfile) => {
            const updated: PlaceDefinition = {
              ...activePlace,
              generatorId: genId,
              defaultSeed: seed,
              heightProfile,
            };
            defaultRegistry.registerPlace(updated);
            launchSession(activeGameId, updated.id, seed, true);
          }}
          onToggleOpenWorld={() => {
            worldRef.current.grid.openWorld = !worldRef.current.grid.openWorld;
            setTickVersion((v) => v + 1);
          }}
          onAddZoneAtPlayer={(kind) => {
            const p = worldRef.current.getPlayerActor();
            if (!p) return;
            worldRef.current.zones.push({
              id: `${kind}_${Date.now()}`,
              kind,
              label: kind,
              x: Math.round(p.position.x),
              y: Math.round(p.position.y),
              z: Math.round(p.position.z),
              radius: 2.5,
            });
          }}
          onAddCustomTile={(tile) => {
            defaultRegistry.registerTile(tile);
            setTickVersion((v) => v + 1);
          }}
          onSavePlace={(name) => {
            const saved = buildSavedMapFromWorld(name, activePlace, worldRef.current);
            saveLocalMap(saved);
            void saveServerMap(saved);
            const newPlace = savedMapToPlaceDefinition(saved);
            defaultRegistry.registerPlace(newPlace);
            customPlaceSnapshotRef.current = saved;
            setActivePlaceId(newPlace.id);
          }}
          onExportJson={() =>
            JSON.stringify(
              serializePlaceFile(activePlace, worldRef.current.seed, worldRef.current.grid),
              null,
              2,
            )
          }
          onImportJson={(jsonText) => {
            const parsed = deserializePlaceFile(jsonText);
            worldRef.current.grid.tiles.clear();
            worldRef.current.grid.openWorld = parsed.openWorld;
            for (const ov of parsed.overrides) {
              worldRef.current.grid.tiles.set(tileKey(ov.x, ov.y, ov.z), ov);
            }
            worldRef.current.tilesDirty = true;
          }}
          onOpenMapLibrary={() => setMapLibraryOpen(true)}
          onClose={() => setEditorOpen(false)}
        />
      )}

      {screen === 'play' && paused && (
        <PauseModal
          gameName={activeManifest.name}
          placeName={activePlace.name}
          seed={activeSeed}
          cameraMode={cameraMode}
          accentColor={accentColor}
          darkMode={darkMode}
          musicOn={musicOn}
          lanRoomCode={lanRoom?.code ?? null}
          onResume={() => setPaused(false)}
          onRestart={() =>
            launchSession(
              activeGameId,
              activePlaceId,
              activeSeed,
              editorOpen,
              customPlaceSnapshotRef.current,
            )
          }
          onCycleCamera={() => {
            if (!rendererRef.current) return;
            const next = rendererRef.current.cameraRig.cycleMode(activeManifest.allowedCameras);
            setCameraMode(next);
          }}
          onToggleDarkMode={toggleDarkMode}
          onToggleMusic={toggleMusic}
          onOpenEditor={() => {
            setPaused(false);
            setEditorOpen(true);
          }}
          onOpenCatalog={() => {
            setPaused(false);
            setScreen('catalog');
          }}
          onOpenMaps={() => {
            setPaused(false);
            setMapLibraryOpen(true);
          }}
          onOpenLan={() => {
            setPaused(false);
            setLanModalOpen(true);
          }}
          onOpenSettings={(tab = 'guide') => {
            setPaused(false);
            setSettingsTab(tab);
          }}
          onExitHome={() => {
            setPaused(false);
            setEditorOpen(false);
            setScreen('home');
          }}
        />
      )}

      {screen === 'home' && (
        <HomeMenu
          registry={defaultRegistry}
          accentColor={accentColor}
          activeCharacterId={activeCharacterId}
          selectedGameId={activeGameId}
          selectedPlaceId={activePlaceId}
          selectedSeed={activeSeed}
          darkMode={darkMode}
          musicOn={musicOn}
          lanRoomCode={lanRoom?.code ?? null}
          lanPeerCount={lanPeers.length}
          onChangeAccent={setAccentColor}
          onToggleDarkMode={toggleDarkMode}
          onToggleMusic={toggleMusic}
          onSelectGame={setActiveGameId}
          onSelectPlace={setActivePlaceId}
          onChangeSeed={setActiveSeed}
          placeParams={placeParams}
          onOpenPainter={() => setPainterOpen(true)}
          hasDrawnPath={Boolean(drawnPath)}
          onChangePlaceParams={(next) => {
            setPlaceParams(next.params);
            setActiveSeed(next.seed);
            setTimeOfDay(TIME_BY_KNOB[Math.max(0, Math.min(2, Math.round(next.params.time ?? 0)))]);
          }}
          onOpenCatalog={() => setScreen('catalog')}
          onOpenEditor={() => launchSession('creative', 'olive_press', 7, true)}
          onOpenLan={() => setLanModalOpen(true)}
          onOpenMaps={() => setMapLibraryOpen(true)}
          onOpenSettings={(tab = 'guide') => setSettingsTab(tab)}
          onPlay={(gId, pId, s) => launchSession(gId, pId, s, false)}
        />
      )}

      {screen === 'catalog' && (
        <Catalog
          registry={defaultRegistry}
          accentColor={accentColor}
          activeCharacterId={activeCharacterId}
          activePlaceId={activePlaceId}
          darkMode={darkMode}
          onUseCharacter={(charId) => {
            setActiveCharacterId(charId);
            charRef.current = charId;
            const player = worldRef.current.getPlayerActor();
            if (player) player.characterId = charId;
            setScreen('home');
          }}
          onPlayPlace={(placeId) => {
            const p = defaultRegistry.getPlace(placeId);
            const gId = p?.recommendedModes[0] ?? activeGameId;
            launchSession(gId, placeId, p?.defaultSeed ?? 7, false);
          }}
          onInspectTileInCreative={(tileId) => {
            setSelectedCreativeTile(tileId);
            launchSession('creative', 'olive_press', 7, false);
          }}
          onBack={() => setScreen('home')}
        />
      )}

      {settingsTab && (
        <SettingsGuideModal
          initialTab={settingsTab}
          inputManager={inputRef.current}
          accentColor={accentColor}
          onClose={() => setSettingsTab(null)}
        />
      )}

      {painterOpen && (
        <TrackPainter
          title={
            activeManifest.id === 'tower_defense'
              ? 'Draw the Creep Lane'
              : activeManifest.id === 'racing'
                ? 'Draw the Circuit'
                : 'Draw a Path'
          }
          hint={
            activeManifest.id === 'tower_defense'
              ? 'The creeps will walk the line you draw. Build your towers beside it.'
              : activeManifest.id === 'racing'
                ? 'A closed loop makes a circuit. The karts drive the line you draw.'
                : 'Draw a path through the place.'
          }
          bounds={{
            minX: 0,
            minZ: 0,
            maxX: worldRef.current.grid.width,
            maxZ: worldRef.current.grid.depth,
          }}
          referencePaths={activePlace.paths}
          value={drawnPath}
          accentColor={accentColor}
          onChange={setDrawnPath}
          onClose={() => setPainterOpen(false)}
        />
      )}

      {mapLibraryOpen && (
        <MapLibraryModal
          currentPlace={activePlace}
          world={worldRef.current}
          accentColor={accentColor}
          canSaveCurrent={screen === 'play' || worldRef.current.grid.tiles.size > 0}
          onLoadSavedMap={handleLoadSavedMap}
          onClose={() => setMapLibraryOpen(false)}
        />
      )}

      {lanModalOpen && (
        <LanModal
          registry={defaultRegistry}
          lanClient={lanRef.current}
          connected={lanConnected}
          currentRoom={lanRoom}
          selfPeerId={lanSelfPeerId}
          peers={lanPeers}
          rooms={lanRooms}
          chatMessages={lanChat}
          latencyMs={lanLatency}
          errorMsg={lanError}
          activeGameId={activeGameId}
          activePlaceId={activePlaceId}
          activeSeed={activeSeed}
          activeCharacterId={activeCharacterId}
          accentColor={accentColor}
          initialJoinCode={initialLanCode}
          onSendChat={(text) => lanRef.current.sendChat(text)}
          onHostLaunchMatch={() => {
            if (!lanRoom) return;
            lanRef.current.startMatch({
              gameId: lanRoom.gameId,
              placeId: lanRoom.placeId,
              seed: lanRoom.seed,
              customPlace: customPlaceSnapshotRef.current,
            });
          }}
          onClearError={() => setLanError(null)}
          onClose={() => setLanModalOpen(false)}
        />
      )}
    </div>
  );
}
