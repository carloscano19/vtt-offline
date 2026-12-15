/**
 * baseImageRuntimeController.ts — Controlador libre de condiciones de carrera para la capa base
 * "Imagen" del Editor de Mapas (`MapEditorCanvas`).
 *
 * Garantías:
 * 1. Nunca descarta una carga asíncrona en curso si `mapId`, `blob` y `dataUrl` siguen siendo los mismos
 *    (por ejemplo cuando la detección automática de cuadrícula o el Plan B actualizan `offsetX/Y` o
 *    `pixelsPerGrid` mientras `createImageBitmap` aún está resolviendo).
 * 2. Al cambiar de `mapId` o de `blob`/`dataUrl` (p. ej. al pasar de un mapa con imagen a otro mapa
 *    con imagen, o al reabrir desde "Mis mapas"), libera inmediatamente el runtime anterior y carga el nuevo.
 * 3. Al terminar la carga asíncrona, aplica siempre las coordenadas/dimensiones/opacidad más recientes
 *    del mapa actual.
 */

import type { EditorBaseImage } from '../../types/mapEditor';

export interface BaseImageSpriteLike {
  position: { set(x: number, y: number): void };
  width: number;
  height: number;
  alpha: number;
  visible: boolean;
  parent?: { removeChild(child: unknown): void } | null;
  destroy(options?: unknown): void;
}

export interface BaseImageLayerLike {
  addChild(child: BaseImageSpriteLike): void;
  visible: boolean;
}

export interface DecodedBaseImagePayload<TTexture = unknown> {
  texture: TTexture;
  bitmap?: { close(): void };
  objectUrl?: string;
  drawSource?: CanvasImageSource | null;
}

export interface BaseImageRuntimeState<
  TSprite extends BaseImageSpriteLike = BaseImageSpriteLike,
  TTexture = unknown
> {
  mapId: string;
  blob: Blob | undefined;
  dataUrl: string | undefined;
  sprite: TSprite;
  texture: TTexture;
  bitmap?: { close(): void };
  objectUrl?: string;
}

export interface BaseImageControllerAdapters<
  TSprite extends BaseImageSpriteLike = BaseImageSpriteLike,
  TTexture = unknown
> {
  getLayer: () => BaseImageLayerLike | null;
  getLatestMap: () => { id: string; baseImage?: EditorBaseImage } | null;
  decodeImage: (baseImg: EditorBaseImage) => Promise<DecodedBaseImagePayload<TTexture> | null>;
  createSprite: (texture: TTexture) => TSprite;
  destroyTexture: (texture: TTexture) => void;
  revokeObjectUrl?: (url: string) => void;
  onDecodedSource?: (
    baseImg: EditorBaseImage,
    drawSource: CanvasImageSource | null | undefined
  ) => void;
  onDisposed?: () => void;
  onError?: (err: unknown) => void;
}

function isSameSource(
  a: { mapId: string; blob: Blob | undefined; dataUrl: string | undefined },
  b: { mapId: string; blob: Blob | undefined; dataUrl: string | undefined }
): boolean {
  return a.mapId === b.mapId && a.blob === b.blob && a.dataUrl === b.dataUrl;
}

function applyTransformToSprite(sprite: BaseImageSpriteLike, baseImg: EditorBaseImage): void {
  sprite.position.set(baseImg.offsetX || 0, baseImg.offsetY || 0);
  const sx = typeof baseImg.scaleX === 'number' && Number.isFinite(baseImg.scaleX) && baseImg.scaleX > 0 ? baseImg.scaleX : 1;
  const sy = typeof baseImg.scaleY === 'number' && Number.isFinite(baseImg.scaleY) && baseImg.scaleY > 0 ? baseImg.scaleY : 1;
  sprite.width = baseImg.naturalWidth * sx;
  sprite.height = baseImg.naturalHeight * sy;
  sprite.alpha = baseImg.opacity ?? 1;
  sprite.visible = true;
}

export class BaseImageRuntimeController<
  TSprite extends BaseImageSpriteLike = BaseImageSpriteLike,
  TTexture = unknown
