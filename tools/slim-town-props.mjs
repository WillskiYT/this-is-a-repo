// Thins out the street furniture after tools/fetch-assets.mjs: there are dozens of each, seen from a few metres away.
// Usage: node tools/slim-town-props.mjs   (safe to run twice)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/models');
/** Triangles to aim for, and how far the surface may move as a share of the model's size. */
const TARGETS = {
  street_lamp_01: [1000, 0.02], street_lamp_02: [1000, 0.03], covered_car: [4400, 0.011], fire_hydrant: [4400, 0.012], metal_trash_can: [1700, 0.03],
  exterior_aircon_unit: [1500, 0.04], utility_box_02: [500, 0.02], water_manhole_cover: [260, 0.03], modular_street_seating: [4000, 0.02],
};
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
for (const [name, [target, error]] of Object.entries(TARGETS)) {
  const file = path.join(DIR, `${name}.glb`), doc = await io.read(file);
  const tris = () => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
  const before = tris();
  if (before > target * 1.15) {
    await doc.transform(dequantize(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: target / before, error }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    await io.write(file, doc);
  }
  console.log(`${name} ${before} -> ${tris()} triangles, ${((await fs.stat(file)).size / 1024) | 0} kB`);
}
