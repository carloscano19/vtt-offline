import React, { useEffect, useState } from 'react';
import { useGameStore } from '../../stores/useGameStore';
import { getAsset } from '../../db/dexie';
import { syncChannel } from '../../modules/sync/syncChannel';
import { getPartyPvColor, getPartyPvPercent } from '../../modules/combat/partyStatus';
import type { PartyMemberStatus } from '../../types/game';

const PartyMemberAvatar: React.FC<{ assetId?: string; name: string }> = ({ assetId, name }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!assetId) return;
    const unsubSync = syncChannel.onAssetDownloaded((downloadedId) => {
      if (downloadedId === assetId) setReloadTick((t) => t + 1);
    });
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ assetId?: string }>).detail;
      if (detail?.assetId === assetId) setReloadTick((t) => t + 1);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('vtt:asset-downloaded', onCustom);
    }
    return () => {
      unsubSync();
      if (typeof window !== 'undefined') {
        window.removeEventListener('vtt:asset-downloaded', onCustom);
      }
    };
  }, [assetId]);

  useEffect(() => {
    if (!assetId) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    getAsset(assetId)
      .then((asset) => {
        if (cancelled || !asset?.blob) return;
        if (asset.type === 'video' || asset.mimeType.startsWith('video/')) return;
        objectUrl = URL.createObjectURL(asset.blob);
        setUrl(objectUrl);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      }
    };
  }, [assetId, reloadTick]);

  if (url) {
    return (
      <img
        src={url}
        alt={name}
        draggable={false}
        className="w-7 h-7 rounded-full object-cover border border-slate-500/80 bg-slate-950 shrink-0"
      />
    );
  }

  return (
    <div className="w-7 h-7 rounded-full border border-slate-600 bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-200 shrink-0">
      {(name || '?').slice(0, 1).toUpperCase()}
    </div>
  );
};

const PartyMemberRow: React.FC<{ member: PartyMemberStatus }> = ({ member }) => {
  const pvPct = getPartyPvPercent(member.pvCurrent, member.pvMax);
  const pvColor = getPartyPvColor(member.pvCurrent, member.pvMax);

  const pvBarClass =
    pvColor === 'green'
      ? 'bg-emerald-500'
      : pvColor === 'orange'
      ? 'bg-amber-500'
      : 'bg-rose-500 animate-pulse';

  const hasPp = typeof member.ppMax === 'number' && member.ppMax > 0;
  const ppPct = hasPp
    ? Math.max(0, Math.min(100, ((member.ppCurrent ?? member.ppMax!) / member.ppMax!) * 100))
    : 0;

  return (
    <div
      data-party-member-id={member.id}
      className="flex items-center gap-2 py-1"
    >
      <PartyMemberAvatar assetId={member.assetId} name={member.name} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-baseline justify-between gap-1.5 leading-none">
          <span className="text-[11px] font-semibold text-white truncate" title={member.name}>
            {member.name}
          </span>
          <span className="text-[10px] font-mono font-bold text-slate-200 shrink-0">
            {member.pvCurrent}/{member.pvMax}
          </span>
        </div>

        {/* Barra de PV */}
        <div className="h-2 w-full rounded-full bg-slate-800/90 overflow-hidden border border-slate-700/60">
          <div
            data-pv-bar={member.id}
            data-pv-color={pvColor}
            className={`h-full rounded-full transition-all duration-300 ${pvBarClass}`}
            style={{ width: `${pvPct}%` }}
          />
        </div>

        {/* Barra fina de PP (siempre en azul) */}
        {hasPp && (
          <div
            className="h-1 w-full rounded-full bg-slate-800/90 overflow-hidden"
            title={`PP: ${member.ppCurrent ?? member.ppMax}/${member.ppMax}`}
          >
            <div
              data-pp-bar={member.id}
              className="h-full rounded-full bg-sky-500 transition-all duration-300"
              style={{ width: `${ppPct}%` }}
            />
          </div>
        )}

        {/* Línea compacta de flechas y monedas (solo si están definidas en ese PJ) */}
        {(typeof member.arrows === 'number' || typeof member.coins === 'number') && (
          <div
            data-party-resources={member.id}
            className="flex items-center gap-2.5 text-[10px] font-mono font-semibold text-slate-300 leading-none pt-0.5"
          >
            {typeof member.arrows === 'number' && (
              <span title={`Flechas: ${member.arrows}`}>🏹 {member.arrows}</span>
            )}
            {typeof member.coins === 'number' && (
              <span title={`Monedas: ${member.coins}`}>🪙 {member.coins}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Panel compacto de estado del grupo (PV y PP de PJ visibles) en la esquina inferior izquierda
 * para la pantalla de TV (`PlayersApp`) y jugadores remotos (`RemotePlayerApp`).
 * Nunca se monta en el máster ni en el modo "solo mensajes".
 */
export const PartyStatusHud: React.FC = () => {
  const showPartyStatus = useGameStore((s) => s.game.showPartyStatusToPlayers !== false);
  const partyStatus = useGameStore((s) => s.game.partyStatus);

  if (!showPartyStatus || !Array.isArray(partyStatus) || partyStatus.length === 0) {
    return null;
  }

  return (
    <aside
      aria-label="Estado del grupo"
      data-party-status-hud="true"
      className="fixed bottom-3 left-3 z-30 pointer-events-none select-none w-52 max-w-[44vw] rounded-xl bg-slate-950/80 border border-slate-700/70 backdrop-blur-md shadow-2xl px-2.5 py-2 divide-y divide-slate-800/80"
    >
      {partyStatus.map((member) => (
        <PartyMemberRow key={member.id} member={member} />
      ))}
    </aside>
  );
};
