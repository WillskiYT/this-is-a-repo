import * as THREE from 'three';

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Repeating value noise in 0..1. */
function tileNoise(size: number, cells: number, octaves: number, seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const out = new Float32Array(size * size);
  for (let o = 0, amp = 0.5; o < octaves; o++, amp *= 0.5) {
    const n = cells << o, g = Float32Array.from({ length: n * n }, rnd);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = (x / size) * n, fy = (y / size) * n, x0 = Math.floor(fx), y0 = Math.floor(fy);
      let tx = fx - x0, ty = fy - y0;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = g[y0 * n + x0], b = g[y0 * n + ((x0 + 1) % n)], c = g[((y0 + 1) % n) * n + x0], d = g[((y0 + 1) % n) * n + ((x0 + 1) % n)];
      out[y * size + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
    }
  }
  return out;
}

export function noiseNormal(size: number, cells: number, strength: number) {
  const h = tileNoise(size, cells, 4), d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (i: number, j: number) => h[((j + size) % size) * size + ((i + size) % size)];
    const nx = (at(x - 1, y) - at(x + 1, y)) * strength * 14, ny = (at(x, y - 1) - at(x, y + 1)) * strength * 14, l = Math.hypot(nx, ny, 1);
    d.set([(nx / l) * 127 + 128, (ny / l) * 127 + 128, 127 / l + 128, 255], (y * size + x) * 4);
  }
  const t = new THREE.DataTexture(d, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
