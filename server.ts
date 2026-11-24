import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(__dirname, '.clay_data');
const MAPS_FILE = path.resolve(DATA_DIR, 'maps.json');
const MAX_SAVED_MAPS = 64;
const MAX_TILE_OVERRIDES = 12000;

interface SavedMapRecord {
  version: 1;
  id: string;
  name: string;
  savedAt: number;
  generatorId: string;
  seed: number;
  gridWidth: number;
  gridDepth: number;
  heightProfile: string;
  openWorld: boolean;
  zones: unknown[];
  paths: unknown[];
  overrides: Array<{ x: number; y: number; z: number; tileId: string; rotY: number }>;
}

interface LanPeer {
  peerId: string;
  name: string;
  characterId: string;
  team: 'blue' | 'red';
  isHost: boolean;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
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
  ws: WebSocket;
  lastHeartbeat: number;
  roomCode: string | null;
}

interface LanRoom {
  code: string;
  name: string;
  hostPeerId: string;
  gameId: string;
  placeId: string;
  seed: number;
  maxPlayers: number;
  lanOnly: boolean;
  started: boolean;
  customPlace?: unknown;
  peers: Map<string, LanPeer>;
  tileEdits: Map<string, { x: number; y: number; z: number; tileId?: string; rotY?: number; removed?: boolean }>;
  createdAt: number;
}

function normalizeIp(raw: string | undefined): string {
  if (!raw) return '';
  let ip = raw.trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);
  return ip;
}

function isPrivateOrLanIp(raw: string | undefined): boolean {
  const ip = normalizeIp(raw);
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true; // IPv6 ULA / Link-Local

  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 169 && b === 254) return true; // Link-local
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  if (a === 127) return true;
  return false;
}

function getClientIp(req: http.IncomingMessage): string {
  const socketIp = normalizeIp(req.socket?.remoteAddress);
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0 && isPrivateOrLanIp(socketIp)) {
    return normalizeIp(fwd.split(',')[0]);
  }
  return socketIp;
}

function getLocalLanIpv4Addresses(): Array<{ iface: string; address: string }> {
  const results: Array<{ iface: string; address: string }> = [];
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        results.push({ iface: name, address: info.address });
      }
    }
  }
  return results;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readSavedMaps(): SavedMapRecord[] {
  ensureDataDir();
  if (!fs.existsSync(MAPS_FILE)) return [];
  try {
    const raw = fs.readFileSync(MAPS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedMapRecord[]) : [];
  } catch {
    return [];
  }
}

function writeSavedMaps(maps: SavedMapRecord[]): void {
  ensureDataDir();
  const safePath = path.resolve(MAPS_FILE);
  if (!safePath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Unsafe storage path');
  }
  fs.writeFileSync(safePath, JSON.stringify(maps, null, 2), 'utf8');
}

function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function sanitizeText(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, maxLen) : fallback;
}

function finiteNum(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function validateSavedMap(body: unknown): SavedMapRecord | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.version !== 1 || !Array.isArray(b.overrides) || b.overrides.length > MAX_TILE_OVERRIDES) {
    return null;
  }
  const name = sanitizeText(b.name, 'Custom Clay Map', 64);
  const id = sanitizeId(typeof b.id === 'string' && b.id ? b.id : `${name}_${Date.now()}`) || `map_${Date.now()}`;
  const overrides: SavedMapRecord['overrides'] = [];
  for (const item of b.overrides) {
    if (!item || typeof item !== 'object') return null;
    const t = item as Record<string, unknown>;
    const x = Math.round(finiteNum(t.x, NaN));
    const y = Math.round(finiteNum(t.y, NaN));
    const z = Math.round(finiteNum(t.z, NaN));
    const rotY = Math.round(finiteNum(t.rotY, 0)) % 4;
    const tileId = sanitizeText(t.tileId, '', 48);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !tileId) return null;
    overrides.push({ x, y, z, tileId, rotY: ((rotY % 4) + 4) % 4 });
  }
  return {
    version: 1,
    id,
    name,
    savedAt: Date.now(),
    generatorId: sanitizeText(b.generatorId, 'mediterranean_wfc', 48),
    seed: Math.max(1, Math.round(finiteNum(b.seed, 7))),
    gridWidth: Math.min(96, Math.max(12, Math.round(finiteNum(b.gridWidth, 32)))),
    gridDepth: Math.min(96, Math.max(12, Math.round(finiteNum(b.gridDepth, 32)))),
    heightProfile: sanitizeText(b.heightProfile, 'terraced', 24),
    openWorld: Boolean(b.openWorld),
    zones: Array.isArray(b.zones) ? b.zones.slice(0, 64) : [],
    paths: Array.isArray(b.paths) ? b.paths.slice(0, 32) : [],
    overrides,
  };
}

