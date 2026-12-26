import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import { CameraState, PlayerFrameSize, PlayerViewport } from '../../types/game';
import { getPlayerFrameWorldBounds } from '../../modules/camera/playerFrameUtils';

export class PlayerFrameLayout extends Container {
  private graphics: Graphics;
  private labelText: Text;
  private labelBg: Graphics;
  private isMaster: boolean;

  constructor(isMaster: boolean) {
    super();
    this.isMaster = isMaster;

    this.graphics = new Graphics();
    this.addChild(this.graphics);

    this.labelBg = new Graphics();
    this.labelText = new Text({
      text: 'TV',
      style: new TextStyle({
        fontFamily: 'system-ui, sans-serif',
        fontSize: 12,
        fontWeight: 'bold',
        fill: '#10b981',
        align: 'center'
      })
    });
    this.labelText.anchor.set(0.5);

    this.addChild(this.labelBg);
    this.addChild(this.labelText);
  }

  public getFrameWorldBounds(
    playerCamera: CameraState,
    viewport?: PlayerViewport,
    playerFrame?: PlayerFrameSize | null
  ) {
    return getPlayerFrameWorldBounds(playerCamera, viewport, playerFrame);
  }

  public update(
    playerCamera: CameraState,
    viewport?: PlayerViewport,
    visible = true,
    playerFrame?: PlayerFrameSize | null
  ) {
    this.graphics.clear();
    this.labelBg.clear();

    if (!this.isMaster || !visible) {
      this.visible = false;
      return;
    }

    this.visible = true;
    const bounds = this.getFrameWorldBounds(playerCamera, viewport, playerFrame);
    const { x, y, width, height, isCustom } = bounds;
    const invScale = 1 / Math.min(1, Math.max(0.05, playerCamera.zoom || 1));

    // Dibujar marco verde del área visible para jugadores (TV)
    this.graphics.rect(x, y, width, height);
    this.graphics.stroke({
      width: 2.5 * invScale,
      color: 0x10b981,
      alpha: 0.85
    });

    // Manijas en las 4 esquinas para escalar proporcionalmente
    const handleRadius = 6 * invScale;
    const corners = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height }
    ];

    for (const c of corners) {
      this.graphics.circle(c.x, c.y, handleRadius);
      this.graphics.fill({ color: 0x10b981 });
      this.graphics.stroke({ width: 1.5 * invScale, color: 0xffffff });
    }

    // Manijas en los 4 lados para estirar el marco en rectángulo libre
    const sideLen = 18 * invScale;
    const sideThick = 6 * invScale;
    const midX = x + width / 2;
    const midY = y + height / 2;
    const sideHandles = [
      { rx: midX - sideLen / 2, ry: y - sideThick / 2, rw: sideLen, rh: sideThick }, // top
      { rx: midX - sideLen / 2, ry: y + height - sideThick / 2, rw: sideLen, rh: sideThick }, // bottom
      { rx: x - sideThick / 2, ry: midY - sideLen / 2, rw: sideThick, rh: sideLen }, // left
      { rx: x + width - sideThick / 2, ry: midY - sideLen / 2, rw: sideThick, rh: sideLen } // right
    ];
    for (const sh of sideHandles) {
      this.graphics.roundRect(sh.rx, sh.ry, sh.rw, sh.rh, 3 * invScale);
      this.graphics.fill({ color: 0x10b981 });
      this.graphics.stroke({ width: 1.5 * invScale, color: 0xffffff });
    }

    // Etiqueta "TV" (o "TV ▭" si tiene recorte rectangular) en la esquina superior izquierda
    const labelStr = isCustom ? 'TV ▭' : 'TV';
    if (this.labelText.text !== labelStr) {
      this.labelText.text = labelStr;
    }
    const badgeW = isCustom ? 44 : 32;
    this.labelText.x = x + 8 + badgeW / 2;
    this.labelText.y = y + 14;

    this.labelBg.roundRect(x + 8, y + 4, badgeW, 20, 4);
    this.labelBg.fill({ color: 0x064e3b, alpha: 0.9 });
    this.labelBg.stroke({ width: 1, color: 0x10b981 });
  }
}
