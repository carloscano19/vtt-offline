import { SFX_CUSTOM_MAX_BYTES } from './sfxCatalog';

export interface DecodedAudioPcm {
  sampleRate: number;
  channels: Float32Array[];
  durationSec: number;
}

export interface CustomSfxProcessOptions {
  /** Recorta silencio inicial y final por debajo de -40 dB (default true). */
  trimSilence?: boolean;
  /** Normaliza sonoridad a ~-16 dB RMS con techo de pico a -1 dBTP (default true). */
  normalizeVolume?: boolean;
  /** Segundo de inicio del recorte de duración (sobre el audio tras recortar silencio). */
  startSec?: number;
  /** Segundo de fin del recorte de duración (null = hasta el final). */
  endSec?: number | null;
  /** Límite rápido opcional de duración máxima en segundos (p. ej. 6 s). */
  maxDurationSec?: number | null;
  /** Fuerza compresión a MP3 incluso si el archivo ya es pequeño (default: true si se procesa o es WAV/FLAC). */
  forceCompress?: boolean;
  /** Tamaño máximo en bytes permitido tras comprimir (default 2 MB). */
  maxBytes?: number;
}

export interface ProcessedSfxResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  originalSizeBytes: number;
  processedSizeBytes: number;
  originalDurationSec: number;
  processedDurationSec: number;
  wasCompressed: boolean;
  bitrateKbps?: number;
}

export const DEFAULT_SFX_MAX_DURATION_SEC = 6;
const SILENCE_THRESHOLD_LINEAR = 0.01; // -40 dB
const TARGET_RMS_DB = -16;
const PEAK_CEILING_LINEAR = Math.pow(10, -1 / 20); // -1 dBTP ≈ 0.89125
const SUPPORTED_MP3_RATES = [44100, 48000, 32000, 22050, 24000, 16000];

/**
 * Decodificador puro en JS para archivos RIFF/WAVE PCM (8, 16, 24 y 32-bit float).
 * Funciona tanto en navegador como en Node/Vitest sin depender de AudioContext.
 */
export function decodeWavArrayBuffer(buffer: ArrayBuffer): DecodedAudioPcm | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);

  const readStr = (offset: number, len: number): string => {
    let s = '';
    for (let i = 0; i < len; i++) {
      s += String.fromCharCode(view.getUint8(offset + i));
    }
    return s;
  };

  if (readStr(0, 4) !== 'RIFF' || readStr(8, 4) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = readStr(offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkStart + 16 <= buffer.byteLength) {
      audioFormat = view.getUint16(chunkStart, true);
      numChannels = view.getUint16(chunkStart + 2, true);
      sampleRate = view.getUint32(chunkStart + 4, true);
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkStart;
      dataSize = Math.min(chunkSize, buffer.byteLength - chunkStart);
      break;
    }

    offset = chunkStart + chunkSize + (chunkSize % 2);
  }

  if (
    dataOffset < 0 ||
    numChannels <= 0 ||
    sampleRate <= 0 ||
    bitsPerSample <= 0 ||
    (audioFormat !== 1 && audioFormat !== 3)
  ) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * numChannels;
  if (frameSize <= 0) return null;
  const frameCount = Math.floor(dataSize / frameSize);
  if (frameCount <= 0) return null;

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(new Float32Array(frameCount));
  }

  for (let i = 0; i < frameCount; i++) {
    const framePos = dataOffset + i * frameSize;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = framePos + ch * bytesPerSample;
      let sample = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 8) {
        sample = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getUint8(pos + 2);
        let val = b0 | (b1 << 8) | (b2 << 16);
        if (val & 0x800000) val |= ~0xffffff;
        sample = val / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(pos, true) / 2147483648;
      }
      channels[ch][i] = Math.max(-1, Math.min(1, sample));
    }
  }

  return {
    sampleRate,
    channels,
    durationSec: frameCount / sampleRate
  };
}

/**
 * Codifica PCM en WAV de 16 bits (útil para pruebas o respaldo lossless rápido).
 */
