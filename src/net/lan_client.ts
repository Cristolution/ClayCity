import { deserializePlaceFile } from '../core/serialization.ts';
import type { SavedPlaceFile, Vec3 } from '../core/types.ts';

export interface LanInterfaceInfo {
  iface: string;
  address: string;
}

export interface LanServerInfo {
  port: number;
  hostname: string;
  lanIps: LanInterfaceInfo[];
  clientIp: string;
  clientIsLan: boolean;
  activeRooms: number;
}

export interface LanRoomSummary {
  code: string;
  name: string;
  hostName: string;
  gameId: string;
  placeId: string;
  seed: number;
  playerCount: number;
  maxPlayers: number;
  lanOnly: boolean;
  started: boolean;
}

export interface LanPeerState {
  peerId: string;
  name: string;
  characterId: string;
  team: 'blue' | 'red';
  isHost: boolean;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  grounded: boolean;
  crouching: boolean;
  sprinting: boolean;
  activeMoveId: string | null;
  activeGearId: string | null;
  alive: boolean;
  kills: number;
  deaths: number;
}

export interface LanChatMessage {
  peerId: string;
  name: string;
  team: 'blue' | 'red';
  text: string;
  ts: number;
}

export interface LanTileEdit {
  x: number;
  y: number;
  z: number;
  tileId?: string;
  rotY?: number;
  removed?: boolean;
}

export interface LanCombatEvent {
  fromPeerId: string;
  kind: string;
  from?: Vec3;
  to?: Vec3;
  targetPeerId?: string;
  damage?: number;
}

export interface LanClientCallbacks {
  onStatusChange?: (connected: boolean) => void;
  onRoomsUpdated?: (rooms: LanRoomSummary[]) => void;
  onJoinedRoom?: (
    room: LanRoomSummary,
    selfPeerId: string,
    peers: LanPeerState[],
    tileEdits: LanTileEdit[],
    customPlace: SavedPlaceFile | null,
  ) => void;
  onLeftRoom?: () => void;
  onPeersChanged?: (peers: LanPeerState[], room: LanRoomSummary | null) => void;
  onMatchStarted?: (room: LanRoomSummary, customPlace: SavedPlaceFile | null) => void;
  onCombatEvent?: (evt: LanCombatEvent) => void;
  onTileEdit?: (edit: LanTileEdit) => void;
  onChatMessage?: (msg: LanChatMessage) => void;
  onLatency?: (ms: number) => void;
  onError?: (msg: string) => void;
}

export async function fetchLanInfo(): Promise<LanServerInfo | null> {
  try {
    const res = await fetch('/api/lan/info');
    if (!res.ok) return null;
    return (await res.json()) as LanServerInfo;
  } catch {
    return null;
  }
}

export async function fetchLanRooms(): Promise<LanRoomSummary[]> {
  try {
    const res = await fetch('/api/lan/rooms');
    if (!res.ok) return [];
    const data = (await res.json()) as { rooms?: LanRoomSummary[] };
    return Array.isArray(data.rooms) ? data.rooms : [];
  } catch {
    return [];
  }
}

