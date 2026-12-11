/**
 * editorAssetActivation.ts — Sincronización bidireccional herramienta ↔ explorador local:
 * - La herramienta activa decide qué tipo de assets muestra el explorador (Cuevas -> Terreno).
 * - Etiqueta contextual clara arriba del explorador ("Mostrando: texturas de Terreno para la Ranura 2").
 * - Clic en una textura de Terreno la asigna a la ranura activa y deja activo el Pincel.
 * - Nada se modifica sin querer: solo cambia la textura de un elemento seleccionado si estás
 *   explícitamente en modo "Editar" (`*_select`) de esa misma herramienta.
 *
 * 100 % puro y local (sin red ni Supabase).
 */

import type { EditorAssetToolType } from '../../db/dexie';
import type { MapEditorToolId } from '../../ui/mapEditor/MapEditorCanvas';

export type EditableVectorKind = 'pattern' | 'path' | 'wall' | 'portal';

export interface AssetActivationDecision {
  supported: boolean;
  /** Herramienta a la que cambiar automáticamente (o mantener si ya está en ese grupo). */
  nextTool: MapEditorToolId | null;
  /** Tipo de acción a ejecutar en el estado del editor. */
  action: 'terrain' | 'pattern' | 'path' | 'wall' | 'portal' | 'object' | 'unsupported';
  /** Aviso claro si el tipo todavía no tiene herramienta en esta fase. */
  notice?: string;
}

/**
 * Devuelve el filtro de tipo de asset que manda la herramienta activa en el explorador.
 */
export function getExplorerToolFilterForActiveTool(
  activeTool: MapEditorToolId
): EditorAssetToolType {
  if (activeTool.startsWith('terrain_') || activeTool.startsWith('cave_')) {
    return 'terrain';
  }
  if (activeTool === 'object_brush' || activeTool === 'object_place' || activeTool === 'object_select') return 'object';
  if (activeTool === 'floor_brush' || activeTool === 'floor_tile_brush' || activeTool.startsWith('pattern_')) return 'pattern';
  if (activeTool.startsWith('path_')) return 'path';
  if (activeTool.startsWith('wall_') || activeTool.startsWith('room_')) return 'wall';
  if (activeTool.startsWith('portal_')) return 'portal';
  return 'terrain';
}

/**
 * Texto claro para la cabecera del explorador indicando qué se está mostrando y para qué.
 */
export function getExplorerContextBanner(options: {
  activeTool: MapEditorToolId;
  activeTerrainSlotIndex: number;
  caveFloorSlotIndex: number;
  selectedToolType: EditorAssetToolType | 'All';
}): string {
  const { activeTool, activeTerrainSlotIndex, caveFloorSlotIndex, selectedToolType } = options;

  if (selectedToolType === 'All') {
    return 'Mostrando: todos los assets';
  }

  const expectedForTool = getExplorerToolFilterForActiveTool(activeTool);
  if (selectedToolType === expectedForTool) {
    if (activeTool.startsWith('terrain_')) {
      return `Mostrando: texturas de Terreno para la Ranura ${activeTerrainSlotIndex + 1}`;
    }
    if (activeTool.startsWith('cave_')) {
      return `Mostrando: texturas de Terreno para el suelo de la Cueva (Ranura ${caveFloorSlotIndex + 1})`;
    }
    if (activeTool.startsWith('pattern_')) {
      return 'Mostrando: texturas de Patrones de suelo';
    }
    if (activeTool.startsWith('path_')) {
      return 'Mostrando: texturas de Caminos';
    }
    if (activeTool.startsWith('wall_')) {
      return 'Mostrando: texturas de Paredes';
    }
    if (activeTool.startsWith('portal_')) {
      return 'Mostrando: texturas de Puertas y ventanas';
    }
  }

  switch (selectedToolType) {
    case 'terrain':
      return `Mostrando: texturas de Terreno para la Ranura ${activeTerrainSlotIndex + 1}`;
    case 'pattern':
      return 'Mostrando: texturas de Patrones de suelo';
    case 'path':
      return 'Mostrando: texturas de Caminos';
    case 'wall':
      return 'Mostrando: texturas de Paredes';
    case 'portal':
      return 'Mostrando: texturas de Puertas y ventanas';
    case 'tileset':
      return 'Mostrando: Losetas (próxima fase)';
    case 'object':
      return 'Mostrando: Objetos';
    default:
      return 'Mostrando: todos los assets';
  }
}