> {
  private runtime: BaseImageRuntimeState<TSprite, TTexture> | null = null;
  private inFlight: {
    loadId: number;
    mapId: string;
    blob: Blob | undefined;
    dataUrl: string | undefined;
    promise: Promise<void>;
  } | null = null;
  private loadSeq = 0;

  constructor(private readonly adapters: BaseImageControllerAdapters<TSprite, TTexture>) {}

  public getRuntime(): BaseImageRuntimeState<TSprite, TTexture> | null {
    return this.runtime;
  }

  public getInFlightPromise(): Promise<void> | null {
    return this.inFlight?.promise ?? null;
  }

  public dispose(): void {
    this.loadSeq++;
    this.inFlight = null;
    this.disposeCurrentRuntimeOnly();
  }

  private disposeCurrentRuntimeOnly(): void {
    const rt = this.runtime;
    if (!rt) return;
    this.runtime = null;
    try {
      rt.sprite.parent?.removeChild(rt.sprite);
    } catch {
      // ignore
    }
    try {
      rt.sprite.destroy({ children: true, texture: false });
    } catch {
      // ignore
    }
    try {
      this.adapters.destroyTexture(rt.texture);
    } catch {
      // ignore
    }
    try {
      rt.bitmap?.close();
    } catch {
      // ignore
    }
    if (rt.objectUrl) {
      try {
        (this.adapters.revokeObjectUrl ?? URL.revokeObjectURL)(rt.objectUrl);
      } catch {
        // ignore
      }
    }
    this.adapters.onDisposed?.();
  }

  public sync(mapId: string, baseImg: EditorBaseImage | undefined): Promise<void> | null {
    const layer = this.adapters.getLayer();
    if (!layer) return null;

    if (!baseImg || (!baseImg.blob && !baseImg.dataUrl)) {
      this.dispose();
      return null;
    }

    const targetSource = {
      mapId,
      blob: baseImg.blob,
      dataUrl: baseImg.dataUrl
    };

    // 1. Ya está cargado exactamente este mapa + blob/dataUrl -> solo actualizar transform
    if (this.runtime && isSameSource(this.runtime, targetSource)) {
      applyTransformToSprite(this.runtime.sprite, baseImg);
      return null;
    }

    // 2. Si había un runtime de otro mapa u otro blob, liberarlo inmediatamente
    if (this.runtime) {
      this.disposeCurrentRuntimeOnly();
    }

    // 3. Si ya hay una carga en curso para el MISMO mapa + blob/dataUrl, NO cancelarla ni duplicarla
    if (this.inFlight && isSameSource(this.inFlight, targetSource)) {
      return this.inFlight.promise;
    }

    // 4. Iniciar nueva carga con ID monotónico
    const loadId = ++this.loadSeq;
    const promise = (async () => {
      try {
        const decoded = await this.adapters.decodeImage(baseImg);
        if (!decoded) {
          if (this.inFlight?.loadId === loadId) {
            this.inFlight = null;
          }
          return;
        }

        const latest = this.adapters.getLatestMap();
        const latestBase = latest?.baseImage;
        const currentLayer = this.adapters.getLayer();
        const stillMatches =
          loadId === this.loadSeq &&
          Boolean(currentLayer) &&
          Boolean(latest && latestBase) &&
          latest!.id === mapId &&
          latestBase!.blob === baseImg.blob &&
          latestBase!.dataUrl === baseImg.dataUrl;

        if (!stillMatches) {
          // Carga obsoleta (el usuario cambió de mapa o de imagen mientras se decodificaba)
          try {
            this.adapters.destroyTexture(decoded.texture);
          } catch {
            // ignore
          }
          try {
            decoded.bitmap?.close();
          } catch {
            // ignore
          }
          if (decoded.objectUrl) {
            try {
              (this.adapters.revokeObjectUrl ?? URL.revokeObjectURL)(decoded.objectUrl);
            } catch {
              // ignore
            }
          }
          if (this.inFlight?.loadId === loadId) {
            this.inFlight = null;
          }
          return;
        }

        // Asegurar que no queda ningún sprite previo antes de montar el nuevo
        if (this.runtime) {
          this.disposeCurrentRuntimeOnly();
        }

        const sprite = this.adapters.createSprite(decoded.texture);
        applyTransformToSprite(sprite, latestBase!);
        currentLayer!.addChild(sprite);

        this.runtime = {
          mapId,
          blob: baseImg.blob,
          dataUrl: baseImg.dataUrl,
          sprite,
          texture: decoded.texture,
          bitmap: decoded.bitmap,
          objectUrl: decoded.objectUrl
        };

        if (this.inFlight?.loadId === loadId) {
          this.inFlight = null;
        }

        try {
          this.adapters.onDecodedSource?.(latestBase!, decoded.drawSource);
        } catch {
          // Un fallo en el pre-cálculo auxiliar de la varita nunca debe ocultar la imagen base
        }
      } catch (err) {
        if (this.inFlight?.loadId === loadId) {
          this.inFlight = null;
        }
        this.adapters.onError?.(err);
      }
    })();

    this.inFlight = {
      loadId,
      mapId,
      blob: baseImg.blob,
      dataUrl: baseImg.dataUrl,
      promise
    };

    return promise;
  }
}
