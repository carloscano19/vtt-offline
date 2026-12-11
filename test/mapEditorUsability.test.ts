import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { db } from '../src/db/dexie';
import {
  applyWheelGestureToCamera,
  EDITOR_MAX_ZOOM,
  EDITOR_MIN_ZOOM,
  EditorCameraState,
  isClassicMouseWheelEvent
} from '../src/modules/mapEditor/canvasWheelNavigation';
import {
  getExplorerContextBanner,
  getExplorerToolFilterForActiveTool,
  getTextureChangedUndoNotice,
  inferPortalKindFromAssetName,
  resolveAssetActivationAction,
  shouldApplyTextureToSelectedElement
} from '../src/modules/mapEditor/editorAssetActivation';
import {
  buildToolSubfilters,
  filterEditorAssets
} from '../src/modules/mapEditor/editorAssetSearch';
import type { EditorAssetRecord } from '../src/db/dexie';
import {
  computeMapLineOfSightOverlay,
  computePortalSpriteLayout,
  createEditorPortalShape,
  createEditorWallShape,
  createFreestandingPortalShape,
  isFreestandingPortal,
  NO_WALL_FOR_PORTAL_MESSAGE,
  reprojectPortalsAfterWallEdit,
  resolvePortalPlacementPreview,
  snapPortalToNearestWall,
  updatePortalProperties
} from '../src/modules/mapEditor/wallAndPortalEngine';
import { snapPointToGridAndShapes } from '../src/modules/mapEditor/shapeEditingEngine';
import {
  installEditorPinchZoomGuard,
  isPageVisualViewportZoomed,
  PAGE_ZOOMED_NOTICE_TEXT
} from '../src/modules/mapEditor/editorPinchZoomGuard';
import {
  classifyTextureLoadFailure,
  detectBlockedFoldersForEditor,
  hasExpectedTextureAsset
} from '../src/modules/mapEditor/editorTextureHealth';
import {
  createAndSaveEditorMap,
  createEditorMapDocument,
  getEditorMap,
  saveEditorMap
} from '../src/modules/mapEditor/editorMapStorage';
import { localEditorTextureLoader } from '../src/modules/mapEditor/localEditorTextureLoader';
import {
  applyTerrainBrushStroke,
  worldToMaskCoords
} from '../src/modules/mapEditor/terrainBrushEngine';
import {
  getTerrainWorkflowGuide,
  resolveTerrainPointerBrushMode,
  resolveTerrainSlotCardClick,
  stepTerrainBrushSize,
  TERRAIN_BRUSH_MAX_CELLS,
  TERRAIN_BRUSH_MIN_CELLS,
  TERRAIN_GUIDE_STEPS_TEXT
} from '../src/modules/mapEditor/terrainPanelHelpers';

