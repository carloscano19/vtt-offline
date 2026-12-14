/**
 * chunkReloadGuard.ts — Recarga automática única cuando un despliegue nuevo deja
 * obsoletos los módulos dinámicos (`vite:preloadError` o `Failed to fetch dynamically imported module`).
 *
 * Usa una marca en `sessionStorage` para recargar como máximo UNA vez y no entrar jamás en bucle.
 */

export const CHUNK_RELOAD_SESSION_KEY = 'vtt_chunk_reload_attempted_v1';
export const NEW_VERSION_RELOAD_MESSAGE = 'Hay una versión nueva, recargando…';

const DYNAMIC_IMPORT_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /chunkloaderror/i,
  /unable to preload css/i
];

export function isDynamicImportChunkError(err: unknown): boolean {
  if (!err) return false;
  const text =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === 'string'
        ? err
        : typeof (err as { message?: unknown }).message === 'string'
          ? String((err as { message?: unknown }).message)
          : '';
  if (!text) return false;
  return DYNAMIC_IMPORT_ERROR_PATTERNS.some((re) => re.test(text));
}

function showReloadNoticeOverlay(message: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  try {
    const existing = document.getElementById('vtt-new-version-reload-banner');
    if (existing) {
      existing.textContent = message;
      return;
    }
    const banner = document.createElement('div');
    banner.id = 'vtt-new-version-reload-banner';
    banner.setAttribute('role', 'status');
    banner.style.position = 'fixed';
    banner.style.top = '16px';
    banner.style.left = '50%';
    banner.style.transform = 'translateX(-50%)';
    banner.style.zIndex = '999999';
    banner.style.backgroundColor = '#0f172a';
    banner.style.color = '#f8fafc';
    banner.style.border = '1px solid #38bdf8';
    banner.style.borderRadius = '10px';
    banner.style.padding = '10px 18px';
    banner.style.fontSize = '13px';
    banner.style.fontWeight = '600';
    banner.style.boxShadow = '0 10px 25px rgba(0, 0, 0, 0.5)';
    banner.textContent = message;
    document.body.appendChild(banner);
  } catch {
    // ignore DOM errors in headless environments
  }
}

export interface ChunkReloadOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload?: () => void;
  notify?: (message: string) => void;
}

/**
 * Intenta recargar la página UNA única vez por sesión cuando falla la carga de un chunk tras un despliegue.
 * Devuelve `true` si ha disparado la recarga, o `false` si ya se había intentado antes (evita bucles).
 */
export function triggerSingleChunkReload(options?: ChunkReloadOptions): boolean {
  const storage =
    options && 'storage' in options
      ? options.storage
      : typeof window !== 'undefined'
        ? window.sessionStorage
        : null;

  try {
    if (storage?.getItem(CHUNK_RELOAD_SESSION_KEY)) {
      return false;
    }
    storage?.setItem(CHUNK_RELOAD_SESSION_KEY, String(Date.now()));
  } catch {
    // Si sessionStorage está bloqueado, no arriesgar bucle infinito
    return false;
  }

  const notify = options?.notify ?? showReloadNoticeOverlay;
  try {
    notify(NEW_VERSION_RELOAD_MESSAGE);
  } catch {
    // ignore
  }

  const reload =
    options?.reload ??
    (() => {
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload();
      }
    });
  reload();
  return true;
}

/**
 * Instala el listener global de `vite:preloadError` en `window`.
 * Devuelve una función para desinstalarlo.
 */
export function installVitePreloadErrorHandler(
  targetWindow: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null = typeof window !==
  'undefined'
    ? window
    : null,
  options?: ChunkReloadOptions
): () => void {
  if (!targetWindow) return () => {};

  const handler = (event: Event) => {
    const reloaded = triggerSingleChunkReload(options);
    if (reloaded && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
  };

  targetWindow.addEventListener('vite:preloadError', handler);
  return () => {
    targetWindow.removeEventListener('vite:preloadError', handler);
  };
}
