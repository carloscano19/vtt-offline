/**
 * partyStatus.ts — Construcción del resumen público de estado del grupo (solo PJ visibles)
 * y cálculo de colores de la barra de PV para TV y jugadores remotos.
 *
 * PRIVACIDAD:
 * - Solo incluye tokens de tipo 'token' con bando PJ ('jugador' o legado 'pj') visibles (`visibleToPlayers !== false`)
 *   y con ficha de PV (`dtp.pvMax > 0`).
 * - Nunca incluye enemigos, neutrales, tokens ocultos ni estadísticas de combate (BO, BD, BL, BM, BDM, MM, INI, etc.).
 */

import type { Entity } from '../../types/entity';
import type { GameState, PartyMemberStatus } from '../../types/game';
import { resolveTokenDisplayName } from '../../utils/tokenName';

export type PartyPvColor = 'green' | 'orange' | 'red';

export function getPartyPvPercent(pvCurrent: number, pvMax: number): number {
  if (!Number.isFinite(pvMax) || pvMax <= 0) return 0;
  const clamped = Math.max(0, Math.min(pvMax, Number.isFinite(pvCurrent) ? pvCurrent : 0));
  return (clamped / pvMax) * 100;
}

/**
 * Color de la barra de PV según el porcentaje de vida:
 * - 70–100 %: verde
 * - 40–69 %: naranja
 * - < 40 %: rojo
 */
export function getPartyPvColor(pvCurrent: number, pvMax: number): PartyPvColor {
  const pct = getPartyPvPercent(pvCurrent, pvMax);
  if (pct >= 70) return 'green';
  if (pct >= 40) return 'orange';
  return 'red';
}

export function isPlayerCharacterToken(ent: Entity): boolean {
  if (ent.type !== 'token') return false;
  const side = ent.side as string | undefined;
  return side === 'jugador' || side === 'pj';
}

export function buildPartyStatusSummary(state: GameState): PartyMemberStatus[] {
  if (state.showPartyStatusToPlayers === false) {
    return [];
  }

  const summary: PartyMemberStatus[] = [];

  for (const ent of state.entities || []) {
    if (!isPlayerCharacterToken(ent)) continue;
    if (ent.visibleToPlayers === false) continue;
    const dtp = ent.dtp;
    if (!dtp || !Number.isFinite(dtp.pvMax) || dtp.pvMax <= 0) continue;

    const pvMax = Math.max(1, Math.round(dtp.pvMax));
    const pvCurrent = Math.max(0, Math.min(pvMax, Math.round(dtp.pvCurrent)));

    const item: PartyMemberStatus = {
      id: ent.id,
      name: resolveTokenDisplayName(ent.name),
      pvCurrent,
      pvMax
    };

    if (ent.assetId) {
      item.assetId = ent.assetId;
    }

    if (typeof dtp.ppMax === 'number' && Number.isFinite(dtp.ppMax) && dtp.ppMax > 0) {
      const ppMax = Math.max(1, Math.round(dtp.ppMax));
      const ppCurrent = Math.max(
        0,
        Math.min(ppMax, Math.round(typeof dtp.ppCurrent === 'number' ? dtp.ppCurrent : ppMax))
      );
      item.ppCurrent = ppCurrent;
      item.ppMax = ppMax;
    }

    if (typeof dtp.arrows === 'number' && Number.isFinite(dtp.arrows)) {
      item.arrows = Math.max(0, Math.round(dtp.arrows));
    }

    if (typeof dtp.coins === 'number' && Number.isFinite(dtp.coins)) {
      item.coins = Math.max(0, Math.round(dtp.coins));
    }

    summary.push(item);
  }

  return summary;
}