describe('Editor de Mapas — Usabilidad (trackpad/ratón, sin scroll lateral, encuadre, paneles, assets y texturas de puertas)', () => {
  it('1. Trackpad pellizco vs dos dedos pan vs rueda de ratón: zoom proporcional, acotado y centrado en el cursor', () => {
    const startCam: EditorCameraState = { x: 100, y: 80, zoom: 0.5 };
    const cursorX = 500;
    const cursorY = 360;
    const worldBeforeX = (cursorX - startCam.x) / startCam.zoom;
    const worldBeforeY = (cursorY - startCam.y) / startCam.zoom;

    // A) Pellizco en trackpad (ctrlKey = true) con deltaY suave -> zoom proporcional pequeño hacia el cursor
    const pinchSmall = applyWheelGestureToCamera(
      startCam,
      { deltaX: 0, deltaY: -4, deltaMode: 0, ctrlKey: true },
      cursorX,
      cursorY,
      'pan'
    );
    expect(pinchSmall.kind).toBe('pinch_zoom');
    expect(pinchSmall.zoomFactor).toBeGreaterThan(1.01);
    expect(pinchSmall.zoomFactor).toBeLessThan(1.06); // suave, nunca un salto brusco de 1.14 por evento
    expect(pinchSmall.camera.zoom).toBeCloseTo(startCam.zoom * pinchSmall.zoomFactor, 5);
    // El punto bajo el cursor permanece fijo en el mundo
    expect((cursorX - pinchSmall.camera.x) / pinchSmall.camera.zoom).toBeCloseTo(worldBeforeX, 3);
    expect((cursorY - pinchSmall.camera.y) / pinchSmall.camera.zoom).toBeCloseTo(worldBeforeY, 3);

    // Un pico extremo de deltaY queda acotado por evento (jamás dispara el zoom ×1000)
    const pinchSpike = applyWheelGestureToCamera(
      startCam,
      { deltaX: 0, deltaY: -5000, deltaMode: 0, ctrlKey: true },
      cursorX,
      cursorY,
      'pan'
    );
    expect(pinchSpike.zoomFactor).toBeLessThan(1.5);
    expect(pinchSpike.camera.zoom).toBeLessThanOrEqual(EDITOR_MAX_ZOOM);

    // Ráfaga realista de 20 eventos pequeños de pellizco (deltaY = -2) -> zoom suave y progresivo (~1.38x)
    let camBurst = { ...startCam };
    for (let i = 0; i < 20; i++) {
      camBurst = applyWheelGestureToCamera(
        camBurst,
        { deltaX: 0, deltaY: -2, deltaMode: 0, ctrlKey: true },
        cursorX,
        cursorY,
        'pan'
      ).camera;
    }
    expect(camBurst.zoom).toBeGreaterThan(startCam.zoom * 1.25);
    expect(camBurst.zoom).toBeLessThan(startCam.zoom * 1.6);

    // B) Dos dedos en trackpad (sin ctrlKey, deltas continuos) en modo por defecto ('pan') -> desplaza X e Y sin cambiar zoom
    const twoFingerPan = applyWheelGestureToCamera(
      startCam,
      { deltaX: 18, deltaY: -12, deltaMode: 0, ctrlKey: false },
      cursorX,
      cursorY,
      'pan'
    );
    expect(twoFingerPan.kind).toBe('trackpad_pan');
    expect(twoFingerPan.camera.zoom).toBe(startCam.zoom);
    expect(twoFingerPan.camera.x).toBe(startCam.x - 18);
    expect(twoFingerPan.camera.y).toBe(startCam.y + 12);

    // En modo alternativo ('zoom'), dos dedos hace zoom proporcional suave (no salta 1.14 por evento)
    const twoFingerZoom = applyWheelGestureToCamera(
      startCam,
      { deltaX: 0, deltaY: -8, deltaMode: 0, ctrlKey: false },
      cursorX,
      cursorY,
      'zoom'
    );
    expect(twoFingerZoom.kind).toBe('trackpad_zoom');
    expect(twoFingerZoom.zoomFactor).toBeGreaterThan(1.01);
    expect(twoFingerZoom.zoomFactor).toBeLessThan(1.04);

    // C) Rueda de ratón clásica (deltaMode = 1 líneas o salto entero ±120 sin deltaX) -> zoom por pasos
    expect(isClassicMouseWheelEvent({ deltaX: 0, deltaY: -3, deltaMode: 1, ctrlKey: false })).toBe(true);
    expect(isClassicMouseWheelEvent({ deltaX: 0, deltaY: -120, deltaMode: 0, ctrlKey: false })).toBe(true);
    expect(isClassicMouseWheelEvent({ deltaX: 12, deltaY: -12, deltaMode: 0, ctrlKey: false })).toBe(false);
    expect(isClassicMouseWheelEvent({ deltaX: 0, deltaY: -7, deltaMode: 0, ctrlKey: false })).toBe(false);

    const mouseStep = applyWheelGestureToCamera(
      startCam,
      { deltaX: 0, deltaY: -120, deltaMode: 0, ctrlKey: false },
      cursorX,
      cursorY,
      'pan'
    );
    expect(mouseStep.kind).toBe('mouse_wheel_zoom');
    expect(mouseStep.zoomFactor).toBeGreaterThan(1.1);
    expect(mouseStep.zoomFactor).toBeLessThan(1.2);

    // Zoom nunca sale de [EDITOR_MIN_ZOOM, EDITOR_MAX_ZOOM]
    let tinyCam: EditorCameraState = { x: 0, y: 0, zoom: EDITOR_MIN_ZOOM };
    tinyCam = applyWheelGestureToCamera(
      tinyCam,
      { deltaX: 0, deltaY: 120, deltaMode: 0, ctrlKey: true },
      0,
      0,
      'pan'
    ).camera;
    expect(tinyCam.zoom).toBe(EDITOR_MIN_ZOOM);
  });

  it('2. El diseño bloquea desplazamiento horizontal (overflow-x: clip + overscroll-behavior: none) y paneles plegables para 1280 px', () => {
    const root = process.cwd();
    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');
    const explorerSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/LocalAssetExplorer.tsx'), 'utf8');
    const toolsSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'), 'utf8');
    const gridSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/VirtualizedAssetGrid.tsx'), 'utf8');

    // Bloqueo en html/body mientras el editor está abierto + en raíz y columnas
    expect(appSrc).toContain("html.style.overflowX = 'clip'");
    expect(appSrc).toContain("html.style.overscrollBehavior = 'none'");
    expect(appSrc).toContain("body.style.overflowX = 'clip'");
    expect(appSrc).toContain("body.style.overscrollBehavior = 'none'");
    expect(appSrc).toContain("overflowX: 'clip'");
    expect(appSrc).toContain("overscrollBehavior: 'none'");

    expect(canvasSrc).toContain("overflowX: 'clip'");
    expect(canvasSrc).toContain("overscrollBehavior: 'none'");
    expect(explorerSrc).toContain("overflowX: 'clip'");
    expect(toolsSrc).toContain("overflowX: 'clip'");
    expect(gridSrc).toContain("overscrollBehavior: 'contain'");

    // Paneles laterales plegables (« / ») y anchos aptos para 1280 px
    expect(explorerSrc).toContain('Plegar panel de assets');
    expect(explorerSrc).toContain('Desplegar explorador de assets');
    expect(toolsSrc).toContain('Plegar panel de herramientas');
    expect(toolsSrc).toContain('Desplegar panel de herramientas');
    expect(appSrc).toContain('leftPanelCollapsed');
    expect(appSrc).toContain('rightPanelCollapsed');
  });

  it('3. Encuadre automático al abrir/crear, botón visible "Encajar mapa" + atajo F, ajuste Rueda/2 dedos y fondo gris neutro claro sin textura', () => {
    const root = process.cwd();
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');

    // Auto-encuadre al abrir/crear mapa (con rAF para esperar medidas reales del layout)
    expect(canvasSrc).toContain('triggerFitMapToView()');
    expect(canvasSrc).toContain('requestAnimationFrame');

    // Botón visible con texto "Encajar mapa" y atajo F
    expect(canvasSrc).toContain('<span>Encajar mapa</span>');
    expect(canvasSrc).toMatch(/e\.key === 'f' \|\| e\.key === 'F'/);

    // Ajuste "Rueda / dos dedos: Desplazar | Zoom"
    expect(canvasSrc).toContain('Rueda / dos dedos:');
    expect(canvasSrc).toContain('Desplazar');
    expect(canvasSrc).toContain('Zoom');

    // Fondo gris neutro claro cuando no hay textura base + borde marcado
    expect(canvasSrc).toContain('0xd1d5db');
    expect(canvasSrc).toContain('hasBaseTexture');
  });

  it('4. Clic en un asset cambia automáticamente a la herramienta de su tipo o muestra aviso claro para Objetos/Losetas', () => {
    // Terreno -> activa siempre el Pincel listo para pintar (en Cuevas mantiene Cuevas para el suelo de la cueva)
    expect(resolveAssetActivationAction('terrain', 'wall_draw')).toEqual({
      supported: true,
      action: 'terrain',
      nextTool: 'terrain_brush'
    });
    expect(resolveAssetActivationAction('terrain', 'terrain_fill').nextTool).toBe('terrain_brush');
    expect(resolveAssetActivationAction('terrain', 'terrain_erase').nextTool).toBe('terrain_brush');
    expect(resolveAssetActivationAction('terrain', 'cave_brush').nextTool).toBe('cave_brush');

    // Patrón -> Patrones (incluso si veníamos de Terreno)
    expect(resolveAssetActivationAction('pattern', 'terrain_brush')).toEqual({
      supported: true,
      action: 'pattern',
      nextTool: 'pattern_rect'
    });

    // Camino -> Caminos
    expect(resolveAssetActivationAction('path', 'terrain_brush')).toEqual({
      supported: true,
      action: 'path',
      nextTool: 'path_draw'
    });

    // Pared -> Paredes (mantiene wall_rect si ya estaba en sala)
    expect(resolveAssetActivationAction('wall', 'terrain_brush').nextTool).toBe('wall_draw');
    expect(resolveAssetActivationAction('wall', 'wall_rect').nextTool).toBe('wall_rect');

    // Puerta/Ventana -> Puertas
    expect(resolveAssetActivationAction('portal', 'terrain_brush')).toEqual({
      supported: true,
      action: 'portal',
      nextTool: 'portal_place'
    });

    // Objetos -> ahora activa Pincel de Objetos (Niveles 2 y 5)
    const objDecision = resolveAssetActivationAction('object', 'terrain_brush');
    expect(objDecision.supported).toBe(true);
    expect(objDecision.action).toBe('object');
    expect(objDecision.nextTool).toBe('object_brush');

    // Losetas aún sin herramienta -> aviso claro en vez de no hacer nada
    const tilesetDecision = resolveAssetActivationAction('tileset', 'terrain_brush');
    expect(tilesetDecision.supported).toBe(false);
    expect(tilesetDecision.notice).toContain('Las losetas llegan en la próxima fase');

    // Deducción de puerta vs ventana según nombre/ruta
    expect(inferPortalKindFromAssetName('Oak Door 01', 'textures/portals/Oak_Door_01.png')).toBe('door');
    expect(inferPortalKindFromAssetName('Arched Window 02', 'textures/portals/Arched_Window_02.png')).toBe('window');
  });

  it('5. Puertas y ventanas dibujan su textura orientada con la pared y escalada al ancho del portal (sin taparla con una línea azul)', () => {
    // Pared en diagonal de 45°
    const diagWall = createEditorWallShape({
      points: [
        { x: 0, y: 0 },
        { x: 1000, y: 1000 }
      ],
      closed: false,
      assetRef: { folderId: 'f1', relativePath: 'textures/walls/stone.webp' },
      thicknessPx: 48
    });

    const snap = snapPortalToNearestWall([diagWall], 500, 500, 256, 120)!;
    expect(snap).not.toBeNull();
    expect(snap.angleRad).toBeCloseTo(Math.PI / 4, 3);

    const door = createEditorPortalShape({
      snap,
      assetRef: { folderId: 'f1', relativePath: 'textures/portals/Wooden_Door.png', name: 'Wooden Door' },
      widthPx: 256,
      kind: 'door',
      isOpen: false,
      flipped180: false
    });

    // Textura horizontal estándar (256×96): orientada a 45° y escalada al ancho exacto (256 px)
    const horizLayout = computePortalSpriteLayout(door, 256, 96, 48);
    expect(horizLayout.rotated90ForVerticalTexture).toBe(false);
    expect(horizLayout.rotationRad).toBeCloseTo(Math.PI / 4, 4);
    expect(horizLayout.width).toBe(256);
    expect(horizLayout.height).toBeCloseTo(96, 1);
    expect(horizLayout.alpha).toBe(1);

    // Textura vertical (64×256): rotada +90° para alinearse con la pared y lado largo = 256 px
    const vertLayout = computePortalSpriteLayout(door, 64, 256, 48);
    expect(vertLayout.rotated90ForVerticalTexture).toBe(true);
    expect(vertLayout.rotationRad).toBeCloseTo(Math.PI / 4 + Math.PI / 2, 4);
    expect(vertLayout.height).toBe(256);
    expect(vertLayout.width).toBeGreaterThanOrEqual(43);

    // Puerta girada 180° suma π a la rotación
    const flippedLayout = computePortalSpriteLayout({ ...door, flipped180: true }, 256, 96, 48);
    expect(flippedLayout.rotationRad).toBeCloseTo(Math.PI / 4 + Math.PI, 4);

    // Verificación en MapEditorCanvas y localEditorTextureLoader:
    // usa loadPortalTexture (clamp-to-edge), precarga todas antes de limpiar la capa y dibuja Sprite real
    const root = process.cwd();
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');
    const loaderSrc = fs.readFileSync(
      path.join(root, 'src/modules/mapEditor/localEditorTextureLoader.ts'),
      'utf8'
    );
    expect(loaderSrc).toContain('loadPortalTexture');
    expect(loaderSrc).toContain("variant === 'sprite'");
    expect(canvasSrc).toContain('localEditorTextureLoader.loadPortalTexture');
    expect(canvasSrc).toContain('computePortalSpriteLayout');
    expect(canvasSrc).toContain('new Sprite(tex)');

    // Aislamiento estricto en los nuevos módulos de usabilidad (sin Supabase ni Biblioteca del juego)
    for (const rel of [
      'src/modules/mapEditor/canvasWheelNavigation.ts',
      'src/modules/mapEditor/editorAssetActivation.ts',
      'src/modules/mapEditor/editorPinchZoomGuard.ts',
      'src/modules/mapEditor/editorTextureHealth.ts'
    ]) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(src).not.toMatch(/supabaseClient|from\s+['"].*cloudSync|from\s+['"].*cloudGameSync|db\.assets\b/);
    }
  });

  it('6. Bloqueo global del pinch-zoom nativo (Chrome/Safari): preventDefault sobre paneles sin zoom de mapa, zoom sobre lienzo y limpieza al cerrar', () => {
    const fakeWindow = new EventTarget();
    const fakePanelEl = { id: 'panel' } as unknown as HTMLElement;
    const fakeCanvasChild = { id: 'pixi-canvas' } as unknown as HTMLElement;
    const fakeCanvasEl = {
      id: 'canvas-wrapper',
      contains: (node: unknown) => node === fakeCanvasEl || node === fakeCanvasChild
    } as unknown as HTMLElement;

    let mapCamera: EditorCameraState = { x: 0, y: 0, zoom: 0.5 };
    let canvasPinchCalls = 0;

    const cleanup = installEditorPinchZoomGuard({
      targetWindow: fakeWindow,
      getCanvasElement: () => fakeCanvasEl,
      onCanvasPinchWheel: (e) => {
        canvasPinchCalls += 1;
        mapCamera = applyWheelGestureToCamera(
          mapCamera,
          { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey },
          400,
          300,
          'pan'
        ).camera;
      }
    });

    const createFakeWheelEvent = (target: unknown, ctrlKey: boolean, deltaY: number) => {
      const ev = new Event('wheel', { cancelable: true, bubbles: true }) as Event & {
        ctrlKey: boolean;
        deltaX: number;
        deltaY: number;
        deltaMode: number;
      };
      Object.defineProperty(ev, 'target', { value: target, configurable: true });
      ev.ctrlKey = ctrlKey;
      ev.deltaX = 0;
      ev.deltaY = deltaY;
      ev.deltaMode = 0;
      return ev;
    };

    // A) Pellizco (ctrlKey = true) sobre un PANEL -> defaultPrevented = true y NO cambia zoom del mapa
    const panelPinch = createFakeWheelEvent(fakePanelEl, true, -12);
    fakeWindow.dispatchEvent(panelPinch);
    expect(panelPinch.defaultPrevented).toBe(true);
    expect(canvasPinchCalls).toBe(0);
    expect(mapCamera.zoom).toBe(0.5);

    // B) Wheel normal sin ctrlKey sobre un panel -> NO lo bloquea el guard (permite scroll vertical en el panel)
    const panelScroll = createFakeWheelEvent(fakePanelEl, false, 40);
    fakeWindow.dispatchEvent(panelScroll);
    expect(panelScroll.defaultPrevented).toBe(false);
    expect(mapCamera.zoom).toBe(0.5);

    // C) Pellizco (ctrlKey = true) sobre el LIENZO -> defaultPrevented = true y SÍ hace zoom en el mapa
    const canvasPinch = createFakeWheelEvent(fakeCanvasChild, true, -12);
    fakeWindow.dispatchEvent(canvasPinch);
    expect(canvasPinch.defaultPrevented).toBe(true);
    expect(canvasPinchCalls).toBe(1);
    expect(mapCamera.zoom).toBeGreaterThan(0.5);

    // D) Eventos gesture* de Safari -> todos con defaultPrevented = true
    for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
      const gEv = new Event(name, { cancelable: true });
      fakeWindow.dispatchEvent(gEv);
      expect(gEv.defaultPrevented).toBe(true);
    }

    // E) Al cerrar el editor (cleanup), el listener global queda retirado
    const zoomBeforeClose = mapCamera.zoom;
    cleanup();
    const afterClosePinch = createFakeWheelEvent(fakeCanvasChild, true, -20);
    fakeWindow.dispatchEvent(afterClosePinch);
    expect(afterClosePinch.defaultPrevented).toBe(false);
    expect(canvasPinchCalls).toBe(1);
    expect(mapCamera.zoom).toBe(zoomBeforeClose);

    // F) Aviso visualViewport.scale > 1 + touch-action en lienzo y paneles
    expect(isPageVisualViewportZoomed({ visualViewport: { scale: 1 } })).toBe(false);
    expect(isPageVisualViewportZoomed({ visualViewport: { scale: 1.4 } })).toBe(true);
    expect(PAGE_ZOOMED_NOTICE_TEXT).toContain('La página está ampliada');

    const root = process.cwd();
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');
    const explorerSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/LocalAssetExplorer.tsx'), 'utf8');
    const toolsSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');

    expect(canvasSrc).toContain("touchAction: 'none'");
    expect(explorerSrc).toContain("touchAction: 'pan-y'");
    expect(toolsSrc).toContain("touchAction: 'pan-y'");
    expect(appSrc).toContain('installEditorPinchZoomGuard');
    expect(appSrc).toContain('isPageVisualViewportZoomed');
  });

  it('7. Permiso de carpeta caducado (prompt): muestra aviso de Reconectar, evita sustitutos silenciosos, detecta archivo faltante y recarga texturas al reconectar', () => {
    const doc = createEditorMapDocument({ name: 'Mapa con texturas locales' });
    const faRef = {
      folderId: 'folder_fa',
      relativePath: 'textures/terrain/Grass_01.webp',
      name: 'Grass 01'
    };
    const roadRef = {
      folderId: 'folder_fa',
      relativePath: 'textures/paths/Cobble_Road.webp',
      name: 'Cobble Road'
    };
    doc.terrain.slots[0].assetRef = faRef;
    doc.paths = [
      {
        id: 'p1',
        points: [
          { x: 100, y: 100 },
          { x: 500, y: 200 }
        ],
        assetRef: roadRef,
        widthPx: 256,
        scale: 1,
        flipSide: false,
        closed: false,
        opacity: 1,
        zIndex: 0
      }
    ];

    // Con permiso en 'prompt' tras recargar Chrome -> detecta la carpeta bloqueada
    const statusesPrompt = {
      folder_fa: { id: 'folder_fa', name: 'Forgotten Adventures', permission: 'prompt' as const }
    };
    const blocked = detectBlockedFoldersForEditor(doc, [], statusesPrompt);
    expect(blocked).toHaveLength(1);
    expect(blocked[0].name).toBe('Forgotten Adventures');
    expect(blocked[0].permission).toBe('prompt');

    // Diagnóstico de textura que falló por permiso vs archivo movido
    expect(hasExpectedTextureAsset(roadRef)).toBe(true);
    expect(classifyTextureLoadFailure(roadRef, statusesPrompt)).toEqual({
      reason: 'permission_required',
      folderId: 'folder_fa',
      folderName: 'Forgotten Adventures'
    });

    // Tras pulsar Reconectar -> permiso pasa a 'granted', desaparece el bloqueo
    const statusesGranted = {
      folder_fa: { id: 'folder_fa', name: 'Forgotten Adventures', permission: 'granted' as const }
    };
    expect(detectBlockedFoldersForEditor(doc, [], statusesGranted)).toHaveLength(0);

    // Si la carpeta SÍ está conectada pero un archivo concreto fue movido/borrado -> avisa con su nombre
    const missingDiag = classifyTextureLoadFailure(roadRef, statusesGranted);
    expect(missingDiag).toEqual({
      reason: 'file_missing',
      folderId: 'folder_fa',
      folderName: 'Forgotten Adventures',
      relativePath: 'textures/paths/Cobble_Road.webp',
      fileName: 'Cobble_Road.webp'
    });

    // clearFolderCache existe en localEditorTextureLoader para recargar limpiamente al reconectar
    expect(typeof localEditorTextureLoader.clearFolderCache).toBe('function');
    localEditorTextureLoader.clearFolderCache('folder_fa');

    // Verificación en Canvas, App y Explorador:
    // - Aviso grande sobre el lienzo con botón Reconectar
    // - Sin sustitutos marrón/gris en silencio para patrones y caminos
    // - Botón "Reconectar carpeta" a ancho completo en el explorador estrecho
    // - Al reconectar se incrementa textureReloadVersion y todas las capas recargan sus texturas
    const root = process.cwd();
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');
    const explorerSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/LocalAssetExplorer.tsx'), 'utf8');

    expect(canvasSrc).toContain('No tengo permiso para leer la carpeta');
    expect(canvasSrc).toContain('onReconnectFolder');
    expect(canvasSrc).toContain('No se pudo leer la textura');
    expect(canvasSrc).not.toContain('0xd97706'); // eliminado sustituto marrón silencioso de caminos
    expect(canvasSrc).not.toContain('0x475569'); // eliminado sustituto gris silencioso de patrones
    expect(appSrc).toContain('clearFolderCache');
    expect(appSrc).toContain('setTextureReloadVersion');
    expect(explorerSrc).toContain('Reconectar carpeta');
    expect(explorerSrc).toContain('w-full py-1 px-2 rounded bg-amber-600');
  });

  it('8. Flujo herramienta ↔ explorador: filtro automático por pestaña, Terreno Ranura 2 -> Pincel, deselección segura y un solo sistema de filtros', () => {
    // 1. La herramienta manda sobre el explorador (Cuevas -> Terreno)
    expect(getExplorerToolFilterForActiveTool('terrain_brush')).toBe('terrain');
    expect(getExplorerToolFilterForActiveTool('cave_brush')).toBe('terrain');
    expect(getExplorerToolFilterForActiveTool('pattern_rect')).toBe('pattern');
    expect(getExplorerToolFilterForActiveTool('path_draw')).toBe('path');
    expect(getExplorerToolFilterForActiveTool('wall_draw')).toBe('wall');
    expect(getExplorerToolFilterForActiveTool('portal_place')).toBe('portal');

    // Etiqueta contextual clara arriba del explorador (con Ranura 2 y al pulsar "Ver todo")
    expect(
      getExplorerContextBanner({
        activeTool: 'terrain_brush',
        activeTerrainSlotIndex: 1, // Ranura 2
        caveFloorSlotIndex: 0,
        selectedToolType: 'terrain'
      })
    ).toBe('Mostrando: texturas de Terreno para la Ranura 2');

    expect(
      getExplorerContextBanner({
        activeTool: 'cave_brush',
        activeTerrainSlotIndex: 0,
        caveFloorSlotIndex: 2, // Ranura 3
        selectedToolType: 'terrain'
      })
    ).toBe('Mostrando: texturas de Terreno para el suelo de la Cueva (Ranura 3)');

    expect(
      getExplorerContextBanner({
        activeTool: 'path_draw',
        activeTerrainSlotIndex: 0,
        caveFloorSlotIndex: 0,
        selectedToolType: 'All'
      })
    ).toBe('Mostrando: todos los assets');

    // 2. Terreno con Ranura 2 activa: al asignar textura activa Pincel (terrain_brush) y actualiza exactamente slots[1]
    const doc = createEditorMapDocument({ name: 'Prueba Ranura 2' });
    const grassRef = {
      folderId: 'f1',
      relativePath: 'textures/terrain/Grass_Lush.webp',
      name: 'Grass Lush'
    };
    const terrainDecision = resolveAssetActivationAction('terrain', 'terrain_erase');
    expect(terrainDecision.nextTool).toBe('terrain_brush');
    const activeSlotIdx = 1; // Ranura 2
    doc.terrain.slots = doc.terrain.slots.map((s) =>
      s.index === activeSlotIdx ? { ...s, assetRef: grassRef } : s
    );
    expect(doc.terrain.slots[0].assetRef).toBeNull();
    expect(doc.terrain.slots[1].assetRef).toEqual(grassRef);

    // 3. Nada se modifica sin querer: con un camino seleccionado fuera de modo Editar NO se cambia su textura
    expect(shouldApplyTextureToSelectedElement('path_draw', 'path', 'path_1')).toBe(false);
    expect(shouldApplyTextureToSelectedElement('path_points', 'path', 'path_1')).toBe(false);
    expect(shouldApplyTextureToSelectedElement('wall_select', 'path', 'path_1')).toBe(false);
    expect(shouldApplyTextureToSelectedElement('terrain_brush', 'path', 'path_1')).toBe(false);
    // SOLO en modo Editar ('path_select') con camino seleccionado se modifica, y con aviso Ctrl+Z
    expect(shouldApplyTextureToSelectedElement('path_select', 'path', 'path_1')).toBe(true);
    expect(shouldApplyTextureToSelectedElement('path_select', 'path', null)).toBe(false);
    expect(shouldApplyTextureToSelectedElement('wall_select', 'wall', 'wall_1')).toBe(true);
    expect(shouldApplyTextureToSelectedElement('wall_draw', 'wall', 'wall_1')).toBe(false);
    expect(shouldApplyTextureToSelectedElement('pattern_select', 'pattern', 'pat_1')).toBe(true);
    expect(shouldApplyTextureToSelectedElement('pattern_rect', 'pattern', 'pat_1')).toBe(false);
    expect(shouldApplyTextureToSelectedElement('portal_select', 'portal', 'por_1')).toBe(true);
    expect(shouldApplyTextureToSelectedElement('portal_place', 'portal', 'por_1')).toBe(false);
    expect(getTextureChangedUndoNotice('path')).toBe(
      'Textura del camino cambiada (Ctrl+Z para deshacer)'
    );

    // 4. Un solo sistema de filtros: subcategorías y etiquetas en español para Caminos (Alfombras, Vallas, Cuerdas, Acantilados)
    const sampleAssets: EditorAssetRecord[] = [
      {
        id: 'a1',
        folderId: 'f1',
        relativePath: 'textures/paths/Rugs/Red_Rug_01.webp',
        fileName: 'Red_Rug_01.webp',
        cleanName: 'Red Rug 01',
        ext: 'webp',
        category: 'Terrain',
        toolType: 'path',
        subcategory: 'Rugs',
        folderPath: 'textures/paths/Rugs',
        tags: ['rug', 'carpet'],
        ddTags: ['Rugs'],
        sizeBytes: 1000,
        lastModified: 1,
        isFavorite: false
      },
      {
        id: 'a2',
        folderId: 'f1',
        relativePath: 'textures/paths/Fences/Wood_Fence.webp',
        fileName: 'Wood_Fence.webp',
        cleanName: 'Wood Fence',
        ext: 'webp',
        category: 'Terrain',
        toolType: 'path',
        subcategory: 'Fences',
        folderPath: 'textures/paths/Fences',
        tags: ['fence'],
        ddTags: ['Fences'],
        sizeBytes: 1000,
        lastModified: 1,
        isFavorite: false
      },
      {
        id: 'a3',
        folderId: 'f1',
        relativePath: 'textures/paths/Cliffs/Rocky_Cliff.webp',
        fileName: 'Rocky_Cliff.webp',
        cleanName: 'Rocky Cliff',
        ext: 'webp',
        category: 'Terrain',
        toolType: 'path',
        subcategory: 'Cliffs',
        folderPath: 'textures/paths/Cliffs',
        tags: ['cliff'],
        ddTags: ['Cliffs', 'Ropes'],
        sizeBytes: 1000,
        lastModified: 1,
        isFavorite: false
      },
      {
        id: 'a4',
        folderId: 'f1',
        relativePath: 'textures/terrain/Grass/Lush_Grass.webp',
        fileName: 'Lush_Grass.webp',
        cleanName: 'Lush Grass',
        ext: 'webp',
        category: 'Terrain',
        toolType: 'terrain',
        subcategory: 'Grass',
        folderPath: 'textures/terrain/Grass',
        tags: ['grass'],
        ddTags: ['Grass'],
        sizeBytes: 1000,
        lastModified: 1,
        isFavorite: false
      }
    ];

    const pathSubfilters = buildToolSubfilters(sampleAssets, 'path');
    const labels = pathSubfilters.map((s) => s.label);
    expect(labels).toContain('Alfombras');
    expect(labels).toContain('Vallas');
    expect(labels).toContain('Acantilados');
    expect(labels).toContain('Cuerdas');
    expect(labels).not.toContain('Hierba'); // pertenece a Terreno, no a Caminos

    const onlyRugs = filterEditorAssets(sampleAssets, {
      toolType: 'path',
      subfilterKey: 'alfombras'
    });
    expect(onlyRugs.map((a) => a.id)).toEqual(['a1']);

    // Verificación en UI: sin árbol de categorías mezclado, con "Ver todo", panel de Terreno inline y deselección al cambiar herramienta
    const root = process.cwd();
    const explorerSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/LocalAssetExplorer.tsx'), 'utf8');
    const toolsSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorApp.tsx'), 'utf8');

    expect(explorerSrc).toContain('Ver todo');
    expect(explorerSrc).toContain('Subcategorías y etiquetas');
    expect(explorerSrc).not.toContain('selectedCategory');
    expect(explorerSrc).not.toContain('Todas las categorías');
    expect(toolsSrc).toContain('TerrainPanelSection');
    expect(appSrc).toContain('handleSelectTool');
    expect(appSrc).toContain('shouldApplyTextureToSelectedElement');
    expect(appSrc).toContain('getTextureChangedUndoNotice');
  });

  it('9. Panel de Terreno estilo Dungeondraft: ranuras con miniatura, selector inline, arrastrar pinta, clic derecho/Alt borra, [ y ] tamaño y guía visible', () => {
    const doc = createEditorMapDocument({ name: 'Mapa Terreno DD', cols: 20, rows: 15, pixelsPerGrid: 256 });

    // A) Guía visible paso 1 (sin suelo base)
    const g1 = getTerrainWorkflowGuide(doc.terrain.slots, 0);
    expect(g1.currentStep).toBe(1);
    expect(g1.stepsText).toBe(TERRAIN_GUIDE_STEPS_TEXT);

    // B) Clic en Ranura 1 vacía -> abre la rejilla inline de Terreno para la Ranura 1
    const clickEmptyBase = resolveTerrainSlotCardClick(doc.terrain.slots, 0, null);
    expect(clickEmptyBase.nextActiveSlotIndex).toBe(0);
    expect(clickEmptyBase.openPickerForSlot).toBe(0);

    // Asignar textura de césped a Suelo base (Ranura 1) -> pasa al paso 2
    doc.terrain.slots[0].assetRef = {
      folderId: 'f1',
      relativePath: 'textures/terrain/Grass_01.webp',
      name: 'Grass 01'
    };
    const g2 = getTerrainWorkflowGuide(doc.terrain.slots, 0);
    expect(g2.currentStep).toBe(2);

    // C) Clic en Ranura 2 vacía -> abre la rejilla inline de Terreno para la Ranura 2
    const clickEmptySlot2 = resolveTerrainSlotCardClick(doc.terrain.slots, 1, null);
    expect(clickEmptySlot2.nextActiveSlotIndex).toBe(1);
    expect(clickEmptySlot2.openPickerForSlot).toBe(1);

    // Al elegir una miniatura de tierra -> se asigna a la Ranura 2 y el Pincel queda activo
    doc.terrain.slots[1].assetRef = {
      folderId: 'f1',
      relativePath: 'textures/terrain/Dirt_Path.webp',
      name: 'Dirt Path'
    };
    const clickFilledSlot2 = resolveTerrainSlotCardClick(doc.terrain.slots, 1, 1);
    expect(clickFilledSlot2.nextActiveSlotIndex).toBe(1);
    expect(clickFilledSlot2.openPickerForSlot).toBeNull();
    expect(clickFilledSlot2.activateBrushTool).toBe(true);

    const g3 = getTerrainWorkflowGuide(doc.terrain.slots, 1);
    expect(g3.currentStep).toBe(3);

    // D) Arrastrar con clic izquierdo pinta en el mapa de mezcla de la Ranura 2 (blendMaps[1])
    const paintMode = resolveTerrainPointerBrushMode('terrain_brush', 0, false, 1);
    expect(paintMode).toBe('paint');

    const startMask = worldToMaskCoords(
      600,
      600,
      doc.cols,
      doc.rows,
      doc.pixelsPerGrid,
      doc.terrain.maskWidth,
      doc.terrain.maskHeight
    );
    const endMask = worldToMaskCoords(
      1400,
      600,
      doc.cols,
      doc.rows,
      doc.pixelsPerGrid,
      doc.terrain.maskWidth,
      doc.terrain.maskHeight
    );

    const dirtyPaint = applyTerrainBrushStroke(doc.terrain, {
      x0: startMask.mx,
      y0: startMask.my,
      x1: endMask.mx,
      y1: endMask.my,
      radiusMaskPx: 18,
      slotIndex: 1,
      hardness: 0.5,
      opacity: 1,
      mode: paintMode!
    });
    expect(dirtyPaint).not.toBeNull();
    const midIdx = Math.round(startMask.my) * doc.terrain.maskWidth + Math.round((startMask.mx + endMask.mx) / 2);
    expect(doc.terrain.blendMaps[1][midIdx]).toBeGreaterThan(200);

    // E) Clic derecho (button = 2) o Alt + arrastrar (altKey = true) borra (vuelve al suelo base)
    const rightClickMode = resolveTerrainPointerBrushMode('terrain_brush', 2, false, 1);
    const altClickMode = resolveTerrainPointerBrushMode('terrain_brush', 0, true, 1);
    expect(rightClickMode).toBe('erase');
    expect(altClickMode).toBe('erase');

    applyTerrainBrushStroke(doc.terrain, {
      x0: startMask.mx,
      y0: startMask.my,
      x1: endMask.mx,
      y1: endMask.my,
      radiusMaskPx: 24,
      slotIndex: 0,
      hardness: 1,
      opacity: 1,
      mode: rightClickMode!
    });
    expect(doc.terrain.blendMaps[1][midIdx]).toBe(0);

    // F) Teclas [ y ] cambian el tamaño del pincel acotado a [0.5, 10]
    expect(stepTerrainBrushSize(2.5, ']')).toBe(3);
    expect(stepTerrainBrushSize(2.5, '[')).toBe(2);
    expect(stepTerrainBrushSize(TERRAIN_BRUSH_MIN_CELLS, '[')).toBe(TERRAIN_BRUSH_MIN_CELLS);
    expect(stepTerrainBrushSize(TERRAIN_BRUSH_MAX_CELLS, ']')).toBe(TERRAIN_BRUSH_MAX_CELLS);
    expect(stepTerrainBrushSize(2.5, 'a')).toBeNull();

    // G) Verificación en UI y aislamiento local (sin Supabase ni Biblioteca del juego)
    const root = process.cwd();
    const panelSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/TerrainPanelSection.tsx'), 'utf8');
    const helpersSrc = fs.readFileSync(path.join(root, 'src/modules/mapEditor/terrainPanelHelpers.ts'), 'utf8');
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');

    expect(panelSrc).toContain('Suelo base');
    expect(panelSrc).toContain('Cambiar');
    expect(panelSrc).toContain('Rellenar todo');
    expect(panelSrc).toContain('1. Elige un suelo base');
    expect(panelSrc).toContain('2. Elige otra textura en la ranura 2');
    expect(panelSrc).toContain('3. Pinta arrastrando sobre el mapa');
    expect(canvasSrc).toContain('TerrainBrushPreviewLayer');
    expect(canvasSrc).toContain('stepTerrainBrushSize');
    expect(canvasSrc).toContain('resolveTerrainPointerBrushMode');

    for (const src of [panelSrc, helpersSrc]) {
      expect(src).not.toMatch(/supabaseClient|from\s+['"].*cloudSync|from\s+['"].*cloudGameSync|db\.assets\b/);
    }
  });

  it('10. Puertas sin paredes: aviso junto al cursor con "Ir a Paredes", vista previa fantasma imantada y Puerta suelta (sin pared) guardada como portal', async () => {
    await db.editorMaps.clear();

    // A) Sin paredes en el mapa y freestanding = false -> aviso claro y NO se crea ningún portal
    const noWallPreview = resolvePortalPlacementPreview({
      walls: [],
      rawWorld: { x: 640, y: 512 },
      snappedWorld: { x: 640, y: 512 },
      widthPx: 256,
      freestanding: false,
      freestandingAngleRad: 0
    });
    expect(noWallPreview.mode).toBe('no_wall_nearby');
    expect(noWallPreview.snap).toBeNull();
    expect(noWallPreview.warningMessage).toBe(NO_WALL_FOR_PORTAL_MESSAGE);
    expect(noWallPreview.warningMessage).toBe(
      'Las puertas se colocan sobre una pared: dibuja una pared primero'
    );

    // B) Con paredes: al acercar el cursor, la vista previa fantasma se imanta a la pared más cercana (posición y ángulo)
    const wallNear = createEditorWallShape({
      points: [
        { x: 256, y: 512 },
        { x: 1280, y: 512 }
      ],
      closed: false,
      assetRef: { folderId: 'f1', relativePath: 'textures/walls/stone.webp', name: 'Stone' }
    });
    const wallFar = createEditorWallShape({
      points: [
        { x: 256, y: 1500 },
        { x: 1280, y: 1500 }
      ],
      closed: false,
      assetRef: { folderId: 'f1', relativePath: 'textures/walls/stone.webp', name: 'Stone' }
    });

    const ghostSnapped = resolvePortalPlacementPreview({
      walls: [wallNear, wallFar],
      rawWorld: { x: 760, y: 545 },
      snappedWorld: { x: 760, y: 545 },
      widthPx: 256,
      freestanding: false,
      freestandingAngleRad: 0
    });
    expect(ghostSnapped.mode).toBe('snapped_wall');
    if (ghostSnapped.mode === 'snapped_wall') {
      expect(ghostSnapped.snap.wallId).toBe(wallNear.id);
      expect(ghostSnapped.x).toBeCloseTo(760, 1);
      expect(ghostSnapped.y).toBeCloseTo(512, 1);
      expect(Math.abs(ghostSnapped.angleRad)).toBeLessThan(0.01);
      expect(ghostSnapped.bounds[0].x).toBeCloseTo(760 - 128, 1);
      expect(ghostSnapped.bounds[1].x).toBeCloseTo(760 + 128, 1);
    }

    // C) Puerta suelta (sin pared): colocación libre con imán a la cuadrícula y giro libre (60°), guardada en Dexie como portal
    const snappedPos = snapPointToGridAndShapes(
      { x: 520, y: 760 },
      { enabled: true, pixelsPerGrid: 256 }
    );
    const angleRad = (60 * Math.PI) / 180;
    const freePreview = resolvePortalPlacementPreview({
      walls: [],
      rawWorld: { x: 520, y: 760 },
      snappedWorld: { x: snappedPos.x, y: snappedPos.y },
      widthPx: 256,
      freestanding: true,
      freestandingAngleRad: angleRad
    });
    expect(freePreview.mode).toBe('freestanding');
    expect(freePreview.x).toBe(512);
    expect(freePreview.y).toBe(768);
    expect(freePreview.angleRad).toBeCloseTo(angleRad, 5);

    const doorRef = {
      folderId: 'f1',
      relativePath: 'textures/portals/Oak_Door_01.png',
      name: 'Oak Door 01'
    };
    const freeDoor = createFreestandingPortalShape({
      x: freePreview.x,
      y: freePreview.y,
      angleRad: freePreview.angleRad,
      assetRef: doorRef,
      widthPx: 256,
      kind: 'door',
      isOpen: false,
      flipped180: false
    });
    expect(isFreestandingPortal(freeDoor)).toBe(true);
    expect(freeDoor.wallId).toBeNull();
    expect(freeDoor.assetRef).toEqual(doorRef);
    expect(freeDoor.blocksLight).toBe(true);
    expect(freeDoor.bounds).toHaveLength(2);

    // Girar libremente la puerta suelta recalcula bounds
    const rotatedFree = updatePortalProperties(freeDoor, { angleRad: Math.PI / 2 });
    expect(rotatedFree.bounds[0].x).toBeCloseTo(512, 1);
    expect(rotatedFree.bounds[0].y).toBeCloseTo(768 - 128, 1);
    expect(rotatedFree.bounds[1].y).toBeCloseTo(768 + 128, 1);

    // No se borra si se editan/eliminan paredes (reprojectPortalsAfterWallEdit conserva las puertas sueltas)
    const keptAfterWallEdit = reprojectPortalsAfterWallEdit([], [rotatedFree]);
    expect(keptAfterWallEdit).toHaveLength(1);
    expect(keptAfterWallEdit[0].id).toBe(rotatedFree.id);

    // Se exporta/visualiza como portal normal en Líneas de visión
    const los = computeMapLineOfSightOverlay({ walls: [], portals: [rotatedFree] });
    expect(los.doors).toHaveLength(1);
    expect(los.doors[0].id).toBe(rotatedFree.id);

    // Persistencia en Dexie (editorMaps): conserva posición, ángulo, textura y freestanding
    const mapDoc = await createAndSaveEditorMap({ name: 'Mapa Puerta Suelta' });
    mapDoc.portals = [rotatedFree];
    await saveEditorMap(mapDoc);

    const reopened = await getEditorMap(mapDoc.id);
    expect(reopened?.portals).toHaveLength(1);
    const savedPortal = reopened!.portals![0];
    expect(isFreestandingPortal(savedPortal)).toBe(true);
    expect(savedPortal.x).toBe(512);
    expect(savedPortal.y).toBe(768);
    expect(savedPortal.angleRad).toBeCloseTo(Math.PI / 2, 5);
    expect(savedPortal.assetRef).toEqual(doorRef);

    // Verificación en UI: aviso con botón "Ir a Paredes", capa fantasma de textura y opción "Puerta suelta (sin pared)"
    const root = process.cwd();
    const canvasSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorCanvas.tsx'), 'utf8');
    const toolsSrc = fs.readFileSync(path.join(root, 'src/ui/mapEditor/MapEditorToolsPanel.tsx'), 'utf8');

    expect(canvasSrc).toContain('NO_WALL_FOR_PORTAL_MESSAGE');
    expect(canvasSrc).toContain('Ir a Paredes');
    expect(canvasSrc).toContain('PortalGhostPreviewLayer');
    expect(toolsSrc).toContain('Puerta suelta (sin pared)');
    expect(toolsSrc).toContain('Ir a Paredes');
  });
});