export class LanClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private intentionalClose = false;
  private lastStateSentAt = 0;

  connected = false;
  selfPeerId: string | null = null;
  clientIsLan = true;
  clientIp = '';
  currentRoom: LanRoomSummary | null = null;
  peers = new Map<string, LanPeerState>();
  availableRooms: LanRoomSummary[] = [];
  latencyMs: number | null = null;
  callbacks: LanClientCallbacks = {};

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.intentionalClose = false;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/lan`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      this.callbacks.onStatusChange?.(true);
      this.startPingLoop();
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handleMessage(msg);
    };

    ws.onclose = () => {
      this.connected = false;
      this.stopPingLoop();
      this.callbacks.onStatusChange?.(false);
      if (!this.intentionalClose) {
        this.reconnectTimer = window.setTimeout(() => this.connect(), 2500);
      }
    };

    ws.onerror = () => {
      // handled by onclose
    };
  }

  disconnect(): void {
    this.intentionalClose = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPingLoop();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    this.currentRoom = null;
    this.peers.clear();
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', clientTime: performance.now() });
    }, 5000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  refreshRooms(): void {
    this.send({ type: 'room:list' });
  }

  createRoom(opts: {
    roomName: string;
    playerName: string;
    characterId: string;
    gameId: string;
    placeId: string;
    seed: number;
    maxPlayers?: number;
    lanOnly?: boolean;
    customPlace?: SavedPlaceFile | null;
  }): void {
    this.send({
      type: 'room:create',
      ...opts,
      customPlace: opts.customPlace ?? undefined,
    });
  }

  joinRoom(code: string, playerName: string, characterId: string): void {
    this.send({
      type: 'room:join',
      code: code.trim().toUpperCase(),
      playerName,
      characterId,
    });
  }

  leaveRoom(): void {
    this.send({ type: 'room:leave' });
    this.currentRoom = null;
    this.peers.clear();
    this.callbacks.onLeftRoom?.();
  }

  startMatch(opts: {
    gameId: string;
    placeId: string;
    seed: number;
    customPlace?: SavedPlaceFile | null;
  }): void {
    this.send({
      type: 'room:start',
      ...opts,
      customPlace: opts.customPlace ?? undefined,
    });
  }

  sendPlayerState(state: Omit<LanPeerState, 'peerId' | 'name' | 'isHost'>): void {
    if (!this.currentRoom || !this.connected) return;
    const now = performance.now();
    if (now - this.lastStateSentAt < 45) return; // ~22 Hz network tick
    this.lastStateSentAt = now;
    this.send({
      type: 'player:state',
      ...state,
    });
  }

  sendCombatEvent(evt: Omit<LanCombatEvent, 'fromPeerId'>): void {
    if (!this.currentRoom || !this.connected) return;
    this.send({ type: 'combat:event', ...evt });
  }

  sendTilePlace(x: number, y: number, z: number, tileId: string, rotY: number): void {
    if (!this.currentRoom || !this.connected) return;
    this.send({ type: 'tile:place', x, y, z, tileId, rotY });
  }

  sendTileRemove(x: number, y: number, z: number): void {
    if (!this.currentRoom || !this.connected) return;
    this.send({ type: 'tile:remove', x, y, z });
  }

  sendChat(text: string): void {
    if (!this.currentRoom || !this.connected) return;
    this.send({ type: 'chat:send', text });
  }

  private handleMessage(msg: Record<string, unknown>): void {
    switch (msg.type) {
      case 'hello': {
        this.selfPeerId = typeof msg.peerId === 'string' ? msg.peerId : null;
        this.clientIp = typeof msg.clientIp === 'string' ? msg.clientIp : '';
        this.clientIsLan = Boolean(msg.clientIsLan ?? true);
        if (Array.isArray(msg.rooms)) {
          this.availableRooms = msg.rooms as LanRoomSummary[];
          this.callbacks.onRoomsUpdated?.(this.availableRooms);
        }
        break;
      }
      case 'pong': {
        if (typeof msg.clientTime === 'number') {
          this.latencyMs = Math.max(1, Math.round(performance.now() - msg.clientTime));
          this.callbacks.onLatency?.(this.latencyMs);
        }
        break;
      }
      case 'room:list': {
        if (Array.isArray(msg.rooms)) {
          this.availableRooms = msg.rooms as LanRoomSummary[];
          this.callbacks.onRoomsUpdated?.(this.availableRooms);
        }
        break;
      }
      case 'room:joined': {
        const room = msg.room as LanRoomSummary;
        this.selfPeerId = typeof msg.peerId === 'string' ? msg.peerId : this.selfPeerId;
        this.currentRoom = room;
        this.peers.clear();
        const peerList = Array.isArray(msg.peers) ? (msg.peers as LanPeerState[]) : [];
        for (const p of peerList) this.peers.set(p.peerId, p);
        const edits = Array.isArray(msg.tileEdits) ? (msg.tileEdits as LanTileEdit[]) : [];
        const customPlace = msg.customPlace ? (msg.customPlace as SavedPlaceFile) : null;
        this.callbacks.onJoinedRoom?.(room, this.selfPeerId ?? '', peerList, edits, customPlace);
        this.callbacks.onPeersChanged?.(peerList, room);
        break;
      }
      case 'room:left': {
        this.currentRoom = null;
        this.peers.clear();
        if (Array.isArray(msg.rooms)) {
          this.availableRooms = msg.rooms as LanRoomSummary[];
          this.callbacks.onRoomsUpdated?.(this.availableRooms);
        }
        this.callbacks.onLeftRoom?.();
        break;
      }
      case 'peer:joined': {
        const peer = msg.peer as LanPeerState;
        const room = (msg.room as LanRoomSummary) ?? this.currentRoom;
        if (room) this.currentRoom = room;
        if (peer && peer.peerId) this.peers.set(peer.peerId, peer);
        this.callbacks.onPeersChanged?.(Array.from(this.peers.values()), this.currentRoom);
        break;
      }
      case 'peer:left': {
        const peerId = typeof msg.peerId === 'string' ? msg.peerId : '';
        const hostPeerId = typeof msg.hostPeerId === 'string' ? msg.hostPeerId : '';
        if (peerId) this.peers.delete(peerId);
        for (const p of this.peers.values()) {
          p.isHost = p.peerId === hostPeerId;
        }
        if (msg.room) this.currentRoom = msg.room as LanRoomSummary;
        this.callbacks.onPeersChanged?.(Array.from(this.peers.values()), this.currentRoom);
        break;
      }
      case 'peer:state': {
        const peer = msg.peer as LanPeerState;
        if (peer && peer.peerId) {
          this.peers.set(peer.peerId, peer);
        }
        break;
      }
      case 'room:started': {
        const room = msg.room as LanRoomSummary;
        this.currentRoom = room;
        const customPlace = msg.customPlace ? (msg.customPlace as SavedPlaceFile) : null;
        this.callbacks.onMatchStarted?.(room, customPlace);
        break;
      }
      case 'combat:event': {
        this.callbacks.onCombatEvent?.({
          fromPeerId: String(msg.fromPeerId ?? ''),
          kind: String(msg.kind ?? 'fire'),
          from: msg.from as Vec3 | undefined,
          to: msg.to as Vec3 | undefined,
          targetPeerId: typeof msg.targetPeerId === 'string' ? msg.targetPeerId : undefined,
          damage: typeof msg.damage === 'number' ? msg.damage : 0,
        });
        break;
      }
      case 'tile:place': {
        this.callbacks.onTileEdit?.({
          x: Number(msg.x),
          y: Number(msg.y),
          z: Number(msg.z),
          tileId: String(msg.tileId ?? 'block'),
          rotY: Number(msg.rotY ?? 0),
          removed: false,
        });
        break;
      }
      case 'tile:remove': {
        this.callbacks.onTileEdit?.({
          x: Number(msg.x),
          y: Number(msg.y),
          z: Number(msg.z),
          removed: true,
        });
        break;
      }
      case 'chat:message': {
        this.callbacks.onChatMessage?.({
          peerId: String(msg.peerId ?? ''),
          name: String(msg.name ?? 'Player'),
          team: msg.team === 'red' ? 'red' : 'blue',
          text: String(msg.text ?? ''),
          ts: Number(msg.ts ?? Date.now()),
        });
        break;
      }
      case 'error': {
        this.callbacks.onError?.(String(msg.message ?? 'LAN connection error'));
        break;
      }
    }
  }
}

export function parseSavedMapSafe(jsonText: string): SavedPlaceFile {
  return deserializePlaceFile(jsonText);
}
