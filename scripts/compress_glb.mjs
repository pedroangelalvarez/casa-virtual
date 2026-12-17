#!/usr/bin/env node
/**
 * Convierte a WebP las imagenes PNG embebidas en un GLB usando cwebp y las
 * referencia con EXT_texture_webp (WebP-only, sin fallback PNG).
 *
 *   node scripts/compress_glb.mjs public/models/casa.glb [calidad]
 *
 * Se usa fuera de Blender porque su codificador WebP (OpenImageIO) tarda
 * minutos con un atlas de 4096; cwebp lo hace en segundos.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const CWEBP = process.env.CWEBP_BIN || 'cwebp';

const file = process.argv[2];
const quality = process.argv[3] || '82';

if (!file) {
  console.error('Uso: node scripts/compress_glb.mjs <archivo.glb> [calidad]');
  process.exit(1);
}

function pad4(length) {
  return (4 - (length % 4)) % 4;
}

function parseGlb(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error('No es un GLB');
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buffer.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(data));
    else if (type === CHUNK_BIN) bin = data;
    offset += 8 + length;
  }
  if (!json || !bin) throw new Error('GLB sin JSON o sin BIN');
  return { json, bin };
}

function encodeGlb(json, bin) {
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = pad4(jsonBytes.length);
  const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = pad4(bin.length);
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad, 0)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(CHUNK_JSON, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(CHUNK_BIN, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

const original = readFileSync(file);
const { json, bin } = parseGlb(original);
const images = json.images || [];
const webpImages = new Map();
const tempDir = mkdtempSync(join(tmpdir(), 'glb-webp-'));
const stats = [];

try {
  for (let i = 0; i < images.length; i += 1) {
    const image = images[i];
    if (image.mimeType !== 'image/png' || image.bufferView === undefined) continue;
    const view = json.bufferViews[image.bufferView];
    const png = bin.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
    const source = join(tempDir, `img-${i}.png`);
    const target = join(tempDir, `img-${i}.webp`);
    writeFileSync(source, png);
    execFileSync(CWEBP, ['-quiet', '-quiet', '-q', quality, '-m', '6', '-mt', '-metadata', 'none', source, '-o', target], {
      stdio: 'pipe',
    });
    const webp = readFileSync(target);
    if (webp.length < png.length) {
      webpImages.set(image.bufferView, webp);
      image.mimeType = 'image/webp';
      stats.push({ image: image.name || `#${i}`, png: png.length, webp: webp.length });
    }
  }
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}

if (!webpImages.size) {
  console.log('[webp] sin mejoras, GLB sin cambios');
  process.exit(0);
}

// Referenciar las imagenes convertidas mediante EXT_texture_webp.
let patched = 0;
for (const texture of json.textures || []) {
  if (texture.source === undefined || !webpImages.has(images[texture.source]?.bufferView)) continue;
  texture.extensions = { ...(texture.extensions || {}), EXT_texture_webp: { source: texture.source } };
  delete texture.source;
  patched += 1;
}
json.extensionsUsed = Array.from(new Set([...(json.extensionsUsed || []), 'EXT_texture_webp']));

// Reconstruir el buffer con los bufferViews reemplazados y realineados a 4 bytes.
const chunks = [];
let cursor = 0;
for (let i = 0; i < json.bufferViews.length; i += 1) {
  const view = json.bufferViews[i];
  const start = view.byteOffset || 0;
  const data = webpImages.get(i) || bin.subarray(start, start + view.byteLength);
  const padding = pad4(cursor);
  if (padding) {
    chunks.push(Buffer.alloc(padding, 0));
    cursor += padding;
  }
  view.byteOffset = cursor;
  view.byteLength = data.length;
  chunks.push(data);
  cursor += data.length;
}
const rebuilt = Buffer.concat(chunks);
json.buffers[0].byteLength = rebuilt.length;

const output = encodeGlb(json, rebuilt);
writeFileSync(file, output);
for (const entry of stats) {
  console.log(`[webp] ${entry.image}: ${(entry.png / 1024).toFixed(0)} KB -> ${(entry.webp / 1024).toFixed(0)} KB`);
}
console.log(
  `[webp] ${patched} texturas, GLB ${(original.length / 1e6).toFixed(2)} MB -> ${(output.length / 1e6).toFixed(2)} MB`
);