/**
 * Regla de seguridad "nada se modifica sin querer":
 * Hacer clic en una textura solo reemplaza la textura del elemento seleccionado si estás
 * explícitamente en modo "Editar" (`*_select`) de esa misma herramienta.
 */
export function shouldApplyTextureToSelectedElement(
  activeTool: MapEditorToolId,
  elementKind: EditableVectorKind,
  selectedId: string | null | undefined
): boolean {
  if (!selectedId) return false;
  switch (elementKind) {
    case 'pattern':
      return activeTool === 'pattern_select';
    case 'path':
      return activeTool === 'path_select';
    case 'wall':
      return activeTool === 'wall_select';
    case 'portal':
      return activeTool === 'portal_select';
    default:
      return false;
  }
}

export function getTextureChangedUndoNotice(elementKind: EditableVectorKind): string {
  switch (elementKind) {
    case 'path':
      return 'Textura del camino cambiada (Ctrl+Z para deshacer)';
    case 'wall':
      return 'Textura de la pared cambiada (Ctrl+Z para deshacer)';
    case 'pattern':
      return 'Textura del patrón cambiada (Ctrl+Z para deshacer)';
    case 'portal':
      return 'Textura del portal cambiada (Ctrl+Z para deshacer)';
  }
}

export function resolveAssetActivationAction(
  toolType: EditorAssetToolType,
  currentTool: MapEditorToolId
): AssetActivationDecision {
  switch (toolType) {
    case 'terrain':
      return {
        supported: true,
        action: 'terrain',
        // En Cuevas mantiene Cueva (asigna suelo de cueva); en Terreno o cualquier otra pestaña activa Pincel listo para pintar
        nextTool: currentTool.startsWith('cave_') ? currentTool : 'terrain_brush'
      };
    case 'pattern':
      return {
        supported: true,
        action: 'pattern',
        nextTool:
          currentTool === 'floor_brush' ||
          currentTool === 'floor_tile_brush' ||
          currentTool.startsWith('pattern_') ||
          currentTool.startsWith('room_')
            ? currentTool
            : 'pattern_rect'
      };
    case 'path':
      return {
        supported: true,
        action: 'path',
        nextTool: currentTool.startsWith('path_') ? currentTool : 'path_draw'
      };
    case 'wall':
      return {
        supported: true,
        action: 'wall',
        nextTool:
          currentTool.startsWith('wall_') || currentTool.startsWith('room_')
            ? currentTool
            : 'wall_draw'
      };
    case 'portal':
      return {
        supported: true,
        action: 'portal',
        nextTool: currentTool.startsWith('portal_') ? currentTool : 'portal_place'
      };
    case 'object':
      return {
        supported: true,
        action: 'object',
        nextTool:
          currentTool === 'object_select' || currentTool === 'object_place'
            ? currentTool
            : 'object_brush'
      };
    case 'tileset':
      return {
        supported: false,
        action: 'unsupported',
        nextTool: null,
        notice: 'Las losetas llegan en la próxima fase.'
      };
    default:
      return {
        supported: false,
        action: 'unsupported',
        nextTool: null,
        notice: 'Este tipo de asset llegará en una próxima fase.'
      };
  }
}

/**
 * Deduce si un asset de tipo portal corresponde inicialmente a una ventana o una puerta
 * a partir de su nombre o ruta relativa.
 */
export function inferPortalKindFromAssetName(name: string, relativePath = ''): 'door' | 'window' {
  const haystack = `${name} ${relativePath}`.toLowerCase();
  if (/\b(window|windows|ventana|ventanas|vidriera|stained_glass|grate_window)\b/.test(haystack)) {
    return 'window';
  }
  return 'door';
}
