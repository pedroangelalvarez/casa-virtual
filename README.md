# Casa virtual — Svelte + Three.js

Visor web de una casa en primera persona, con controles tipo FPS y colisiones contra la geometría del modelo.

## Ejecutar

```bash
npm install
npm run dev
```

Abre la dirección que muestra Vite. Para generar la versión publicable, ejecuta `npm run build`.

## Assets precalculados (bake en tiempo de compilación)

El visor no calcula texturas ni iluminación en tiempo de ejecución: `casa.blend` se hornea una vez con Cycles (GPU Metal) y los resultados se sirven ya listos. `npm run dev` y `npm run build` **no** hornean nada.

```bash
npm run assets                  # usa caché si casa.blend y los scripts no cambiaron
npm run assets -- --force       # re-hornea todo
npm run assets -- --stage env   # solo mapas de entorno
npm run assets -- --stage scene # albedo + lightmap + GLB + colisión
```

Requisitos: Blender 5.x con Cycles GPU (o `BLENDER_BIN` apuntando al ejecutable) y `cwebp` en el `PATH` para convertir los atlas a WebP (si falta, el GLB queda en PNG y sigue siendo válido).

Scripts (`scripts/`):

| Paso | Script | Salida |
| --- | --- | --- |
| Entorno | `bake_env.py` | `public/env/casa-interior.hdr` (reflejos del interior real) y `casa-exterior.hdr` (cielo de fondo) |
| Geometría + texturas + luz | `bake_scene.py` | Une todas las mallas, despliega UVs en un atlas global, hornea `albedo` 4096² (captura los materiales procedurales que glTF no soporta) y `lightmap` 2048² (sombras + GI de las 116 luces del `.blend`) con radiosidad de Cycles, y exporta `public/models/casa.glb` (Draco) y `public/models/casa-collision.glb` |
| Compresión | `compress_glb.mjs` | Convierte las imágenes embebidas a WebP (`EXT_texture_webp`) con `cwebp` |
| Orquestación | `build_assets.mjs` | Ejecuta los pasos, cachea por hash de `casa.blend` + scripts en `.cache/assets.json` |

Cómo lo consume el visor (`src/lib/HouseViewer.svelte`):

- **Texturas**: el albedo horneado es la `baseColorTexture` de todos los materiales; la iluminación viaja como `occlusionTexture` en `TEXCOORD_1` y se reutiliza como `lightMap`. No hay luces dinámicas: la escena es estática.
- **Reflejos**: `scene.environment` = PMREM del HDR interior; los materiales metálicos usan `envMapIntensity = 1` y los dieléctricos `0.2` para no sumar luz ambiente sobre el lightmap. El fondo es el HDR de cielo.
- **Vidrio**: los materiales con `vidrio|glass|transluc|auto_10` en el nombre se sustituyen en runtime por un `MeshPhysicalMaterial` transparente (sin transmisión, que obligaba a renderizar la escena dos veces por frame).
- **Colisión**: `casa-collision.glb` contiene solo las mallas arquitectónicas, sin materiales; el octree se construye con él.
- **Draco**: `DRACOLoader` usa `/draco/` (decodificador copiado de `three/examples/jsm/libs/draco/gltf`).

Tras cambiar el modelo o los scripts, vuelve a ejecutar `npm run assets`; si el hash no cambia, termina en menos de un segundo.

## Preparar y exportar desde Blender

Usa **glTF 2.0 Binary (`.glb`)**. Es el formato adecuado para WebGL/Three.js porque puede contener mallas, materiales PBR y texturas en un único archivo, sin rutas externas rotas.

Antes de exportar:

1. Trabaja en metros: **Scene Properties → Units → Metric**, con `Unit Scale: 1.0`. Un muro de 2.60 m debe medir 2.60 unidades en Blender.
2. Mantén las paredes, losas, escaleras, puertas y barandas como mallas con volumen real. Evita paredes de un solo plano: deben tener espesor para que la colisión funcione desde ambos lados.
3. En Object Mode, selecciona las mallas arquitectónicas y usa **Ctrl+A → Rotation & Scale**. Comprueba que la escala quede en `1, 1, 1`.
4. Aplica los modificadores que formen la geometría final (por ejemplo, Array, Mirror o Boolean) si no quieres depender de su evaluación en tiempo de ejecución.
5. Crea un Empty: **Add → Empty → Plain Axes**, nómbralo exactamente `Spawn` y colócalo donde comienza el usuario, a `1.65 m` sobre el suelo. No hace falta orientar la cámara todavía.
6. Para materiales futuros, haz UV unwrap de cada malla visible y usa materiales **Principled BSDF**. Lo más compatible es Base Color, Metallic, Roughness, Normal y Emission. Guarda las texturas como PNG/JPG/WebP y empácalas en el `.glb` al exportar.

En **File → Export → glTF 2.0**, usa:

| Opción | Valor |
| --- | --- |
| Format | `glTF Binary (.glb)` |
| Include | `Selected Objects` si seleccionaste solo la casa; de lo contrario, toda la escena sin cámaras/lámparas auxiliares |
| Transform | `+Y Up` (valor estándar del exportador) |
| Geometry → Apply Modifiers | Activado |
| Geometry → UVs / Normals / Tangents | Activados |
| Materials | `Export` |
| Images | `Automatic` o `WebP` si priorizas peso y el público usa navegadores actuales |
| Animation / Cameras / Punctual Lights | Desactivado, salvo que realmente los necesites |

Exporta el archivo como `casa.glb` y cópialo a `public/models/casa.glb`. Después reinicia `npm run dev` si el servidor ya estaba abierto.

## Rendimiento

- Para una vivienda, intenta que el GLB inicial no supere 15–25 MB. Comprime texturas a 1K o 2K; 4K solo para superficies muy cercanas.
- Evita miles de objetos repetidos: instancia o combina elementos estáticos cuando sea razonable.
- El visor sirve el GLB ya horneado (albedo + lightmap + Draco + WebP) y no añade luces ni sombras en runtime; si cambias `casa.blend`, regenera con `npm run assets`.
- Valida el archivo antes de publicar en [glTF Viewer de Khronos](https://gltf-viewer.donmccurdy.com/). Si se ve correctamente allí, es una buena señal para el visor.

## Controles

- `W A S D`: caminar
- Mouse: mirar
- `Shift`: correr
- `Espacio`: saltar
- `Esc`: liberar el cursor

Mientras no exista `public/models/casa.glb`, la aplicación muestra una maqueta gris de prueba con colisiones.
