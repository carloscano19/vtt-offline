import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EditorMapRecord } from '../src/types/mapEditor';
import { createEditorWallShape } from '../src/modules/mapEditor/wallAndPortalEngine';
import { buildDd2vttDocument } from '../src/modules/mapEditor/dd2vttExporter';
import { hasExpectedTextureAsset } from '../src/modules/mapEditor/editorTextureHealth';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

function makeImageMapDoc(): EditorMapRecord {
  return {
    id: 'map-vision-only-walls',
    name: 'Mapa desde imagen',
    cols: 12,
    rows: 8,
    pixelsPerGrid: 100,
    showGrid: true,
    baseImage: {
      dataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
      fileName: 'planta.png',
      mimeType: 'image/png',
      naturalWidth: 1200,
      naturalHeight: 800,
      offsetX: 0,
      offsetY: 0,
      opacity: 1
    },
    terrain: {
      slots: [null, null, null, null, null, null, null, null],
      maskWidth: 192,
      maskHeight: 128,
      blendMaps: {}
    },
    floorPatterns: [],
    walls: [],
    portals: [],
    lights: [],
    roofs: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

describe('Paredes sin textura (solo visión) en mapas desde imagen y cualquier mapa', () => {
  it('con imagen base y sin ninguna textura cargada, Puntos crea una pared Muro de 3 puntos y se exporta en line_of_sight', () => {
    const emptyAssetRef = { folderId: '', relativePath: '' };
    expect(hasExpectedTextureAsset(emptyAssetRef)).toBe(false);

    // Pared Muro de 3 puntos creada sin textura (como hace Puntos cuando wallSettings.assetRef === null)
    const wall3Pts = createEditorWallShape({
      points: [
        { x: 100, y: 100 },
        { x: 400, y: 100 },
        { x: 400, y: 300 }
      ],
      closed: false,
      assetRef: emptyAssetRef,
      kind: 'wall',
      castShadow: false,
      opacity: 1,
      zIndex: 0
    });

    // También valla baja y ventana sin textura
    const lowWall = createEditorWallShape({
      points: [
        { x: 500, y: 100 },
        { x: 700, y: 100 }
      ],
      closed: false,
      assetRef: emptyAssetRef,
      kind: 'low',
      castShadow: false,
      opacity: 1,
      zIndex: 1
    });
    const windowWall = createEditorWallShape({
      points: [
        { x: 500, y: 200 },
        { x: 700, y: 200 }
      ],
      closed: false,
      assetRef: emptyAssetRef,
      kind: 'window',
      castShadow: false,
      opacity: 1,
      zIndex: 2
    });

    expect(wall3Pts.points).toHaveLength(3);
    expect(wall3Pts.solidSegments).toHaveLength(2);
    expect(wall3Pts.kind).toBe('wall');

    const doc = makeImageMapDoc();
    doc.walls = [wall3Pts, lowWall, windowWall];

    const uvtt = buildDd2vttDocument(doc, {
      exportPixelsPerGrid: 100,
      imageBase64: TINY_PNG_B64
    });

    // La pared Muro de 3 puntos (2 segmentos) se exporta en line_of_sight
    expect(uvtt.line_of_sight.length).toBeGreaterThanOrEqual(1);
    const totalLosPts = uvtt.line_of_sight.reduce((acc, poly) => acc + poly.length, 0);
    expect(totalLosPts).toBeGreaterThanOrEqual(3);
    // Verificar coordenadas en casillas (1,1) -> (4,1) -> (4,3)
    const flatLos = uvtt.line_of_sight.flat();
    expect(flatLos).toContainEqual({ x: 1, y: 1 });
    expect(flatLos).toContainEqual({ x: 4, y: 1 });
    expect(flatLos).toContainEqual({ x: 4, y: 3 });

    // Las paredes 'low' y 'window' sin textura se exportan en wall_kinds_ext
    expect(uvtt.wall_kinds_ext).toBeDefined();
    expect(uvtt.wall_kinds_ext!.some((w) => w.kind === 'low')).toBe(true);
    expect(uvtt.wall_kinds_ext!.some((w) => w.kind === 'window')).toBe(true);
  });

  it('ni MapEditorCanvas bloquea Puntos/Sala sin textura ni dd2vttExporter dibuja paredes sin textura en el PNG', () => {
    const canvasSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/mapEditor/MapEditorCanvas.tsx'),
      'utf8'
    );
    expect(canvasSrc).not.toContain('Elige primero una textura de Paredes');

    const panelSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/ui/mapEditor/MapEditorToolsPanel.tsx'),
      'utf8'
    );
    expect(panelSrc).toContain('Sin textura (solo visión)');

    const exporterSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/modules/mapEditor/dd2vttExporter.ts'),
      'utf8'
    );
    // El exportador salta cualquier pared sin assetRef válido al dibujar la imagen PNG
    expect(exporterSrc).toContain('!hasValidAssetRef(wall.assetRef)');
  });
});