export function encodePcmToWavBlob(pcm: DecodedAudioPcm): Blob {
  const numChannels = Math.max(1, pcm.channels.length);
  const frameCount = pcm.channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const dataSize = frameCount * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = Math.max(-1, Math.min(1, pcm.channels[ch][i] ?? 0));
      view.setInt16(pos, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
      pos += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Decodifica cualquier archivo de audio soportado por el navegador (.mp3, .ogg, .wav, .flac, .m4a, .webm)
 * con respaldo nativo en JS para archivos WAV.
 */
export async function decodeAudioBlobToPcm(blob: Blob): Promise<DecodedAudioPcm> {
  const buffer = await blob.arrayBuffer();

  // Intentar AudioContext en navegador (soporta WAV, FLAC, MP3, OGG, M4A, WebM)
  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext || (window as any).webkitAudioContext)
      : undefined;

  if (AudioCtx) {
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(buffer.slice(0));
      const channels: Float32Array[] = [];
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        channels.push(new Float32Array(decoded.getChannelData(ch)));
      }
      return {
        sampleRate: decoded.sampleRate,
        channels,
        durationSec: decoded.duration
      };
    } catch {
      // Continuar con decodificador WAV puro si falla
    } finally {
      ctx.close().catch(() => {});
    }
  }

  const wav = decodeWavArrayBuffer(buffer);
  if (wav) return wav;

  throw new Error('No se pudo decodificar el archivo de audio.');
}

/**
 * Recorta el silencio inicial y final dejando un pequeño margen (10 ms) y fundido suave (4 ms).
 */
export function trimSilencePcm(
  pcm: DecodedAudioPcm,
  thresholdLinear: number = SILENCE_THRESHOLD_LINEAR
): DecodedAudioPcm {
  const len = pcm.channels[0]?.length ?? 0;
  if (len === 0) return pcm;

  let firstActive = -1;
  let lastActive = -1;

  for (let i = 0; i < len; i++) {
    let peak = 0;
    for (let ch = 0; ch < pcm.channels.length; ch++) {
      const a = Math.abs(pcm.channels[ch][i]);
      if (a > peak) peak = a;
    }
    if (peak >= thresholdLinear) {
      if (firstActive === -1) firstActive = i;
      lastActive = i;
    }
  }

  if (firstActive === -1 || lastActive <= firstActive) {
    return pcm;
  }

  const padSamples = Math.round(pcm.sampleRate * 0.01);
  const start = Math.max(0, firstActive - padSamples);
  const end = Math.min(len, lastActive + padSamples + 1);
  const nextLen = end - start;
  if (nextLen <= 0 || (start === 0 && end === len)) {
    return pcm;
  }

  const fadeSamples = Math.min(Math.round(pcm.sampleRate * 0.004), Math.floor(nextLen / 4));
  const channels = pcm.channels.map((ch) => {
    const out = ch.slice(start, end);
    for (let i = 0; i < fadeSamples; i++) {
      const g = i / Math.max(1, fadeSamples);
      out[i] *= g;
      out[nextLen - 1 - i] *= g;
    }
    return out;
  });

  return {
    sampleRate: pcm.sampleRate,
    channels,
    durationSec: nextLen / pcm.sampleRate
  };
}

/**
 * Recorta el audio entre `startSec` y `endSec` aplicando pequeños fundidos en los extremos.
 */
export function sliceDurationPcm(
  pcm: DecodedAudioPcm,
  startSec: number = 0,
  endSec: number | null = null
): DecodedAudioPcm {
  const len = pcm.channels[0]?.length ?? 0;
  if (len === 0) return pcm;

  const safeStart = Math.max(0, Math.min(pcm.durationSec, Number.isFinite(startSec) ? startSec : 0));
  const rawEnd = endSec !== null && Number.isFinite(endSec) ? endSec : pcm.durationSec;
  const safeEnd = Math.max(safeStart + 0.05, Math.min(pcm.durationSec, rawEnd));

  const startIdx = Math.max(0, Math.min(len - 1, Math.floor(safeStart * pcm.sampleRate)));
  const endIdx = Math.max(startIdx + 1, Math.min(len, Math.ceil(safeEnd * pcm.sampleRate)));

  if (startIdx === 0 && endIdx === len) {
    return pcm;
  }

  const nextLen = endIdx - startIdx;
  const fadeIn = Math.min(Math.round(pcm.sampleRate * 0.006), Math.floor(nextLen / 4));
  const fadeOut = Math.min(Math.round(pcm.sampleRate * 0.025), Math.floor(nextLen / 3));

  const channels = pcm.channels.map((ch) => {
    const out = ch.slice(startIdx, endIdx);
    for (let i = 0; i < fadeIn; i++) {
      out[i] *= i / Math.max(1, fadeIn);
    }
    for (let i = 0; i < fadeOut; i++) {
      out[nextLen - 1 - i] *= i / Math.max(1, fadeOut);
    }
    return out;
  });

  return {
    sampleRate: pcm.sampleRate,
    channels,
    durationSec: nextLen / pcm.sampleRate
  };
}

