#!/usr/bin/env node
/**
 * Pipeline de assets precalculados (tiempo de compilacion) del visor web.
 *
 *   npm run assets           -> usa cache si casa.blend y scripts no cambiaron
 *   npm run assets -- --force
 *   npm run assets -- --stage env     (solo mapas de entorno)
 *   npm run assets -- --stage scene   (albedo + lightmap + GLB + colision)
 *
 * Genera:
 *   public/env/casa-interior.hdr
 *   public/env/casa-exterior.hdr
 *   public/models/casa.glb            (albedo + lightmap embebidos)
 *   public/models/casa-collision.glb
 *   .cache/bake/*.png                 (intermedios, no se sirven)
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(SCRIPT_DIR, '..');
const REPO_ROOT = resolve(PROJECT_ROOT, '..');
const BLEND = process.env.CASA_BLEND ? resolve(process.env.CASA_BLEND) : join(REPO_ROOT, 'casa.blend');
const BLENDER = process.env.BLENDER_BIN || '/Applications/Blender.app/Contents/MacOS/Blender';
const CACHE_DIR = join(PROJECT_ROOT, '.cache');
const CACHE_FILE = join(CACHE_DIR, 'assets.json');
const BAKED_DIR = join(CACHE_DIR, 'bake');
const PIPELINE_VERSION = '1';

const ENV_OUT = join(PROJECT_ROOT, 'public', 'env');
const MODELS_OUT = join(PROJECT_ROOT, 'public', 'models');
const SCRIPTS = ['bake_env.py', 'bake_scene.py', 'compress_glb.mjs'].map((f) => join(SCRIPT_DIR, f));
const OUTPUTS = [
  join(ENV_OUT, 'casa-interior.hdr'),
  join(ENV_OUT, 'casa-exterior.hdr'),
  join(MODELS_OUT, 'casa.glb'),
  join(MODELS_OUT, 'casa-collision.glb'),
];

const argv = process.argv.slice(2);
const force = argv.includes('--force');
const stageIndex = argv.indexOf('--stage');
const stage = stageIndex >= 0 ? argv[stageIndex + 1] || 'all' : 'all';
if (!['all', 'env', 'scene'].includes(stage)) {
  console.error(`Etapa desconocida: ${stage}. Usa all | env | scene.`);
  process.exit(1);
}

function log(message) {
  console.log(`[assets] ${message}`);
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function fail(message) {
  console.error(`[assets] ERROR: ${message}`);
  process.exit(1);
}

function run(command, args, label) {
  log(`${label} ...`);
  const started = Date.now();
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: PROJECT_ROOT, env: process.env });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status !== 0) fail(`${label} termino con codigo ${result.status}`);
  log(`${label} listo en ${seconds}s`);
}

function runBlender(script, scriptArgs, label) {
  run(BLENDER, ['-b', BLEND, '--python', script, '--', ...scriptArgs], label);
}

if (!existsSync(BLEND)) fail(`No existe el .blend de origen: ${BLEND}`);
if (!existsSync(BLENDER)) fail(`No se encontro Blender en: ${BLENDER} (define BLENDER_BIN)`);

const cacheKey = (() => {
  const hash = createHash('sha256');
  hash.update(`pipeline:${PIPELINE_VERSION}`);
  hash.update(`blend:${sha256(BLEND)}`);
  for (const script of SCRIPTS) hash.update(`script:${script}:${sha256(script)}`);
  hash.update('opts:env=1024x512@48;albedo=4096@16;light=2048@64');
  return hash.digest('hex');
})();

const previous = existsSync(CACHE_FILE) ? JSON.parse(readFileSync(CACHE_FILE, 'utf8')) : null;
const outputsPresent = OUTPUTS.every((file) => existsSync(file) && statSync(file).size > 0);

if (!force && cacheKey === previous?.key && outputsPresent) {
  log('cache valida, nada que hornear.');
  for (const file of OUTPUTS) {
    log(`  ${file.replace(PROJECT_ROOT + '/', '')}  ${(statSync(file).size / 1e6).toFixed(2)} MB`);
  }
  process.exit(0);
}

log(force ? '--force: se re-hornea todo' : 'cache ausente o desactualizada: se hornea');
if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
if (!existsSync(BAKED_DIR)) mkdirSync(BAKED_DIR, { recursive: true });
if (!existsSync(ENV_OUT)) mkdirSync(ENV_OUT, { recursive: true });
if (!existsSync(MODELS_OUT)) mkdirSync(MODELS_OUT, { recursive: true });

const startedAll = Date.now();

if (stage === 'all' || stage === 'env') {
  runBlender(
    join(SCRIPT_DIR, 'bake_env.py'),
    ['--out-dir', ENV_OUT, '--samples', '48', '--res-x', '1024', '--res-y', '512'],
    'Horneando mapas de entorno (Cycles GPU)'
  );
}

if (stage === 'all' || stage === 'scene') {
  runBlender(
    join(SCRIPT_DIR, 'bake_scene.py'),
    [
      '--out-dir', BAKED_DIR,
      '--models-dir', MODELS_OUT,
      '--albedo-res', '4096',
      '--light-res', '2048',
      '--albedo-samples', '16',
      '--light-samples', '64',
      '--bake-margin', '16',
      '--apply-albedo', '1',
      '--export-glb', '1',
      '--collision', '1',
    ],
    'Horneando albedo + lightmap y exportando GLB (Cycles GPU)'
  );

  // Blender tarda minutos codificando WebP; cwebp lo hace en segundos.
  for (const name of ['casa.glb', 'casa-collision.glb']) {
    const glb = join(MODELS_OUT, name);
    const result = spawnSync(process.execPath, [join(SCRIPT_DIR, 'compress_glb.mjs'), glb], {
      stdio: 'inherit',
      cwd: PROJECT_ROOT,
    });
    if (result.status !== 0) log(`aviso: no se pudo convertir ${name} a WebP; queda en PNG`);
  }
}

const missing = OUTPUTS.filter((file) => !existsSync(file));
if (missing.length) fail(`Faltan salidas: ${missing.join(', ')}`);

if (stage === 'all' || OUTPUTS.every((file) => existsSync(file))) {
  writeFileSync(
    CACHE_FILE,
    JSON.stringify(
      {
        key: cacheKey,
        blend: BLEND,
        generatedAt: new Date().toISOString(),
        seconds: Number(((Date.now() - startedAll) / 1000).toFixed(1)),
        outputs: OUTPUTS.map((file) => ({
          file: file.replace(PROJECT_ROOT + '/', ''),
          bytes: statSync(file).size,
        })),
      },
      null,
      2
    )
  );
}

log('salidas:');
for (const file of OUTPUTS) {
  if (existsSync(file)) {
    log(`  ${file.replace(PROJECT_ROOT + '/', '')}  ${(statSync(file).size / 1e6).toFixed(2)} MB`);
  }
}
log(`total ${((Date.now() - startedAll) / 1000).toFixed(1)}s`);
