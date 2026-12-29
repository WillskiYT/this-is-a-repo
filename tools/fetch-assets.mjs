// Downloads the CC0 Poly Haven assets the game uses and compresses them into public/assets.
// Usage: node tools/fetch-assets.mjs [name ...]   (no names = everything)
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, textureCompress, weld, getBounds } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public/assets');
const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'tools/assets.json'), 'utf8'));
const only = new Set(process.argv.slice(2));
const wanted = (n) => only.size === 0 || only.has(n);

async function get(url, json = false) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return json ? await r.json() : Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
}
const files = (id) => get(`https://api.polyhaven.com/files/${id}`, true);

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

async function model(id, maxTris) {
  const f = (await files(id)).gltf['1k'].gltf;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ph-'));
  try {
    const main = path.join(dir, 'model.gltf');
    await fs.writeFile(main, await get(f.url));
    await Promise.all(Object.entries(f.include).map(async ([rel, v]) => {
      const p = path.resolve(dir, rel);
      if (!p.startsWith(dir + path.sep)) throw new Error(`unsafe path ${rel}`);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, await get(v.url));
    }));
    const doc = await io.read(main);
    const tris = () => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
      .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);
    const before = tris();
    const t = [dedup(), prune(), weld()];
    if (before > maxTris) t.push(simplify({ simplifier: MeshoptSimplifier, ratio: maxTris / before, error: 0.004 }));
    t.push(textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [1024, 1024] }),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    await doc.transform(...t);
    const b = getBounds(doc.getRoot().listScenes()[0]);
    const out = path.join(OUT, 'models', `${id}.glb`);
    await io.write(out, doc);
    const size = b.max.map((v, i) => +(v - b.min[i]).toFixed(2));
    const nodes = doc.getRoot().listNodes().map((n) => n.getName()).slice(0, 14).join(',');
    console.log(`${id} tris ${before | 0}->${tris() | 0} size ${size} min ${b.min.map((v) => +v.toFixed(2))} ${((await fs.stat(out)).size / 1024) | 0}kB [${nodes}]`);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function texture(id) {
  const f = await files(id);
  const maps = { diff: f.Diffuse ?? f.diffuse, nor: f.nor_gl, arm: f.arm };
  for (const [k, v] of Object.entries(maps)) {
    if (!v) { console.log(`${id}: no ${k} map`); continue; }
    const buf = await get(v['1k'].jpg.url);
    await sharp(buf).webp({ quality: k === 'nor' ? 88 : 80 }).toFile(path.join(OUT, 'textures', `${id}_${k}.webp`));
  }
  console.log(`texture ${id}`);
}

async function hdri(id) {
  const f = await files(id);
  await fs.writeFile(path.join(OUT, 'hdri', `${id}.hdr`), await get(f.hdri['1k'].hdr.url));
  console.log(`hdri ${id}`);
}

const jobs = [
  ...Object.entries(manifest.models).filter(([n]) => wanted(n)).map(([n, t]) => () => model(n, t)),
  ...manifest.textures.filter(wanted).map((n) => () => texture(n)),
  ...manifest.hdris.filter(wanted).map((n) => () => hdri(n)),
];
let failed = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let j; (j = jobs.shift());) await j().catch((e) => { failed++; console.error('FAILED', e.message); });
}));
process.exit(failed ? 1 : 0);