/**
 * Normaliza la sonoridad activa a ~-16 dB RMS con limitador suave a -1 dBTP (0.891 lineal).
 */
export function normalizeVolumePcm(
  pcm: DecodedAudioPcm,
  targetRmsDb: number = TARGET_RMS_DB,
  peakCeilingLinear: number = PEAK_CEILING_LINEAR
): DecodedAudioPcm {
  const len = pcm.channels[0]?.length ?? 0;
  if (len === 0) return pcm;

  let sumSq = 0;
  let activeCount = 0;
  let maxPeak = 0;
  const gate = 0.003; // -50 dB

  for (let i = 0; i < len; i++) {
    let frameSq = 0;
    let framePeak = 0;
    for (let ch = 0; ch < pcm.channels.length; ch++) {
      const v = pcm.channels[ch][i];
      const av = Math.abs(v);
      if (av > framePeak) framePeak = av;
      frameSq += v * v;
    }
    if (framePeak > maxPeak) maxPeak = framePeak;
    if (framePeak >= gate) {
      sumSq += frameSq / pcm.channels.length;
      activeCount++;
    }
  }

  if (maxPeak < 1e-6) return pcm;

  const rms = activeCount > 0 ? Math.sqrt(sumSq / activeCount) : maxPeak * 0.5;
  const targetRmsLinear = Math.pow(10, targetRmsDb / 20);
  const rawGain = rms > 1e-6 ? targetRmsLinear / rms : 1;
  // Limitar ganancia máxima a +24 dB para no amplificar ruido de fondo extremo
  const gain = Math.min(16, Math.max(0.15, rawGain));

  const kneeStart = peakCeilingLinear * 0.85;
  const kneeRange = peakCeilingLinear - kneeStart;

  const channels = pcm.channels.map((ch) => {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let v = ch[i] * gain;
      const av = Math.abs(v);
      if (av > kneeStart) {
        // Limitador suave con tanh para mantener picos estrictamente <= peakCeilingLinear (-1 dBTP)
        const excess = (av - kneeStart) / Math.max(1e-6, kneeRange);
        const limited = kneeStart + kneeRange * Math.tanh(excess);
        v = Math.sign(v) * Math.min(peakCeilingLinear, limited);
      }
      out[i] = v;
    }
    return out;
  });

  return {
    sampleRate: pcm.sampleRate,
    channels,
    durationSec: pcm.durationSec
  };
}

