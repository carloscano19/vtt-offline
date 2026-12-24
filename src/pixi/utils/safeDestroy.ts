import { Application, Texture } from 'pixi.js';

/**
 * Devuelve `true` si la textura corresponde a un singleton global de PixiJS v8
 * (`Texture.WHITE` o `Texture.EMPTY`) o comparte su `TextureSource`.
 * Destruir cualquiera de estos rompe todos los renderers PixiJS activos de la página.
 */
export function isSharedSingletonTexture(texture: Texture | null | undefined): boolean {
  if (!texture) return false;
  if (texture === Texture.WHITE || texture === Texture.EMPTY) return true;
  const src = texture.source;
  if (src && (src === Texture.WHITE.source || src === Texture.EMPTY.source)) {
    return true;
  }
  return false;
}

/**
 * Destruye una textura de PixiJS de forma segura, ignorando siempre los singletons
 * globales (`Texture.WHITE`, `Texture.EMPTY`) y texturas ya destruidas.
 */
export function destroyTextureSafe(
  texture: Texture | null | undefined,
  destroySource = true
): void {
  if (!texture || texture.destroyed) return;
  if (isSharedSingletonTexture(texture)) return;
  try {
    texture.destroy(destroySource);
  } catch {
    // ignore
  }
}

/**
 * Destruye una instancia de `Application` de PixiJS v8 sin liberar recursos globales
 * (`releaseGlobalResources: false`) y sin destruir texturas compartidas del árbol de escena.
 *
 * En PixiJS v8, llamar `app.destroy(true)` pasa `options === true` a `AbstractRenderer.destroy`,
 * lo que dispara `GlobalResourceRegistry.release()` y corrompe cualquier otro `Application`
 * vivo en la misma página (como el tablero principal del máster).
 */
export function destroyPixiApplicationSafe(
  app: Application | null | undefined,
  removeView = true
): void {
  if (!app) return;
  try {
    if (app.renderer) {
      app.destroy(
        { removeView, releaseGlobalResources: false },
        { children: true }
      );
    }
  } catch {
    // ignore
  }
}
