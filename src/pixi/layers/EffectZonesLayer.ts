import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { Entity } from '../../types/entity';
import { parseColor } from '../../utils/color';
import { normalizeDegrees } from '../../modules/effects/effectZones';

interface ZoneNodeRuntime {
  container: Container;
  gfx: Graphics;
  labelText: Text;
  lastSig: string;
}

const LABEL_STYLE = new TextStyle({
  fontFamily: 'system-ui, -apple-system, sans-serif',
  fontSize: 13,
  fontWeight: '700',
  fill: 0xffffff,
  stroke: { color: 0x020617, width: 3.5 },
  align: 'center'
});

/**
 * Capa que dibuja las «Zonas de efecto» (`type === 'zone'`, círculo o cono)
 * POR DEBAJO de las fichas (`PlayfieldLayer`) y POR DEBAJO de la niebla de guerra (`FogLayer`),
 * de modo que los jugadores solo ven la parte que cae dentro de su visión.
 */
export class EffectZonesLayer extends Container {
  private isMaster: boolean;
  private nodes = new Map<string, ZoneNodeRuntime>();

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;
    this.sortableChildren = true;
  }

  public syncEntities(
    entities: readonly Entity[],
    gridSize: number,
    selectedIds: readonly string[] = [],
    isPlayerPreview = false
  ): void {
    const safeGrid = Math.max(1, Number.isFinite(gridSize) ? gridSize : 70);
    const evaluatePlayerVisibility = !this.isMaster || isPlayerPreview;
    const selectedSet = new Set(selectedIds);
    const activeIds = new Set<string>();

    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (entity.type !== 'zone' || !entity.zone) continue;
      activeIds.add(entity.id);

      let rt = this.nodes.get(entity.id);
      if (!rt) {
        const container = new Container();
        const gfx = new Graphics();
        const labelText = new Text({ text: '', style: LABEL_STYLE });
        labelText.anchor.set(0.5, 0.5);
        container.addChild(gfx);
        container.addChild(labelText);
        this.addChild(container);
        rt = { container, gfx, labelText, lastSig: '' };
        this.nodes.set(entity.id, rt);
      }

      const zone = entity.zone;
      const isSelected = !evaluatePlayerVisibility && selectedSet.has(entity.id);

      if (evaluatePlayerVisibility && !entity.visibleToPlayers) {
        rt.container.visible = false;
        continue;
      }

      rt.container.visible = true;
      rt.container.x = entity.x;
      rt.container.y = entity.y;
      rt.container.zIndex = entity.zIndex ?? 5;
      rt.container.alpha = !evaluatePlayerVisibility && !entity.visibleToPlayers ? 0.42 : 1.0;

      const isLegacyAttached = Boolean(zone.attachedEffectId);
      const dirDeg = normalizeDegrees(zone.directionDeg);
      const sig = [
        zone.shape,
        zone.radiusSquares,
        zone.lengthSquares,
        zone.angleDeg,
        dirDeg,
        zone.color,
        isLegacyAttached ? '' : zone.label || '',
        isLegacyAttached ? 1 : 0,
        safeGrid,
        isSelected ? 1 : 0
      ].join('|');

      if (rt.lastSig === sig) continue;
      rt.lastSig = sig;

      const colorNum = parseColor(zone.color || '#38bdf8', 0x38bdf8).rgb;
      const gfx = rt.gfx;
      gfx.clear();

      if (zone.shape === 'circle') {
        const radiusPx = Math.max(0.5, zone.radiusSquares) * safeGrid;
        if (isLegacyAttached) {
          // Zonas enganchadas legacy: solo aro fino discontinuo (sin relleno azul ni letrero)
          const circumference = 2 * Math.PI * radiusPx;
          const dashCount = Math.max(16, Math.round(circumference / 16));
          for (let d = 0; d < dashCount; d++) {
            const a0 = (d / dashCount) * Math.PI * 2;
            const a1 = ((d + 0.55) / dashCount) * Math.PI * 2;
            gfx.moveTo(Math.cos(a0) * radiusPx, Math.sin(a0) * radiusPx);
            gfx.lineTo(Math.cos(a1) * radiusPx, Math.sin(a1) * radiusPx);
          }
          gfx.stroke({ width: 1.5, color: colorNum, alpha: 0.75 });
          rt.labelText.visible = false;
          continue;
        }
        gfx.circle(0, 0, radiusPx);
        gfx.fill({ color: colorNum, alpha: isSelected ? 0.28 : 0.22 });
        gfx.stroke({
          width: isSelected ? 3.5 : 2.5,
          color: isSelected ? 0xffffff : colorNum,
          alpha: 0.9
        });
        if (isSelected) {
          gfx.circle(0, 0, Math.max(4, radiusPx - 3));
          gfx.stroke({ width: 1.5, color: colorNum, alpha: 0.95 });
        }
        // Punto central discreto
        gfx.circle(0, 0, 4);
        gfx.fill({ color: colorNum, alpha: 0.85 });

        rt.labelText.x = 0;
        rt.labelText.y = 0;
      } else {
        // Cono desde origen (0, 0) en dirección dirDeg
        const lengthPx = Math.max(0.5, zone.lengthSquares) * safeGrid;
        const dirRad = (dirDeg * Math.PI) / 180;
        const halfRad = (Math.max(5, Math.min(360, zone.angleDeg)) * Math.PI) / 360;
        const startRad = dirRad - halfRad;
        const endRad = dirRad + halfRad;
        const steps = Math.max(12, Math.ceil(zone.angleDeg / 4));

        const pts: number[] = [0, 0];
        for (let s = 0; s <= steps; s++) {
          const a = startRad + ((endRad - startRad) * s) / steps;
          pts.push(Math.cos(a) * lengthPx, Math.sin(a) * lengthPx);
        }
        gfx.poly(pts, true);
        gfx.fill({ color: colorNum, alpha: isSelected ? 0.3 : 0.24 });
        gfx.stroke({
          width: isSelected ? 3.5 : 2.5,
          color: isSelected ? 0xffffff : colorNum,
          alpha: 0.9
        });

        // Punto de origen del cono
        gfx.circle(0, 0, 5);
        gfx.fill({ color: colorNum, alpha: 0.95 });

        // Posicionar etiqueta a 58 % del largo en la dirección del cono
        rt.labelText.x = Math.cos(dirRad) * lengthPx * 0.58;
        rt.labelText.y = Math.sin(dirRad) * lengthPx * 0.58;
      }

      const labelStr = (zone.label || '').trim();
      if (labelStr) {
        rt.labelText.text = labelStr;
        rt.labelText.visible = true;
      } else {
        rt.labelText.visible = false;
      }
    }

    // Limpiar nodos de zonas eliminadas
    for (const [id, rt] of this.nodes.entries()) {
      if (!activeIds.has(id)) {
        this.removeChild(rt.container);
        rt.container.destroy({ children: true });
        this.nodes.delete(id);
      }
    }
  }

  public dispose(): void {
    for (const rt of this.nodes.values()) {
      this.removeChild(rt.container);
      rt.container.destroy({ children: true });
    }
    this.nodes.clear();
  }
}
