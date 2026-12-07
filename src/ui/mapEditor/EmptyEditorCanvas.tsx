import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, ZoomIn, ZoomOut } from 'lucide-react';

const BASE_GRID_PX = 64;

/**
 * Lienzo vacío con cuadrícula para la Fase 0 del Editor de Mapas.
 * Soporta paneo (arrastrar) y zoom (rueda del ratón / botones), sin tocar el tablero de juego.
 */
export const EmptyEditorCanvas: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Fondo oscuro estilo Dungeondraft
      ctx.fillStyle = '#0b1120';
      ctx.fillRect(0, 0, w, h);

      const step = BASE_GRID_PX * camera.zoom;
      const originX = w / 2 + camera.x;
      const originY = h / 2 + camera.y;

      const startCol = Math.floor(-originX / step) - 1;
      const endCol = Math.ceil((w - originX) / step) + 1;
      const startRow = Math.floor(-originY / step) - 1;
      const endRow = Math.ceil((h - originY) / step) + 1;

      // Líneas secundarias (1 casilla)
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      for (let c = startCol; c <= endCol; c++) {
        if (c % 5 === 0) continue;
        const x = Math.round(originX + c * step) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let r = startRow; r <= endRow; r++) {
        if (r % 5 === 0) continue;
        const y = Math.round(originY + r * step) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Líneas principales (cada 5 casillas)
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1;
      for (let c = startCol; c <= endCol; c++) {
        if (c % 5 !== 0) continue;
        const x = Math.round(originX + c * step) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let r = startRow; r <= endRow; r++) {
        if (r % 5 !== 0) continue;
        const y = Math.round(originY + r * step) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Ejes centrales discretos en el origen (0, 0)
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.moveTo(originX, 0);
      ctx.lineTo(originX, h);
      ctx.moveTo(0, originY);
      ctx.lineTo(w, originY);
      ctx.stroke();

      ctx.restore();
    };

    draw();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(draw);
      ro.observe(container);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', draw);
    return () => window.removeEventListener('resize', draw);
  }, [camera]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: camera.x,
      origY: camera.y
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setCamera((curr) => ({
      ...curr,
      x: dragRef.current!.origX + dx,
      y: dragRef.current!.origY + dy
    }));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setCamera((curr) => ({
      ...curr,
      zoom: Math.max(0.25, Math.min(3, curr.zoom * factor))
    }));
  };

  return (
    <div ref={containerRef} className="flex-1 min-w-0 h-full relative overflow-hidden bg-slate-950">
      <canvas
        ref={canvasRef}
        aria-label="Lienzo del editor de mapas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className="w-full h-full block cursor-grab active:cursor-grabbing"
      />

      {/* Controles discretos de zoom y estado */}
      <div className="absolute bottom-4 right-4 flex items-center gap-1.5 bg-slate-900/90 border border-slate-700 rounded-lg px-2 py-1.5 shadow-xl text-xs text-slate-200 select-none">
        <button
          type="button"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.25, c.zoom / 1.2) }))}
          className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          title="Alejar"
          aria-label="Alejar lienzo"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono text-[11px] min-w-[44px] text-center">
          {Math.round(camera.zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(3, c.zoom * 1.2) }))}
          className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          title="Acercar"
          aria-label="Acercar lienzo"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />
        <button
          type="button"
          onClick={() => setCamera({ x: 0, y: 0, zoom: 1 })}
          className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          title="Centrar vista"
          aria-label="Centrar vista"
        >
          <Crosshair className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="absolute top-4 left-1/2 -translate-x-1/2 pointer-events-none px-3 py-1 rounded-full bg-slate-900/80 border border-slate-800 text-[11px] text-slate-400 select-none">
        Lienzo vacío con cuadrícula · Arrastra para mover · Rueda para zoom
      </div>
    </div>
  );
};
