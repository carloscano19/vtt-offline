/**
 * editorTextureHealth.ts — Detección pura de carpetas locales sin permiso tras recargar
 * y archivos de textura faltantes en el Editor de Mapas.
 *
 * Evita dibujar sustitutos marrones o grises en silencio cuando falla la lectura de una textura.
 */

import type { EditorAssetRef, EditorMapRecord } from '../../types/mapEditor';
import type { FolderPermissionState } from './localAssetIndexer';

export interface EditorFolderStatusInfo {
  id: string;
  name: string;
  permission: FolderPermissionState;
}

export interface EditorMissingTextureFile {
  key: string;
  folderId: string;
  folderName: string;
  relativePath: string;
  fileName: string;
}

export type TextureLoadFailureDiagnosis =
  | { reason: 'no_asset' }
  | { reason: 'permission_required'; folderId: string; folderName: string }
  | {
      reason: 'file_missing';
      folderId: string;
      folderName: string;
      relativePath: string;
      fileName: string;
    };

export function extractAssetFileName(ref: Pick<EditorAssetRef, 'relativePath' | 'name'>): string {
  const pathParts = (ref.relativePath || '').split('/').filter(Boolean);
  const fromPath = pathParts[pathParts.length - 1];
  return fromPath || ref.name || 'textura desconocida';
}

/**
 * Reúne todos los `folderId` referenciados por el documento de mapa actual
 * (terreno, cuevas, patrones, caminos, paredes, portales) y por los borradores activos.
 */
export function collectReferencedFolderIds(
  doc: Pick<
    EditorMapRecord,
    'terrain' | 'caves' | 'floorBrush' | 'floorPatterns' | 'floorTiles' | 'paths' | 'walls' | 'portals' | 'objects' | 'roofs'
  > | null,
  draftRefs: ReadonlyArray<EditorAssetRef | null | undefined> = []
): string[] {
  const ids = new Set<string>();
  const addRef = (ref: EditorAssetRef | null | undefined) => {
    if (ref && typeof ref.folderId === 'string' && ref.folderId.trim() && ref.relativePath?.trim()) {
      ids.add(ref.folderId.trim());
    }
  };

  if (doc) {
    for (const slot of doc.terrain?.slots || []) {
      addRef(slot.assetRef);
    }
    addRef(doc.caves?.floorAssetRef);
    for (const fbLayer of doc.floorBrush?.layers || []) {
      addRef(fbLayer.assetRef);
    }
    for (const pat of doc.floorPatterns || []) {
      addRef(pat.assetRef);
    }
    for (const tile of doc.floorTiles || []) {
      addRef(tile.assetRef);
    }
    for (const p of doc.paths || []) {
      addRef(p.assetRef);
    }
    for (const w of doc.walls || []) {
      addRef(w.assetRef);
    }
    for (const portal of doc.portals || []) {
      addRef(portal.assetRef);
    }
    for (const obj of doc.objects || []) {
      addRef(obj.assetRef);
    }
    for (const roof of doc.roofs || []) {
      addRef(roof.assetRef);
    }
  }

  for (const ref of draftRefs) {
    addRef(ref);
  }

  return Array.from(ids);
}

/**
 * Devuelve las carpetas usadas por el mapa o herramientas activas que NO tienen permiso `'granted'`.
 */
export function detectBlockedFoldersForEditor(
  doc: Pick<
    EditorMapRecord,
    'terrain' | 'caves' | 'floorBrush' | 'floorPatterns' | 'floorTiles' | 'paths' | 'walls' | 'portals' | 'objects' | 'roofs'
  > | null,
  draftRefs: ReadonlyArray<EditorAssetRef | null | undefined>,
  folderStatuses: Readonly<Record<string, EditorFolderStatusInfo | undefined>>
): EditorFolderStatusInfo[] {
  const referencedIds = collectReferencedFolderIds(doc, draftRefs);
  const blocked: EditorFolderStatusInfo[] = [];

  for (const folderId of referencedIds) {
    const status = folderStatuses[folderId];
    if (!status) {
      blocked.push({
        id: folderId,
        name: folderId,
        permission: 'prompt'
      });
    } else if (status.permission !== 'granted') {
      blocked.push(status);
    }
  }

  return blocked;
}

/**
 * Indica si un elemento del mapa esperaba una textura real (por lo que si `tex === null`
 * NO se debe dibujar un sustituto gris/marrón en silencio).
 */
export function hasExpectedTextureAsset(ref: EditorAssetRef | null | undefined): boolean {
  return Boolean(ref && ref.folderId?.trim() && ref.relativePath?.trim());
}

/**
 * Diagnostica por qué una textura concreta devolvió `null` al intentar cargarse:
 * - Si la carpeta no tiene permiso `'granted'`, es un problema de permiso (banner «Reconectar»).
 * - Si la carpeta SÍ está concedida (`'granted'`), es un archivo concreto movido/borrado/ilegible.
 */
export function classifyTextureLoadFailure(
  ref: EditorAssetRef | null | undefined,
  folderStatuses: Readonly<Record<string, EditorFolderStatusInfo | undefined>>
): TextureLoadFailureDiagnosis {
  if (!hasExpectedTextureAsset(ref)) {
    return { reason: 'no_asset' };
  }
  const cleanRef = ref!;
  const status = folderStatuses[cleanRef.folderId];
  if (!status || status.permission !== 'granted') {
    return {
      reason: 'permission_required',
      folderId: cleanRef.folderId,
      folderName: status?.name || cleanRef.folderId
    };
  }
  return {
    reason: 'file_missing',
    folderId: cleanRef.folderId,
    folderName: status.name,
    relativePath: cleanRef.relativePath,
    fileName: extractAssetFileName(cleanRef)
  };
}
