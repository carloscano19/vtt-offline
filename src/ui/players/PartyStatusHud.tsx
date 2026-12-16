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
        className="w-10 h-10 rounded-full object-cover border-2 border-slate-500/80 bg-slate-950 shrink-0"
      />
    );
  }

  return (
    <div className="w-10 h-10 rounded-full border-2 border-slate-600 bg-slate-800 flex items-center justify-center text-base font-bold text-slate-200 shrink-0">
      {(name || '?').slice(0, 1).toUpperCase()}
    </div>
  );
};

const PartyMemberCard: React.FC<{ member: PartyMemberStatus }> = ({ member }) => {
  const pvPct = getPartyPvPercent(member.pvCurrent, member.pvMax);
  const pvColor = getPartyPvColor(member.pvCurrent, member.pvMax);

  const pvBarClass =
    pvColor === 'green'
      ? 'bg-emerald-500'
      : pvColor === 'orange'
      ? 'bg-amber-500'
      : 'bg-rose-500 animate-pulse';

  const ppMax = typeof member.ppMax === 'number' && Number.isFinite(member.ppMax) && member.ppMax > 0
    ? Math.round(member.ppMax)
    : 0;
  const ppCurrent = ppMax > 0
    ? Math.max(0, Math.min(ppMax, Math.round(member.ppCurrent ?? ppMax)))
    : 0;
  const ppPct = ppMax > 0 ? Math.max(0, Math.min(100, (ppCurrent / ppMax) * 100)) : 0;

  const arrows = typeof member.arrows === 'number' && Number.isFinite(member.arrows)
    ? Math.max(0, Math.round(member.arrows))
    : 0;
  const coins = typeof member.coins === 'number' && Number.isFinite(member.coins)
    ? Math.max(0, Math.round(member.coins))
    : 0;

  return (
    <div
      data-party-member-id={member.id}
      className="flex items-center gap-2.5 w-60 rounded-xl bg-slate-950/85 border border-slate-700/75 backdrop-blur-md shadow-xl px-3 py-2.5"
    >
      <PartyMemberAvatar assetId={member.assetId} name={member.name} />
      <div className="min-w-0 flex-1 space-y-1.5">
        {/* Nombre */}
        <div
          className="text-[15px] font-bold text-white truncate leading-tight"
          title={member.name}
        >
          {member.name}
        </div>

        {/* Línea PV + barra */}
        <div className="space-y-0.5">
          <div className="flex items-baseline justify-between gap-1.5 leading-none">
            <span className="text-[12px] font-semibold text-slate-300">PV</span>
            <span
              data-pv-label={member.id}
              className="text-[13px] font-mono font-bold text-white shrink-0"
            >
              PV {member.pvCurrent}/{member.pvMax}
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-800/90 overflow-hidden border border-slate-700/60">
            <div
              data-pv-bar={member.id}
              data-pv-color={pvColor}
              className={`h-full rounded-full transition-all duration-300 ${pvBarClass}`}
              style={{ width: `${pvPct}%` }}
            />
          </div>
        </div>

        {/* Línea PP + barra (siempre visible, 0/0 si no tiene PP) */}
        <div className="space-y-0.5">
          <div className="flex items-baseline justify-between gap-1.5 leading-none">
            <span className="text-[12px] font-semibold text-sky-300/90">PP</span>
            <span
              data-pp-label={member.id}
              className="text-[13px] font-mono font-bold text-sky-200 shrink-0"
            >
              PP {ppCurrent}/{ppMax}
            </span>
          </div>
          <div
            className="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden border border-slate-700/40"
            title={`PP ${ppCurrent}/${ppMax}`}
          >
            <div
              data-pp-bar={member.id}
              className="h-full rounded-full bg-sky-500 transition-all duration-300"
              style={{ width: `${ppPct}%` }}
            />
          </div>
        </div>

        {/* Flechas y monedas (siempre visibles, 0 si no están definidas) */}
        <div
          data-party-resources={member.id}
          className="flex items-center gap-3.5 text-[13px] font-mono font-bold text-slate-200 leading-none pt-0.5"
        >
          <span data-party-arrows={member.id} title={`Flechas: ${arrows}`}>
            🏹 {arrows}
          </span>
          <span data-party-coins={member.id} title={`Monedas: ${coins}`}>
            🪙 {coins}
          </span>
        </div>
      </div>
    </div>
  );
};

/**
 * Leyenda horizontal del estado del grupo en el borde inferior de la TV (`PlayersApp`)
 * y jugadores remotos (`RemotePlayerApp`). Nunca se monta en el máster ni en "solo mensajes".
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
      className="fixed bottom-3 left-3 right-3 z-30 pointer-events-none select-none flex flex-wrap items-stretch gap-2.5"
    >
      {partyStatus.map((member) => (
        <PartyMemberCard key={member.id} member={member} />
      ))}
    </aside>
  );
};
