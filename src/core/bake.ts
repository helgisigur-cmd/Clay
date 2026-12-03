import * as THREE from 'three';
import type { SculptMesh } from './mesh/SculptMesh';

/**
 * Bake the paint into a texture: the game model is much lighter than the
 * sculpt, so its corners alone would lose painted detail (wood grain, dirt
 * in cracks). Each game triangle gets its own little patch of an image, and
 * every pixel takes the colour of the sculpt's surface nearest to it.
 *
 * The layout is simple (two triangles per square, all the same size), not an
 * unwrap like xatlas: small triangles get as many pixels as big ones, and
 * edges between patches can show a faint seam close up.
 */
export interface Baked {
  /** The game geometry, one set of corners per triangle, with UVs (no vertex colours). */
  geometry: THREE.BufferGeometry;
  /** RGBA pixels, sRGB, rows top to bottom (glTF's UV origin is the top left). */
  pixels: Uint8Array;
  size: number;
}

const toSrgb = (c: number) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));

export function bakePaint(source: THREE.BufferGeometry, mesh: SculptMesh, size: number): Baked {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  geometry.deleteAttribute('color');
  // toNonIndexed drops groups' meaning only if indices changed order: it keeps triangle order, so groups still match.
  geometry.clearGroups();
  for (const g of source.groups) geometry.addGroup(g.start, g.count, g.materialIndex);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const T = pos.count / 3;
  const cells = Math.ceil(T / 2);
  const n = Math.max(1, Math.ceil(Math.sqrt(cells)));
  const cell = size / n;
  const pad = Math.min(1.5, cell * 0.12);
  const uv = new Float32Array(pos.count * 2);
  const pixels = new Uint8Array(size * size * 4);
  const filled = new Uint8Array(size * size);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  const col = [0, 0, 0];
  for (let t = 0; t < T; t++) {
    const k = t >> 1;
    const x0 = (k % n) * cell, y0 = Math.floor(k / n) * cell, x1 = x0 + cell, y1 = y0 + cell;
    // Lower-left or upper-right half of the square, kept apart by a small gap.
    const corners = (t & 1) === 0
      ? [[x0 + pad, y0 + pad], [x1 - 2 * pad, y0 + pad], [x0 + pad, y1 - 2 * pad]]
      : [[x1 - pad, y1 - pad], [x0 + 2 * pad, y1 - pad], [x1 - pad, y0 + 2 * pad]];
    corners.forEach(([u, v], i) => uv.set([u / size, v / size], (t * 3 + i) * 2));
    a.fromBufferAttribute(pos, t * 3);
    b.fromBufferAttribute(pos, t * 3 + 1);
    c.fromBufferAttribute(pos, t * 3 + 2);
    const [[ax, ay], [bx, by], [cx, cy]] = corners;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1)), maxX = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1)), maxY = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy) + 1));
    // Pixels inside the patch, plus a ring one pixel wide so filtering never reads an empty neighbour.
    const edge = 1.2 / Math.sqrt(Math.abs(det));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        let w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det;
        let w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det;
        let w2 = 1 - w0 - w1;
        if (w0 < -edge || w1 < -edge || w2 < -edge) continue;
        const o = y * size + x;
        const inside = w0 >= 0 && w1 >= 0 && w2 >= 0;
        if (filled[o] === 2 && !inside) continue;
        w0 = Math.max(0, w0); w1 = Math.max(0, w1); w2 = Math.max(0, w2);
        const s = w0 + w1 + w2;
        p.set(0, 0, 0).addScaledVector(a, w0 / s).addScaledVector(b, w1 / s).addScaledVector(c, w2 / s);
        if (!mesh.sampleColor(p, col)) continue;
        pixels.set([toSrgb(col[0]), toSrgb(col[1]), toSrgb(col[2]), 255], o * 4);
        filled[o] = inside ? 2 : Math.max(filled[o], 1);
      }
    }
  }
  // Grow the colours into the empty gaps, so mipmaps do not pull in black.
  for (let pass = 0; pass < 3; pass++) {
    const add: number[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = y * size + x;
        if (filled[o]) continue;
        let r = 0, g = 0, bl = 0, m = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const q = ny * size + nx;
          if (!filled[q]) continue;
          r += pixels[q * 4]; g += pixels[q * 4 + 1]; bl += pixels[q * 4 + 2]; m++;
        }
        if (m) add.push(o, r / m, g / m, bl / m);
      }
    }
    for (let i = 0; i < add.length; i += 4) {
      pixels.set([Math.round(add[i + 1]), Math.round(add[i + 2]), Math.round(add[i + 3]), 255], add[i] * 4);
      filled[add[i]] = 1;
    }
  }
  // Whatever is still empty (unused squares at the end) takes the average colour.
  const avg = [0, 0, 0];
  let count = 0;
  for (let o = 0; o < size * size; o++) {
    if (!filled[o]) continue;
    avg[0] += pixels[o * 4]; avg[1] += pixels[o * 4 + 1]; avg[2] += pixels[o * 4 + 2];
    count++;
  }
  const fill = count ? [Math.round(avg[0] / count), Math.round(avg[1] / count), Math.round(avg[2] / count), 255] : [255, 255, 255, 255];
  for (let o = 0; o < size * size; o++) if (!filled[o]) pixels.set(fill, o * 4);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return { geometry, pixels, size };
}
