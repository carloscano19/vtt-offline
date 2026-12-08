/**
 * editorAssetActivation.ts — Decide qué herramienta activar (o qué aviso mostrar)
 * al hacer clic sobre un asset del explorador local según su `EditorAssetToolType`.
 *
 * 100 % puro y local (sin red ni Supabase).
 */

import type { EditorAssetToolType } from '../../db/dexie';
import type { MapEditorToolId } from '../../ui/mapEditor/MapEditorCanvas';

export interface AssetActivationDecision {
  supported: boolean;
  /** Herramienta a la que cambiar automáticamente (o mantener si ya está en ese grupo). */
  nextTool: MapEditorToolId | null;
  /** Tipo de acción a ejecutar en el estado del editor. */
  action: 'terrain' | 'pattern' | 'path' | 'wall' | 'portal' | 'unsupported';
  /** Aviso claro si el tipo todavía no tiene herramienta en esta fase. */
  notice?: string;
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
        nextTool: currentTool.startsWith('terrain_') ? currentTool : 'terrain_brush'
      };
    case 'pattern':
      return {
        supported: true,
        action: 'pattern',
        nextTool: currentTool.startsWith('pattern_') ? currentTool : 'pattern_rect'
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
        nextTool: currentTool.startsWith('wall_') ? currentTool : 'wall_draw'
      };
    case 'portal':
      return {
        supported: true,
        action: 'portal',
        nextTool: currentTool.startsWith('portal_') ? currentTool : 'portal_place'
      };
    case 'object':
      return {
        supported: false,
        action: 'unsupported',
        nextTool: null,
        notice: 'Los objetos llegan en la próxima fase.'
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
