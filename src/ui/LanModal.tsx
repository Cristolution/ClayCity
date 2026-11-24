import { Check, Copy, Play, RefreshCw, Send, Shield, Users, Wifi, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DataRegistry } from '../core/data_registry.ts';
import type {
  LanChatMessage,
  LanClient,
  LanPeerState,
  LanRoomSummary,
  LanServerInfo,
} from '../net/lan_client.ts';
import { fetchLanInfo } from '../net/lan_client.ts';

interface LanModalProps {
  registry: DataRegistry;
  lanClient: LanClient;
  connected: boolean;
  currentRoom: LanRoomSummary | null;
  selfPeerId: string | null;
  peers: LanPeerState[];
  rooms: LanRoomSummary[];
  chatMessages: LanChatMessage[];
  latencyMs: number | null;
  errorMsg: string | null;
  activeGameId: string;
  activePlaceId: string;
  activeSeed: number;
  activeCharacterId: string;
  accentColor: string;
  initialJoinCode?: string;
  onSendChat: (text: string) => void;
  onHostLaunchMatch: () => void;
  onClearError: () => void;
  onClose: () => void;
}

export function LanModal({
  registry,
  lanClient,
  connected,
  currentRoom,
  selfPeerId,
  peers,
  rooms,
  chatMessages,
  latencyMs,
  errorMsg,
  activeGameId,
  activePlaceId,
  activeSeed,
  activeCharacterId,
  accentColor,
  initialJoinCode = '',
  onSendChat,
  onHostLaunchMatch,
  onClearError,
  onClose,
}: LanModalProps) {
  const [lanInfo, setLanInfo] = useState<LanServerInfo | null>(null);
  const [playerName, setPlayerName] = useState(() => {
    try {
      return localStorage.getItem('clay_lan_name') || 'Player';
    } catch {
      return 'Player';
    }
  });
  const [roomName, setRoomName] = useState('Local Clay LAN');
  const [joinCode, setJoinCode] = useState(initialJoinCode);
  const [hostGameId, setHostGameId] = useState(activeGameId);
  const [hostPlaceId, setHostPlaceId] = useState(activePlaceId);
  const [hostSeed, setHostSeed] = useState(activeSeed);
  const [lanOnly, setLanOnly] = useState(true);
  const [chatInput, setChatInput] = useState('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    lanClient.connect();
    lanClient.refreshRooms();
    void fetchLanInfo().then(setLanInfo);
  }, [lanClient]);

  useEffect(() => {
    try {
      localStorage.setItem('clay_lan_name', playerName);
    } catch {
      // ignore
    }
  }, [playerName]);

  const isHost = Boolean(
    currentRoom && peers.find((p) => p.peerId === selfPeerId && p.isHost),
  );

  const primaryLanUrl =
    lanInfo && lanInfo.lanIps.length > 0
      ? `http://${lanInfo.lanIps[0].address}:${lanInfo.port}${currentRoom ? `/?lanRoom=${currentRoom.code}` : ''}`
      : `${window.location.origin}${currentRoom ? `/?lanRoom=${currentRoom.code}` : ''}`;

  const copyLink = (url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 1800);
  };

  const inputCls =
    'rounded-lg border border-[#222526]/15 bg-[#F8F7F4] px-3 py-2 text-xs text-[#222526] dark:border-[#EAE8E3]/15 dark:bg-[#1F232D] dark:text-[#EAE8E3]';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#222526]/45 p-4 dark:bg-black/65">
      <div className="flex max-h-[88vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[14px] border border-[#222526]/12 bg-[#F8F7F4] text-[#222526] shadow-2xl dark:border-[#EAE8E3]/14 dark:bg-[#1F232D] dark:text-[#EAE8E3]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222526]/10 px-6 py-4 dark:border-[#EAE8E3]/12">
          <div className="flex items-center gap-2.5">
            <Wifi className="h-4 w-4" style={{ color: accentColor }} />
            <h2 className="text-base font-bold">LAN Network Multiplayer</h2>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                connected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {connected ? `Connected${latencyMs ? ` · ${latencyMs} ms` : ''}` : 'Connecting...'}
            </span>
            {lanInfo && (
              <span className="rounded-md bg-[#E6E4DF] px-2 py-0.5 text-[11px] font-medium text-[#4A4945] dark:bg-[#2A2F3D] dark:text-[#C5C9D3]">
                {lanInfo.clientIsLan ? 'Local LAN Verified' : 'Relay / Preview Client'}
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#686661] hover:bg-[#E6E4DF] dark:text-[#A1A6B3] dark:hover:bg-[#2A2F3D]"
          >
            <X className="h-4 w-4" /> Close
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-6">
          {/* Local Network Address Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-3.5 text-xs dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
            <div>
              <div className="font-semibold">
                Share with players on your same Wi-Fi / Ethernet LAN:
              </div>
              <div className="font-mono-num mt-0.5 text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                {lanInfo && lanInfo.lanIps.length > 0
                  ? lanInfo.lanIps.map((i) => `${i.iface}: http://${i.address}:${lanInfo.port}`).join('  ·  ')
                  : window.location.origin}
              </div>
            </div>
            <button
              onClick={() => copyLink(primaryLanUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E6E4DF] px-3 py-1.5 text-xs font-semibold text-[#222526] hover:bg-[#D8D5CE] dark:bg-[#353B4C] dark:text-[#EAE8E3]"
            >
              {copiedUrl === primaryLanUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedUrl === primaryLanUrl ? 'Copied' : 'Copy LAN Invite URL'}
            </button>
          </div>

          {errorMsg && (
            <div className="flex items-center justify-between rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-300">
              <span>{errorMsg}</span>
              <button onClick={onClearError} className="ml-3 underline">
                Dismiss
              </button>
            </div>
          )}

          {!currentRoom ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Create Room */}
              <div className="flex flex-col gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <h3 className="text-sm font-bold">Host a LAN Match</h3>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                    Your Name
                    <input
                      type="text"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      className={inputCls}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                    Room Name
                    <input
                      type="text"
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      className={inputCls}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                    Game Mode
                    <select
                      value={hostGameId}
                      onChange={(e) => {
                        const gid = e.target.value;
                        setHostGameId(gid);
                        const gm = registry.getGame(gid);
                        if (gm) setHostPlaceId(gm.defaultPlaceId);
                      }}
                      className={inputCls}
                    >
                      {registry.games.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                    Place / Map
                    <select
                      value={hostPlaceId}
                      onChange={(e) => setHostPlaceId(e.target.value)}
                      className={inputCls}
                    >
                      {registry.places.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label className="flex flex-1 flex-col gap-1 text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                    Seed
                    <input
                      type="number"
                      value={hostSeed}
                      onChange={(e) => setHostSeed(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className={`font-mono-num ${inputCls}`}
                    />
                  </label>
                  <label className="mt-4 flex cursor-pointer items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={lanOnly}
                      onChange={(e) => setLanOnly(e.target.checked)}
                      style={{ accentColor }}
                    />
                    <Shield className="h-3.5 w-3.5 opacity-70" />
                    <span>LAN Subnet Only</span>
                  </label>
                </div>

                <button
                  onClick={() => {
                    onClearError();
                    lanClient.createRoom({
                      roomName,
                      playerName,
                      characterId: activeCharacterId,
                      gameId: hostGameId,
                      placeId: hostPlaceId,
                      seed: hostSeed,
                      lanOnly,
                    });
                  }}
                  style={{ backgroundColor: accentColor }}
                  className="mt-1 rounded-lg px-4 py-2.5 text-xs font-bold text-white"
                >
                  Create LAN Room
                </button>
              </div>

              {/* Join Room */}
              <div className="flex flex-col gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">Join LAN Room</h3>
                  <button
                    onClick={() => lanClient.refreshRooms()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#E6E4DF] px-2.5 py-1 text-[11px] font-semibold text-[#222526] dark:bg-[#353B4C] dark:text-[#EAE8E3]"
                  >
                    <RefreshCw className="h-3 w-3" /> Scan LAN
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Room Code (e.g. A4K9)"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    className={`font-mono-num flex-1 uppercase ${inputCls}`}
                  />
                  <button
                    onClick={() => {
                      if (!joinCode.trim()) return;
                      onClearError();
                      lanClient.joinRoom(joinCode, playerName, activeCharacterId);
                    }}
                    className="rounded-lg bg-[#222526] px-4 py-2 text-xs font-bold text-white dark:bg-[#353B4C]"
                  >
                    Join Code
                  </button>
                </div>

                <div className="text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                  Active Rooms on This LAN ({rooms.length})
                </div>
                <div className="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto">
                  {rooms.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[#222526]/15 p-4 text-center text-xs text-[#686661] dark:border-[#EAE8E3]/15 dark:text-[#A1A6B3]">
                      No LAN rooms hosted yet. Create one on the left or open another browser tab on the same network!
                    </div>
                  ) : (
                    rooms.map((r) => (
                      <div
                        key={r.code}
                        className="flex items-center justify-between rounded-lg border border-[#222526]/10 bg-[#F8F7F4] px-3 py-2 text-xs dark:border-[#EAE8E3]/10 dark:bg-[#1F232D]"
                      >
                        <div>
                          <div className="font-bold">
                            {r.name}{' '}
                            <span className="font-mono-num text-[11px] opacity-70">[{r.code}]</span>
                          </div>
                          <div className="text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                            Host: {r.hostName} · {r.gameId} ({r.placeId}) · {r.playerCount}/{r.maxPlayers}
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            onClearError();
                            lanClient.joinRoom(r.code, playerName, activeCharacterId);
                          }}
                          style={{ backgroundColor: accentColor }}
                          className="rounded-md px-3 py-1.5 text-[11px] font-bold text-white"
                        >
                          Join
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* In-Room Lobby */
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_320px]">
              <div className="flex flex-col gap-3 rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold text-[#686661] dark:text-[#A1A6B3]">
                      LAN Room Code: <span className="font-mono-num font-bold">{currentRoom.code}</span> ·{' '}
                      {currentRoom.lanOnly ? 'LAN Subnet Only' : 'Open Local Host'}
                    </div>
                    <h3 className="text-base font-bold">{currentRoom.name}</h3>
                    <div className="text-xs text-[#686661] dark:text-[#A1A6B3]">
                      Mode: {currentRoom.gameId} · Map: {currentRoom.placeId} · Seed #{currentRoom.seed}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {isHost && (
                      <button
                        onClick={onHostLaunchMatch}
                        style={{ backgroundColor: accentColor }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold text-white"
                      >
                        <Play className="h-3.5 w-3.5" /> Start / Sync Match
                      </button>
                    )}
                    <button
                      onClick={() => lanClient.leaveRoom()}
                      className="rounded-lg bg-[#E6E4DF] px-3 py-2 text-xs font-semibold text-[#222526] dark:bg-[#353B4C] dark:text-[#EAE8E3]"
                    >
                      Leave Room
                    </button>
                  </div>
                </div>

                <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#686661] dark:text-[#A1A6B3]">
                  <Users className="h-3.5 w-3.5" /> Connected LAN Players ({peers.length}/{currentRoom.maxPlayers})
                </div>

                <div className="flex flex-col gap-1.5">
                  {peers.map((p) => (
                    <div
                      key={p.peerId}
                      className="flex items-center justify-between rounded-lg border border-[#222526]/10 bg-[#F8F7F4] px-3 py-2 text-xs dark:border-[#EAE8E3]/10 dark:bg-[#1F232D]"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: p.team === 'blue' ? accentColor : '#D96B27' }}
                        />
                        <span className="font-bold">{p.name}</span>
                        {p.peerId === selfPeerId && (
                          <span className="rounded bg-[#222526]/10 px-1.5 py-0.5 text-[10px] dark:bg-white/10">
                            You
                          </span>
                        )}
                        {p.isHost && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            Host
                          </span>
                        )}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#686661] dark:text-[#A1A6B3]">
                        {p.characterId} · {p.team.toUpperCase()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live LAN Room Chat */}
              <div className="flex flex-col justify-between rounded-[10px] border border-[#222526]/10 bg-white p-4 dark:border-[#EAE8E3]/12 dark:bg-[#262B38]">
                <div className="text-xs font-bold">Room Chat</div>
                <div className="my-2 flex h-[220px] flex-col gap-1.5 overflow-y-auto rounded-lg bg-[#F8F7F4] p-2.5 text-xs dark:bg-[#1F232D]">
                  {chatMessages.length === 0 ? (
                    <div className="text-[#686661] dark:text-[#A1A6B3]">
                      {isHost
                        ? 'Waiting for players. Click Start / Sync Match whenever ready!'
                        : 'Connected to room. Waiting for Host to start or sync match...'}
                    </div>
                  ) : (
                    chatMessages.map((c, idx) => (
                      <div key={idx}>
                        <span
                          className="font-bold"
                          style={{ color: c.team === 'blue' ? accentColor : '#D96B27' }}
                        >
                          {c.name}:{' '}
                        </span>
                        <span>{c.text}</span>
                      </div>
                    ))
                  )}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatInput.trim()) return;
                    onSendChat(chatInput.trim());
                    setChatInput('');
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    placeholder="Say something on LAN..."
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    className={`flex-1 ${inputCls}`}
                  />
                  <button
                    type="submit"
                    style={{ backgroundColor: accentColor }}
                    className="rounded-lg px-3 py-1.5 text-white"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