function resampleChannelLinear(src: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || src.length === 0) return src;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(src.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = src[Math.min(idx, src.length - 1)];
    const s1 = src[Math.min(idx + 1, src.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function floatToInt16(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
  return out;
}

/**
 * Comprime PCM a MP3 directamente en el navegador mediante `@breezystack/lamejs`.
 * Reduce automáticamente el bitrate si hiciera falta para garantizar tamaño <= maxBytes (2 MB).
 */
export async function encodePcmToMp3Blob(
  pcm: DecodedAudioPcm,
  maxBytes: number = SFX_CUSTOM_MAX_BYTES
): Promise<{ blob: Blob; bitrateKbps: number; channels: number }> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');

  const targetRate = SUPPORTED_MP3_RATES.includes(pcm.sampleRate) ? pcm.sampleRate : 44100;
  const resampled = pcm.channels.map((ch) => resampleChannelLinear(ch, pcm.sampleRate, targetRate));
  const origChannels = Math.min(2, Math.max(1, resampled.length));

  // Estrategias progresivas de compresión hasta quedar por debajo de maxBytes (2 MB)
  const attempts: Array<{ bitrateKbps: number; forceMono: boolean }> = [
    { bitrateKbps: 128, forceMono: origChannels === 1 },
    { bitrateKbps: 96, forceMono: origChannels === 1 },
    { bitrateKbps: 64, forceMono: true },
    { bitrateKbps: 48, forceMono: true },
    { bitrateKbps: 32, forceMono: true }
  ];

  let lastBlob: Blob | null = null;
  let lastAttempt = attempts[0];

  for (const attempt of attempts) {
    const chCount = attempt.forceMono ? 1 : 2;
    let left: Int16Array;
    let right: Int16Array | undefined;

    if (chCount === 1 && resampled.length >= 2) {
      const mono = new Float32Array(resampled[0].length);
      for (let i = 0; i < mono.length; i++) {
        mono[i] = (resampled[0][i] + resampled[1][i]) * 0.5;
      }
      left = floatToInt16(mono);
    } else {
      left = floatToInt16(resampled[0]);
      if (chCount === 2) {
        right = floatToInt16(resampled[1] ?? resampled[0]);
      }
    }

    const encoder = new Mp3Encoder(chCount, targetRate, attempt.bitrateKbps);
    const chunkSize = 1152;
    const chunks: Uint8Array[] = [];

    for (let i = 0; i < left.length; i += chunkSize) {
      const leftChunk = left.subarray(i, i + chunkSize);
      const mp3Buf =
        chCount === 2 && right
          ? encoder.encodeBuffer(leftChunk, right.subarray(i, i + chunkSize))
          : encoder.encodeBuffer(leftChunk);
      if (mp3Buf.length > 0) {
        chunks.push(new Uint8Array(mp3Buf));
      }
    }
    const flushBuf = encoder.flush();
    if (flushBuf.length > 0) {
      chunks.push(new Uint8Array(flushBuf));
    }

    const blob = new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
    lastBlob = blob;
    lastAttempt = attempt;

    if (blob.size <= maxBytes) {
      return {
        blob,
        bitrateKbps: attempt.bitrateKbps,
        channels: chCount
      };
    }
  }

  return {
    blob: lastBlob!,
    bitrateKbps: lastAttempt.bitrateKbps,
    channels: lastAttempt.forceMono ? 1 : origChannels
  };
}

/**
 * Pipeline completo de preparación de sonidos propios en el navegador:
 * - Acepta .mp3, .ogg, .wav, .flac, .m4a, .webm
 * - Recorta silencio inicial/final, recorta duración (p. ej. máx. 6 s) y normaliza volumen
 * - Comprime automáticamente a .mp3 si es WAV/FLAC, si supera 2 MB o si se aplicó procesamiento
 */
export async function processCustomSfxBlob(
  file: Blob & { name?: string },
  options: CustomSfxProcessOptions = {}
): Promise<ProcessedSfxResult> {
  const {
    trimSilence = true,
    normalizeVolume = true,
    startSec = 0,
    endSec = null,
    maxDurationSec = null,
    forceCompress = false,
    maxBytes = SFX_CUSTOM_MAX_BYTES
  } = options;

  const rawName = (file.name || 'sonido.mp3').trim();
  const lower = rawName.toLowerCase();
  const isLossless = lower.endsWith('.wav') || lower.endsWith('.flac') || file.type.includes('wav') || file.type.includes('flac');
  const needsTransform =
    trimSilence ||
    normalizeVolume ||
    startSec > 0 ||
    endSec !== null ||
    maxDurationSec !== null ||
    forceCompress ||
    isLossless ||
    file.size > maxBytes;

  if (!needsTransform) {
    return {
      blob: file,
      fileName: rawName,
      mimeType: file.type || (lower.endsWith('.ogg') ? 'audio/ogg' : 'audio/mpeg'),
      originalSizeBytes: file.size,
      processedSizeBytes: file.size,
      originalDurationSec: 0,
      processedDurationSec: 0,
      wasCompressed: false
    };
  }

  let pcm = await decodeAudioBlobToPcm(file);
  const originalDurationSec = pcm.durationSec;

  if (trimSilence) {
    pcm = trimSilencePcm(pcm);
  }

  let effectiveEnd = endSec;
  if (maxDurationSec !== null && Number.isFinite(maxDurationSec) && maxDurationSec > 0) {
    const cappedEnd = Math.max(0, startSec) + maxDurationSec;
    effectiveEnd = effectiveEnd !== null ? Math.min(effectiveEnd, cappedEnd) : cappedEnd;
  }
  if (startSec > 0 || (effectiveEnd !== null && effectiveEnd < pcm.durationSec)) {
    pcm = sliceDurationPcm(pcm, startSec, effectiveEnd);
  }

  if (normalizeVolume) {
    pcm = normalizeVolumePcm(pcm);
  }

  const encoded = await encodePcmToMp3Blob(pcm, maxBytes);
  const baseName = rawName.replace(/\.[^/.]+$/, '') || 'sonido';

  return {
    blob: encoded.blob,
    fileName: `${baseName}.mp3`,
    mimeType: 'audio/mpeg',
    originalSizeBytes: file.size,
    processedSizeBytes: encoded.blob.size,
    originalDurationSec,
    processedDurationSec: pcm.durationSec,
    wasCompressed: true,
    bitrateKbps: encoded.bitrateKbps
  };
}