function generateRoomCode(existing: Map<string, LanRoom>): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `L${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

function serializePeerPublic(p: LanPeer) {
  return {
    peerId: p.peerId,
    name: p.name,
    characterId: p.characterId,
    team: p.team,
    isHost: p.isHost,
    position: p.position,
    velocity: p.velocity,
    yaw: p.yaw,
    pitch: p.pitch,
    health: p.health,
    maxHealth: p.maxHealth,
    grounded: p.grounded,
    crouching: p.crouching,
    sprinting: p.sprinting,
    activeMoveId: p.activeMoveId,
    activeGearId: p.activeGearId,
    alive: p.alive,
    kills: p.kills,
    deaths: p.deaths,
  };
}

function serializeRoomSummary(r: LanRoom) {
  const host = r.peers.get(r.hostPeerId);
  return {
    code: r.code,
    name: r.name,
    hostName: host?.name ?? 'Host',
    gameId: r.gameId,
    placeId: r.placeId,
    seed: r.seed,
    playerCount: r.peers.size,
    maxPlayers: r.maxPlayers,
    lanOnly: r.lanOnly,
    started: r.started,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const rooms = new Map<string, LanRoom>();
  let peerSeq = 1;

  // --- REST API: LAN Info & Rooms ---
  app.get('/api/lan/info', (req, res) => {
    const clientIp = getClientIp(req);
    const interfaces = getLocalLanIpv4Addresses();
    res.json({
      port: PORT,
      hostname: os.hostname(),
      lanIps: interfaces,
      clientIp,
      clientIsLan: isPrivateOrLanIp(clientIp),
      activeRooms: rooms.size,
    });
  });

  app.get('/api/lan/rooms', (_req, res) => {
    res.json({
      rooms: Array.from(rooms.values()).map(serializeRoomSummary),
    });
  });

  // --- REST API: Shared / Saved Maps ---
  app.get('/api/maps', (_req, res) => {
    const maps = readSavedMaps();
    res.json({ maps });
  });

  app.post('/api/maps', (req, res) => {
    const validated = validateSavedMap(req.body);
    if (!validated) {
      res.status(400).json({ error: 'Invalid Clay Engine map payload.' });
      return;
    }
    const existing = readSavedMaps();
    const idx = existing.findIndex((m) => m.id === validated.id);
    if (idx >= 0) {
      existing[idx] = validated;
    } else {
      existing.unshift(validated);
      if (existing.length > MAX_SAVED_MAPS) {
        existing.length = MAX_SAVED_MAPS;
      }
    }
    writeSavedMaps(existing);
    res.status(201).json({ map: validated });
  });

  app.delete('/api/maps/:id', (req, res) => {
    const id = sanitizeId(req.params.id || '');
    if (!id) {
      res.status(400).json({ error: 'Invalid map ID.' });
      return;
    }
    const existing = readSavedMaps();
    const next = existing.filter((m) => m.id !== id);
    writeSavedMaps(next);
    res.json({ deleted: next.length !== existing.length });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/lan', maxPayload: 256 * 1024 });

  function sendJson(ws: WebSocket, msg: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function broadcastRoom(room: LanRoom, msg: unknown, excludePeerId?: string): void {
    const text = JSON.stringify(msg);
    for (const p of room.peers.values()) {
      if (p.peerId !== excludePeerId && p.ws.readyState === WebSocket.OPEN) {
        p.ws.send(text);
      }
    }
  }

  function removePeerFromRoom(peer: LanPeer): void {
    if (!peer.roomCode) return;
    const room = rooms.get(peer.roomCode);
    peer.roomCode = null;
    if (!room) return;
    room.peers.delete(peer.peerId);
    if (room.peers.size === 0) {
      rooms.delete(room.code);
      return;
    }
    if (room.hostPeerId === peer.peerId) {
      const nextHost = room.peers.values().next().value as LanPeer | undefined;
      if (nextHost) {
        nextHost.isHost = true;
        room.hostPeerId = nextHost.peerId;
      }
    }
    broadcastRoom(room, {
      type: 'peer:left',
      peerId: peer.peerId,
      hostPeerId: room.hostPeerId,
      room: serializeRoomSummary(room),
    });
  }

  wss.on('connection', (ws, req) => {
    const clientIp = getClientIp(req);
    const peerId = `peer_${peerSeq++}`;
    const peer: LanPeer = {
      peerId,
      name: `Player ${peerSeq - 1}`,
      characterId: 'clay_knight',
      team: 'blue',
      isHost: false,
      position: { x: 8, y: 0, z: 8 },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0,
      health: 100,
      maxHealth: 100,
      grounded: true,
      crouching: false,
      sprinting: false,
      activeMoveId: null,
      activeGearId: null,
      alive: true,
      kills: 0,
      deaths: 0,
      ws,
      lastHeartbeat: Date.now(),
      roomCode: null,
    };

    sendJson(ws, {
      type: 'hello',
      peerId,
      clientIp,
      clientIsLan: isPrivateOrLanIp(clientIp),
      rooms: Array.from(rooms.values()).map(serializeRoomSummary),
    });

    ws.on('message', (raw) => {
      peer.lastHeartbeat = Date.now();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'ping': {
          sendJson(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
          break;
        }

        case 'room:list': {
          sendJson(ws, {
            type: 'room:list',
            rooms: Array.from(rooms.values()).map(serializeRoomSummary),
          });
          break;
        }

        case 'room:create': {
          removePeerFromRoom(peer);
          const lanOnly = msg.lanOnly !== false;
          if (lanOnly && !isPrivateOrLanIp(clientIp)) {
            sendJson(ws, {
              type: 'error',
              message:
                'Strict LAN mode blocks public IPs. Switch off "LAN Subnet Only" if testing across a cloud proxy.',
            });
            return;
          }
          const code = generateRoomCode(rooms);
          peer.name = sanitizeText(msg.playerName, 'Host', 24);
          peer.characterId = sanitizeText(msg.characterId, 'clay_knight', 32);
          peer.isHost = true;
          peer.team = 'blue';
          peer.roomCode = code;

          const room: LanRoom = {
            code,
            name: sanitizeText(msg.roomName, `${peer.name}'s LAN Match`, 40),
            hostPeerId: peer.peerId,
            gameId: sanitizeText(msg.gameId, 'tdm', 32),
            placeId: sanitizeText(msg.placeId, 'market_steps', 48),
            seed: Math.max(1, Math.round(finiteNum(msg.seed, 7))),
            maxPlayers: Math.min(12, Math.max(2, Math.round(finiteNum(msg.maxPlayers, 8)))),
            lanOnly,
            started: false,
            customPlace: msg.customPlace,
            peers: new Map([[peer.peerId, peer]]),
            tileEdits: new Map(),
            createdAt: Date.now(),
          };
          rooms.set(code, room);
          sendJson(ws, {
            type: 'room:joined',
            peerId: peer.peerId,
            room: serializeRoomSummary(room),
            peers: Array.from(room.peers.values()).map(serializePeerPublic),
            tileEdits: [],
            customPlace: room.customPlace ?? null,
          });
          break;
        }

        case 'room:join': {
          const code = sanitizeText(msg.code, '', 8).toUpperCase();
          const room = rooms.get(code);
          if (!room) {
            sendJson(ws, { type: 'error', message: `LAN Room "${code}" not found.` });
            return;
          }
          if (room.lanOnly && !isPrivateOrLanIp(clientIp)) {
            sendJson(ws, {
              type: 'error',
              message: `Room ${code} is restricted to local LAN network players.`,
            });
            return;
          }
          if (room.peers.size >= room.maxPlayers && !room.peers.has(peer.peerId)) {
            sendJson(ws, { type: 'error', message: `Room ${code} is full.` });
            return;
          }

          removePeerFromRoom(peer);
          peer.name = sanitizeText(msg.playerName, `Player ${peerSeq}`, 24);
          peer.characterId = sanitizeText(msg.characterId, 'clay_runner', 32);
          peer.isHost = false;
          const blueCount = Array.from(room.peers.values()).filter((p) => p.team === 'blue').length;
          const redCount = room.peers.size - blueCount;
          peer.team = blueCount <= redCount ? 'blue' : 'red';
          peer.roomCode = code;
          room.peers.set(peer.peerId, peer);

          sendJson(ws, {
            type: 'room:joined',
            peerId: peer.peerId,
            room: serializeRoomSummary(room),
            peers: Array.from(room.peers.values()).map(serializePeerPublic),
            tileEdits: Array.from(room.tileEdits.values()),
            customPlace: room.customPlace ?? null,
          });
          broadcastRoom(
            room,
            {
              type: 'peer:joined',
              peer: serializePeerPublic(peer),
              room: serializeRoomSummary(room),
            },
            peer.peerId,
          );
          break;
        }

        case 'room:leave': {
          removePeerFromRoom(peer);
          sendJson(ws, {
            type: 'room:left',
            rooms: Array.from(rooms.values()).map(serializeRoomSummary),
          });
          break;
        }

        case 'room:start': {
          if (!peer.roomCode) return;
          const room = rooms.get(peer.roomCode);
          if (!room || room.hostPeerId !== peer.peerId) return;
          room.gameId = sanitizeText(msg.gameId, room.gameId, 32);
          room.placeId = sanitizeText(msg.placeId, room.placeId, 48);
          room.seed = Math.max(1, Math.round(finiteNum(msg.seed, room.seed)));
          if (msg.customPlace !== undefined) room.customPlace = msg.customPlace;
          room.started = true;
          broadcastRoom(room, {
            type: 'room:started',
            room: serializeRoomSummary(room),
            customPlace: room.customPlace ?? null,
          });
          break;
        }

        case 'player:state': {
          if (!peer.roomCode) return;
          const room = rooms.get(peer.roomCode);
          if (!room) return;
          const pos = (msg.position ?? {}) as Record<string, unknown>;
          const vel = (msg.velocity ?? {}) as Record<string, unknown>;
          peer.position = {
            x: finiteNum(pos.x, peer.position.x),
            y: finiteNum(pos.y, peer.position.y),
            z: finiteNum(pos.z, peer.position.z),
          };
          peer.velocity = {
            x: finiteNum(vel.x, 0),
            y: finiteNum(vel.y, 0),
            z: finiteNum(vel.z, 0),
          };
          peer.yaw = finiteNum(msg.yaw, peer.yaw);
          peer.pitch = finiteNum(msg.pitch, peer.pitch);
          peer.health = finiteNum(msg.health, peer.health);
          peer.maxHealth = Math.max(1, finiteNum(msg.maxHealth, peer.maxHealth));
          peer.grounded = Boolean(msg.grounded);
          peer.crouching = Boolean(msg.crouching);
          peer.sprinting = Boolean(msg.sprinting);
          peer.activeMoveId = typeof msg.activeMoveId === 'string' ? msg.activeMoveId : null;
          peer.activeGearId = typeof msg.activeGearId === 'string' ? msg.activeGearId : null;
          peer.alive = msg.alive !== false;
          peer.kills = Math.max(0, Math.round(finiteNum(msg.kills, peer.kills)));
          peer.deaths = Math.max(0, Math.round(finiteNum(msg.deaths, peer.deaths)));
          if (typeof msg.characterId === 'string') {
            peer.characterId = sanitizeText(msg.characterId, peer.characterId, 32);
          }

          broadcastRoom(
            room,
            {
              type: 'peer:state',
              peer: serializePeerPublic(peer),
            },
            peer.peerId,
          );
          break;
        }

        case 'combat:event': {
          if (!peer.roomCode) return;
          const room = rooms.get(peer.roomCode);
          if (!room) return;
          broadcastRoom(
            room,
            {
              type: 'combat:event',
              fromPeerId: peer.peerId,
              kind: sanitizeText(msg.kind, 'fire', 24),
              from: msg.from,
              to: msg.to,
              targetPeerId: typeof msg.targetPeerId === 'string' ? msg.targetPeerId : undefined,
              damage: Math.min(200, Math.max(0, finiteNum(msg.damage, 0))),
            },
            peer.peerId,
          );
          break;
        }

        case 'tile:place': {
          if (!peer.roomCode) return;
          const room = rooms.get(peer.roomCode);
          if (!room) return;
          const x = Math.round(finiteNum(msg.x, NaN));
          const y = Math.round(finiteNum(msg.y, NaN));
          const z = Math.round(finiteNum(msg.z, NaN));
          const tileId = sanitizeText(msg.tileId, '', 48);
          const rotY = ((Math.round(finiteNum(msg.rotY, 0)) % 4) + 4) % 4;
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !tileId) return;
          const key = `${x},${y},${z}`;
          const edit = { x, y, z, tileId, rotY, removed: false };
          room.tileEdits.set(key, edit);
          broadcastRoom(room, { type: 'tile:place', fromPeerId: peer.peerId, ...edit }, peer.peerId);
          break;
        }

        case 'tile:remove': {
          if (!peer.roomCode) return;
          const room = rooms.get(peer.roomCode);
          if (!room) return;
          const x = Math.round(finiteNum(msg.x, NaN));
          const y = Math.round(finiteNum(msg.y, NaN));
          const z = Math.round(finiteNum(msg.z, NaN));
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
          const key = `${x},${y},${z}`;
          const edit = { x, y, z, removed: true };
          room.tileEdits.set(key, edit);
          broadcastRoom(room, { type: 'tile:remove', fromPeerId: peer.peerId, x, y, z }, peer.peerId);
          break;
        }

        case 'chat:send': {
          if (!peer.roomCode) return;
          const room = rooms.get(peer.roomCode);
          if (!room) return;
          const text = sanitizeText(msg.text, '', 160);
          if (!text) return;
          broadcastRoom(room, {
            type: 'chat:message',
            peerId: peer.peerId,
            name: peer.name,
            team: peer.team,
            text,
            ts: Date.now(),
          });
          break;
        }
      }
    });

    ws.on('close', () => {
      removePeerFromRoom(peer);
    });
  });

  // Periodic cleanup of stale disconnected sockets
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      for (const peer of room.peers.values()) {
        if (now - peer.lastHeartbeat > 60000 || peer.ws.readyState !== WebSocket.OPEN) {
          try {
            peer.ws.terminate();
          } catch {
            // ignore
          }
          removePeerFromRoom(peer);
        }
      }
    }
  }, 15000);
  cleanupTimer.unref();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    const ips = getLocalLanIpv4Addresses();
    console.log(`Clay Engine server listening on http://localhost:${PORT}`);
    if (ips.length > 0) {
      console.log(`LAN URLs: ${ips.map((i) => `http://${i.address}:${PORT}`).join(', ')}`);
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start Clay Engine server:', err);
  process.exit(1);
});
