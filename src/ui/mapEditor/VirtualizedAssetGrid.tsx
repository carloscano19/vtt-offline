import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Lock, Star } from 'lucide-react';
import type { EditorAssetRecord } from '../../db/dexie';
import type { EditorDirectoryHandleLike, FolderPermissionState } from '../../modules/mapEditor/localAssetIndexer';
import {
  localThumbnailService,
  ResolvedThumbnail
} from '../../modules/mapEditor/localThumbnailService';

interface VirtualizedAssetGridProps {
  assets: readonly EditorAssetRecord[];
  folderHandles: Readonly<Record<string, EditorDirectoryHandleLike | undefined>>;
  folderPermissions: Readonly<Record<string, FolderPermissionState | undefined>>;
  selectedAssetId: string | null;
  onSelectAsset: (asset: EditorAssetRecord) => void;
  onToggleFavorite: (asset: EditorAssetRecord, e: React.MouseEvent) => void;
}

const TILE_MIN_WIDTH = 96;
const TILE_GAP = 8;
const ROW_HEIGHT = 116;
const OVERSCAN_ROWS = 3;

interface AssetTileProps {
  asset: EditorAssetRecord;
  folderHandle: EditorDirectoryHandleLike | undefined;
  needsPermission: boolean;
  isSelected: boolean;
  onSelect: (asset: EditorAssetRecord) => void;
  onToggleFavorite: (asset: EditorAssetRecord, e: React.MouseEvent) => void;
}

const AssetTile: React.FC<AssetTileProps> = React.memo(
  ({ asset, folderHandle, needsPermission, isSelected, onSelect, onToggleFavorite }) => {
    const [thumb, setThumb] = useState<ResolvedThumbnail | null>(() =>
      localThumbnailService.getCachedThumbnailSync(asset.id)
    );

    useEffect(() => {
      let cancelled = false;
      const cached = localThumbnailService.getCachedThumbnailSync(asset.id);
      if (cached) {
        setThumb(cached);
        return;
      }
      setThumb(null);

      // Si el permiso está pendiente, aún podemos leer miniaturas cacheadas en IndexedDB
      const handleForRead = needsPermission ? undefined : folderHandle;
      localThumbnailService
        .getOrCreateThumbnail(asset, handleForRead)
        .then((res) => {
          if (!cancelled && res) {
            setThumb(res);
          }
        })
        .catch(() => {});

      return () => {
        cancelled = true;
      };
    }, [asset.id, asset.lastModified, folderHandle, needsPermission]);

    return (
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(asset)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(asset);
          }
        }}
        title={`${asset.cleanName}\n${asset.relativePath}`}
        className={`group relative rounded-lg border overflow-hidden flex flex-col bg-slate-900 transition-colors cursor-pointer select-none ${
          isSelected
            ? 'border-sky-400 ring-2 ring-sky-400/50 bg-sky-950/40'
            : 'border-slate-800 hover:border-slate-600'
        }`}
        style={{ height: `${ROW_HEIGHT - TILE_GAP}px` }}
      >
        {/* Fondo ajedrezado para apreciar transparencias PNG/WEBP */}
        <div
          className="flex-1 min-h-0 flex items-center justify-center p-1.5 relative overflow-hidden"
          style={{
            backgroundImage:
              'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
            backgroundSize: '12px 12px',
            backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0px',
            backgroundColor: '#0f172a'
          }}
        >
          {thumb ? (
            <img
              src={thumb.url}
              alt={asset.cleanName}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="max-w-full max-h-full object-contain pointer-events-none"
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-slate-500 gap-0.5">
              {needsPermission ? (
                <Lock className="w-4 h-4 text-amber-400/80" />
              ) : (
                <ImageIcon className="w-5 h-5 opacity-50" />
              )}
            </div>
          )}

          <button
            type="button"
            onClick={(e) => onToggleFavorite(asset, e)}
            aria-label={asset.isFavorite ? `Quitar ${asset.cleanName} de favoritos` : `Añadir ${asset.cleanName} a favoritos`}
            className={`absolute top-1 right-1 p-1 rounded-md transition-opacity cursor-pointer ${
              asset.isFavorite
                ? 'bg-amber-500/90 text-slate-950 opacity-100'
                : 'bg-slate-950/75 text-slate-400 hover:text-amber-300 opacity-0 group-hover:opacity-100 focus:opacity-100'
            }`}
            title={asset.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
          >
            <Star className={`w-3 h-3 ${asset.isFavorite ? 'fill-current' : ''}`} />
          </button>
        </div>

        <div className="px-1.5 py-1 bg-slate-950/90 border-t border-slate-800/80 text-[10px] text-slate-200 truncate font-medium">
          {asset.cleanName}
        </div>
      </div>
    );
  }
);

AssetTile.displayName = 'AssetTile';

/**
 * Cuadrícula virtualizada sin dependencias externas capaz de mostrar 100.000+ assets
 * manteniendo únicamente las filas visibles en el DOM.
 */
export const VirtualizedAssetGrid: React.FC<VirtualizedAssetGridProps> = ({
  assets,
  folderHandles,
  folderPermissions,
  selectedAssetId,
  onSelectAsset,
  onToggleFavorite
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 360, height: 420 });
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      setViewport({
        width: Math.max(120, el.clientWidth),
        height: Math.max(120, el.clientHeight)
      });
    };
    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  // Al cambiar el listado filtrado, volver arriba si el scroll queda fuera de rango
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (el.scrollTop > 0) {
      el.scrollTop = 0;
      setScrollTop(0);
    }
  }, [assets]);

  const columns = useMemo(() => {
    const innerWidth = Math.max(TILE_MIN_WIDTH, viewport.width - 16);
    return Math.max(2, Math.floor((innerWidth + TILE_GAP) / (TILE_MIN_WIDTH + TILE_GAP)));
  }, [viewport.width]);

  const totalRows = Math.ceil(assets.length / columns);
  const totalHeight = totalRows * ROW_HEIGHT;

  const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  const visibleRowCount = Math.ceil(viewport.height / ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const endRow = Math.min(totalRows, startRow + visibleRowCount);

  const visibleSlice = useMemo(() => {
    const startIndex = startRow * columns;
    const endIndex = Math.min(assets.length, endRow * columns);
    return assets.slice(startIndex, endIndex);
  }, [assets, startRow, endRow, columns]);

  return (
    <div
      ref={containerRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      data-virtualized-grid="true"
      style={{ overflowX: 'clip', overscrollBehavior: 'contain' }}
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-2 py-2"
    >
      <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            transform: `translateY(${startRow * ROW_HEIGHT}px)`,
            display: 'grid',
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: `${TILE_GAP}px`
          }}
        >
          {visibleSlice.map((asset) => (
            <AssetTile
              key={asset.id}
              asset={asset}
              folderHandle={folderHandles[asset.folderId]}
              needsPermission={folderPermissions[asset.folderId] !== 'granted'}
              isSelected={selectedAssetId === asset.id}
              onSelect={onSelectAsset}
              onToggleFavorite={onToggleFavorite}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
