import type { Entity } from '../../types/entity';
import type { AssetItem } from '../../types/game';
import type { EditorMapRecord } from '../../types/mapEditor';
import type { RenderedDd2vttExportResult } from '../mapEditor/dd2vttExporter';
import {
  extractEditorSourceMapId,
  type ImportEditorMapToLibraryResult
} from './mapEditorToLibraryBridge';

export const EXTERNAL_MAP_EDITOR_NOTICE = 'Este mapa no se hizo en el editor';
export const BOARD_MAP_UPDATED_NOTICE = 'Mapa actualizado en el tablero';

export type BoardMapEditorResolution =
  | {
      kind: 'editor_project';
      editorMapId: string;
      boardMapEntityId: string;
      boardAssetId: string;
    }
  | {
      kind: 'external_map';
      boardMapEntityId: string;
      boardAssetId: string;
      assetName: string;
      notice: typeof EXTERNAL_MAP_EDITOR_NOTICE;
    }
  | {
      kind: 'no_map';
    };

/**
 * Busca la entidad de mapa principal del tablero:
 * 1. Si hay algún mapa seleccionado (`selectedEntityIds`), devuelve ese.
 * 2. Si no, el primer mapa visible con `assetId`.
 * 3. Como último recurso, el primer mapa con `assetId`.
 */
export function findPrimaryBoardMapEntity(
  entities: readonly Entity[],
  selectedEntityIds?: readonly string[]
): Entity | null {
  const mapEntities = entities.filter((e) => e.type === 'map' && Boolean(e.assetId));
  if (mapEntities.length === 0) return null;

  if (selectedEntityIds && selectedEntityIds.length > 0) {
    const selectedSet = new Set(selectedEntityIds);
    const selectedMap = mapEntities.find((m) => selectedSet.has(m.id));
    if (selectedMap) return selectedMap;
  }

  const visibleMap = mapEntities.find((m) => m.visibleToPlayers !== false);
  return visibleMap ?? mapEntities[0];
}

/**
 * Resuelve qué proyecto del Editor de mapas abrir al pulsar "Editor de mapas" desde el tablero.
 * - Si el mapa principal del tablero tiene la etiqueta `__editor_map_id:<id>` (o coincide con
 *   `exportedLibraryAssetId` de un proyecto local existente), devuelve `editor_project`.
 * - Si hay mapa en el tablero pero no proviene del editor, devuelve `external_map` con aviso breve.
 * - Si no hay mapa en el tablero, devuelve `no_map`.
 */
export async function resolveBoardMapForEditor(params: {
  entities: readonly Entity[];
  selectedEntityIds?: readonly string[];
  getAssetById: (id: string) => Promise<AssetItem | undefined>;
  savedEditorMaps: readonly EditorMapRecord[];
}): Promise<BoardMapEditorResolution> {
  const primaryMap = findPrimaryBoardMapEntity(params.entities, params.selectedEntityIds);
  if (!primaryMap || !primaryMap.assetId) {
    return { kind: 'no_map' };
  }

  let asset: AssetItem | undefined;
  try {
    asset = await params.getAssetById(primaryMap.assetId);
  } catch {
    asset = undefined;
  }

  const taggedEditorId = extractEditorSourceMapId(asset?.tags);
  if (taggedEditorId) {
    const matchedByTag = params.savedEditorMaps.find((m) => m.id === taggedEditorId);
    if (matchedByTag) {
      return {
        kind: 'editor_project',
        editorMapId: matchedByTag.id,
        boardMapEntityId: primaryMap.id,
        boardAssetId: primaryMap.assetId
      };
    }
  }

  // Respaldo por exportedLibraryAssetId si el proyecto local ya apunta a este asset del tablero
  const matchedByExportId = params.savedEditorMaps.find(
    (m) => m.exportedLibraryAssetId && m.exportedLibraryAssetId === primaryMap.assetId
  );
  if (matchedByExportId) {
    return {
      kind: 'editor_project',
      editorMapId: matchedByExportId.id,
      boardMapEntityId: primaryMap.id,
      boardAssetId: primaryMap.assetId
    };
  }

  return {
    kind: 'external_map',
    boardMapEntityId: primaryMap.id,
    boardAssetId: primaryMap.assetId,
    assetName: asset?.name || primaryMap.name || 'Mapa',
    notice: EXTERNAL_MAP_EDITOR_NOTICE
  };
}

export type ReturnSyncResult =
  | { status: 'no_changes' }
  | { status: 'updated'; assetId: string; name: string }
  | { status: 'error'; message: string };

/**
 * Ejecuta el cierre del Editor de mapas al pulsar "Volver":
 * 1. Siempre guarda el proyecto local (`flushAutosave`) antes de intentar exportar.
 * 2. Si el proyecto está vinculado al mapa del tablero y hubo cambios desde que se abrió,
 *    reexporta en modo `'replace'` sin diálogo de conflicto.
 * 3. Si no hubo cambios (o el mapa no está en el tablero), cierra sin exportar.
 * 4. Si la exportación falla, no toca el tablero y devuelve `{ status: 'error', message }`.
 */
export async function syncEditorMapOnReturn(params: {
  mapDoc: EditorMapRecord | null;
  linkedBoardAssetId: string | null;
  hasEditsSinceOpen: boolean;
  flushAutosave: () => Promise<void>;
  renderExport: (doc: EditorMapRecord) => Promise<RenderedDd2vttExportResult>;
  importToLibrary: (args: {
    editorMapId: string;
    mapName: string;
    dd2vttJson: string;
    exportedLibraryAssetId?: string;
    mode: 'replace';
  }) => Promise<ImportEditorMapToLibraryResult>;
}): Promise<ReturnSyncResult> {
  await params.flushAutosave();

  if (!params.mapDoc || !params.linkedBoardAssetId || !params.hasEditsSinceOpen) {
    return { status: 'no_changes' };
  }

  try {
    const exported = await params.renderExport(params.mapDoc);
    const res = await params.importToLibrary({
      editorMapId: params.mapDoc.id,
      mapName: params.mapDoc.name,
      dd2vttJson: exported.jsonString,
      exportedLibraryAssetId: params.linkedBoardAssetId,
      mode: 'replace'
    });
    if (res.status !== 'ok') {
      return {
        status: 'error',
        message: 'No se pudo reemplazar el mapa en la Biblioteca.'
      };
    }
    return {
      status: 'updated',
      assetId: res.assetId,
      name: res.name
    };
  } catch (err) {
    return {
      status: 'error',
      message:
        err instanceof Error && err.message
          ? err.message
          : 'Error inesperado al actualizar el mapa en el tablero.'
    };
  }
}
