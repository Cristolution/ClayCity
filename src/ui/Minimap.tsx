import { useEffect, useRef } from 'react';
import type { WorldState } from '../core/world.ts';

interface MinimapProps {
  world: WorldState;
  accentColor: string;
  cameraYaw: number;
  tickVersion: number;
  darkMode: boolean;
}

export function Minimap({ world, accentColor, cameraYaw, tickVersion, darkMode }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 124;
    const half = size / 2;
    const scale = 1.9; // tuned for larger 32-52m arenas

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = darkMode ? '#1C2028' : '#E6E4DF';
    ctx.fillRect(0, 0, size, size);

    const player = world.getPlayerActor();
    const px = player ? player.position.x : world.grid.width * 0.5;
    const pz = player ? player.position.z : world.grid.depth * 0.5;

    // Rotate minimap around center so UP on minimap matches +camFwd (screen UP)
    const mapRot = cameraYaw - Math.PI;
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(mapRot);

    // Draw occupied tile footprints around player
    for (const t of world.grid.tiles.values()) {
      if (t.y > 2) continue;
      const dx = (t.x + 0.5 - px) * scale;
      const dz = (t.z + 0.5 - pz) * scale;
      if (Math.hypot(dx, dz) > half + 8) continue;
      const def = world.registry.getTile(t.tileId);
      const isRoad = def?.meshKind.startsWith('road_');
      if (darkMode) {
        ctx.fillStyle = isRoad ? '#2C323E' : '#586070';
      } else {
        ctx.fillStyle = isRoad ? '#D0CDC6' : '#9D9B95';
      }
      ctx.fillRect(dx - scale * 0.5, dz - scale * 0.5, scale + 0.4, scale + 0.4);
    }

    // Draw RTS base buildings / towers
    for (const p of world.props) {
      if (!p.active || !p.maxHealth) continue;
      const dx = (p.position.x - px) * scale;
      const dz = (p.position.z - pz) * scale;
      if (Math.hypot(dx, dz) > half + 6) continue;
      ctx.fillStyle = p.team === 'blue' ? accentColor : '#C95A49';
      const bSize = p.kind === 'hq' ? 6 : 4;
      ctx.fillRect(dx - bSize * 0.5, dz - bSize * 0.5, bSize, bSize);
    }

    // Draw vehicles
    for (const v of world.vehicles) {
      if (v.health <= 0) continue;
      const dx = (v.position.x - px) * scale;
      const dz = (v.position.z - pz) * scale;
      ctx.fillStyle = v.team === 'blue' ? accentColor : '#D96B27';
      ctx.fillRect(dx - 2.5, dz - 2.5, 5, 5);
    }

    // Draw enemy/ally actors
    for (const a of world.actors) {
      if (a.isPlayer || !a.alive) continue;
      const dx = (a.position.x - px) * scale;
      const dz = (a.position.z - pz) * scale;
      ctx.fillStyle = a.team === 'blue' ? accentColor : darkMode ? '#C95A49' : '#3E4142';
      ctx.beginPath();
      ctx.arc(dx, dz, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw objective marker clamped inside rim
    const obj = world.hud.objective;
    if (obj && obj.active) {
      const dx = (obj.position.x - px) * scale;
      const dz = (obj.position.z - pz) * scale;
      const dist = Math.hypot(dx, dz);
      const clampedR = Math.min(dist, half - 10);
      const ang = Math.atan2(dz, dx);
      const mx = Math.cos(ang) * clampedR;
      const my = Math.sin(ang) * clampedR;

      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(-mapRot);
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(-4, 3);
      ctx.lineTo(4, 3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // Draw player accent triangle at center facing relative to camera
    const yaw = player ? player.yaw : cameraYaw;
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(cameraYaw - yaw);
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(-4.2, 5);
    ctx.lineTo(0, 2.8);
    ctx.lineTo(4.2, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }, [world, accentColor, cameraYaw, tickVersion, darkMode]);

  return (
    <div
      className="relative rounded-full shadow-sm"
      style={{
        width: 124,
        height: 124,
        border: darkMode ? '2px solid #4A5160' : '2px solid #3E4142',
        backgroundColor: darkMode ? '#1C2028' : '#E6E4DF',
      }}
    >
      <canvas ref={canvasRef} width={124} height={124} className="block rounded-full" />
    </div>
  );
}
