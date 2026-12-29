// Usage: node tools/compress-character.mjs <in.glb> <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
await doc.transform(dedup(), resample(), prune({ keepAttributes: true }), textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 85 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(process.argv[3], doc);
console.log(doc.getRoot().listAnimations().map((a) => a.getName()).join(' '), doc.getRoot().listMeshes().map((m) => `${m.getName()}:${m.listPrimitives().map((p) => p.getMaterial()?.getName())}`).join(' '));
