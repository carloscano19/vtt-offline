#!/usr/bin/env node
/**
 * Script de verificación de sonoridad para todos los archivos de `public/sfx/`.
 * Comprueba que:
 * - Cada clip está normalizado alrededor de -16 LUFS (o media ~-16 dB en clips ultracortos < 0,4 s)
 * - Ningún clip supera -0,8 dBTP de pico real (objetivo -1 dBTP)
 * - Todos los "Momentos épicos" duran entre 2 y 3 segundos
 * - El tamaño total de `public/sfx/` es menor de 5 MB
 *
 * Uso:
 *   node scripts/verify-sfx-loudness.mjs
 *   FFMPEG_PATH=/ruta/a/ffmpeg node scripts/verify-sfx-loudness.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ffmpegBin = process.env.FFMPEG_PATH || 'ffmpeg';
const sfxRoot = path.resolve(process.cwd(), 'public/sfx');

function listAudioFiles(dir, prefix = '') {
  const results = [];
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      results.push(...listAudioFiles(full, rel));
    } else if (/\.(ogg|mp3)$/i.test(entry)) {
      results.push({ rel, full, size: stat.size });
    }
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

const files = listAudioFiles(sfxRoot);
let totalBytes = 0;
let failures = 0;

for (const file of files) {
  totalBytes += file.size;
  const res = spawnSync(
    ffmpegBin,
    ['-hide_banner', '-i', file.full, '-af', 'volumedetect,loudnorm=I=-16:TP=-1:LRA=11:print_format=json', '-f', 'null', '-'],
    { encoding: 'utf8' }
  );
  if (res.status !== 0) {
    console.error(`ERROR al analizar ${file.rel}: ${res.stderr || res.error?.message}`);
    failures++;
    continue;
  }
  const err = res.stderr || '';
  const durM = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const durSec = durM ? Number(durM[1]) * 3600 + Number(durM[2]) * 60 + Number(durM[3]) : 0;
  const meanM = err.match(/mean_volume:\s*([-\d.]+)\s*dB/);
  const maxM = err.match(/max_volume:\s*([-\d.]+)\s*dB/);
  const jsonM = err.match(/\{[\s\S]*"input_i"[\s\S]*\}/);
  const ln = jsonM ? JSON.parse(jsonM[0]) : {};

  const inputI = ln.input_i === '-inf' ? -Infinity : parseFloat(ln.input_i);
  const inputTp = ln.input_tp === '-inf' ? -Infinity : parseFloat(ln.input_tp);
  const meanDb = meanM ? parseFloat(meanM[1]) : -99;
  const maxDb = maxM ? parseFloat(maxM[1]) : -99;
  const peak = Number.isFinite(inputTp) ? inputTp : maxDb;

  const issues = [];
  if (Number.isFinite(inputI)) {
    if (inputI < -20 || inputI > -13.5) {
      issues.push(`LUFS fuera de rango (${inputI.toFixed(1)})`);
    }
  } else {
    if (meanDb < -23.5 || meanDb > -12.5) {
      issues.push(`media corta fuera de rango (${meanDb.toFixed(1)} dB)`);
    }
  }
  if (peak > -0.8) {
    issues.push(`pico demasiado alto (${peak.toFixed(1)} dBTP)`);
  }
  if (file.rel.startsWith('momentos/') && (durSec < 1.9 || durSec > 3.2)) {
    issues.push(`duración de momento fuera de 2–3 s (${durSec.toFixed(2)} s)`);
  }

  const status = issues.length === 0 ? 'OK' : `FAIL (${issues.join('; ')})`;
  if (issues.length > 0) failures++;

  console.log(
    `${status.padEnd(6)} ${file.rel.padEnd(40)} dur=${durSec.toFixed(2)}s  I=${Number.isFinite(inputI) ? inputI.toFixed(1) : 'short'.padStart(5)}  mean=${meanDb.toFixed(1)}dB  TP=${peak.toFixed(1)}dB`
  );
}

const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
console.log(`\nTotal: ${files.length} archivos, ${totalMb} MB (límite 5 MB).`);
if (totalBytes >= 5 * 1024 * 1024) {
  console.error('FAIL: public/sfx supera los 5 MB.');
  failures++;
}

if (failures > 0) {
  console.error(`\nSe encontraron ${failures} incidencias.`);
  process.exit(1);
}
console.log('Todos los archivos de public/sfx están correctamente normalizados.');
