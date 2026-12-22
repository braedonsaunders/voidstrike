/**
 * EditorTerrain - The ground of the map being edited.
 *
 * Heights live in the mesh and colors in a texture with one pixel per cell, so
 * an edit only touches the rows that changed. The grid and the cells a tool is
 * about to change are drawn by the shader on top.
 */

import * as THREE from 'three';
import { ELEVATION_TO_HEIGHT_FACTOR } from '@/data/pathfinding.config';
import { getTerrainPalette, writeCellColor } from '@/rendering/terrainColors';
import type { EditorMapData } from '../config/EditorConfig';
import type { Point } from '../tools/terrain';

const RAY_STEP = 0.5;
const HIGHLIGHT_OPACITY = 0.55;
const GRID_OPACITY = 0.1;

export class EditorTerrain {
  public readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;

  private map: EditorMapData | null = null;
  private heights = new Float32Array(0);
  private colors: THREE.DataTexture | null = null;
  private highlight: THREE.DataTexture | null = null;
  private highlighted: number[] = [];

  private readonly uniforms = {
    uHighlight: { value: null as THREE.Texture | null },
    uHighlightColor: { value: new THREE.Color(0x9f75ff) },
    uGridOpacity: { value: GRID_OPACITY },
    uMapSize: { value: new THREE.Vector2(1, 1) },
  };

  constructor() {
    const material = new THREE.MeshLambertMaterial();
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uHighlight;
          uniform vec3 uHighlightColor;
          uniform float uGridOpacity;
          uniform vec2 uMapSize;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 cell = vMapUv * uMapSize;
          vec2 edge = min(fract(cell), 1.0 - fract(cell)) / fwidth(cell);
          // Fades out before the lines would run together
          float spacing = 1.0 / max(fwidth(cell).x, fwidth(cell).y);
          float line = (1.0 - min(min(edge.x, edge.y), 1.0)) * smoothstep(3.0, 10.0, spacing);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), line * uGridOpacity);
          diffuseColor.rgb = mix(
            diffuseColor.rgb,
            uHighlightColor,
            texture2D(uHighlight, vMapUv).r * ${HIGHLIGHT_OPACITY}
          );`
        );
    };
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.frustumCulled = false;
  }

  /** Show a map, updating only what differs from the one shown before. */
  public setMap(map: EditorMapData): void {
    const previous = this.map;
    this.map = map;
    if (previous?.width !== map.width || previous?.height !== map.height) {
      this.allocate(map);
      this.updateRows(0, map.height - 1);
      return;
    }
    const isRepainted = previous.biomeId !== map.biomeId;
    let first = Infinity;
    let last = -1;
    for (let y = 0; y < map.height; y++) {
      if (!isRepainted && previous.terrain[y] === map.terrain[y]) continue;
      first = Math.min(first, y);
      last = y;
    }
    if (last >= 0) this.updateRows(first, last);
  }

  public setGridVisible(isVisible: boolean): void {
    this.uniforms.uGridOpacity.value = isVisible ? GRID_OPACITY : 0;
  }

  /** Mark the cells a tool is about to change. */
  public setHighlight(cells: readonly Point[], color = 0x9f75ff): void {
    if (!this.highlight || !this.map) return;
    const pixels = this.highlight.image.data as Uint8Array;
    if (cells.length === 0 && this.highlighted.length === 0) return;
    for (const index of this.highlighted) pixels[index] = 0;
    this.highlighted = [];
    for (const { x, y } of cells) {
      if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) continue;
      const index = y * this.map.width + x;
      pixels[index] = 255;
      this.highlighted.push(index);
    }
    this.uniforms.uHighlightColor.value.set(color);
    this.highlight.needsUpdate = true;
  }

  public getHeightAt(x: number, y: number): number {
    if (!this.map) return 0;
    const { width, height } = this.map;
    const cellX = Math.min(width - 1, Math.max(0, Math.floor(x)));
    const cellY = Math.min(height - 1, Math.max(0, Math.floor(y)));
    const fractionX = Math.min(1, Math.max(0, x - cellX));
    const fractionY = Math.min(1, Math.max(0, y - cellY));
    const index = cellY * (width + 1) + cellX;
    const top = this.heights[index] * (1 - fractionX) + this.heights[index + 1] * fractionX;
    const below = index + width + 1;
    const bottom = this.heights[below] * (1 - fractionX) + this.heights[below + 1] * fractionX;
    return top * (1 - fractionY) + bottom * fractionY;
  }

  /** Where a ray meets the ground of the map, or null when it misses. */
  public raycast({ origin, direction }: THREE.Ray): THREE.Vector3 | null {
    if (!this.map || direction.y >= 0) return null;
    const { width, height } = this.map;
    const highest = 255 * ELEVATION_TO_HEIGHT_FACTOR;
    const start = Math.max(0, (highest - origin.y) / direction.y);
    const end = -origin.y / direction.y;

    const point = new THREE.Vector3();
    for (let distance = start; distance <= end + RAY_STEP; distance += RAY_STEP) {
      point.copy(origin).addScaledVector(direction, distance);
      const isInside = point.x >= 0 && point.z >= 0 && point.x < width && point.z < height;
      if (!isInside || point.y > this.getHeightAt(point.x, point.z)) continue;
      // Halve the last step until the point sits on the surface
      let step = RAY_STEP;
      for (let i = 0; i < 6; i++) {
        step /= 2;
        const isBelow = point.y <= this.getHeightAt(point.x, point.z);
        point.addScaledVector(direction, isBelow ? -step : step);
      }
      return point;
    }
    return null;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.colors?.dispose();
    this.highlight?.dispose();
  }

  private allocate({ width, height }: EditorMapData): void {
    const columns = width + 1;
    const vertexCount = columns * (height + 1);
    this.heights = new Float32Array(vertexCount);
    const positions = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    for (let y = 0; y <= height; y++) {
      for (let x = 0; x <= width; x++) {
        const index = y * columns + x;
        positions[index * 3] = x;
        positions[index * 3 + 2] = y;
        uvs[index * 2] = x / width;
        uvs[index * 2 + 1] = y / height;
      }
    }
    const indices = new Uint32Array(width * height * 6);
    let next = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const topLeft = y * columns + x;
        const bottomLeft = topLeft + columns;
        indices.set(
          [topLeft, bottomLeft, topLeft + 1, topLeft + 1, bottomLeft, bottomLeft + 1],
          next
        );
        next += 6;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;

    this.colors?.dispose();
    this.colors = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height);
    this.colors.colorSpace = THREE.SRGBColorSpace;
    this.colors.magFilter = THREE.NearestFilter;
    this.colors.minFilter = THREE.LinearFilter;
    this.mesh.material.map = this.colors;
    this.mesh.material.needsUpdate = true;

    this.highlight?.dispose();
    this.highlight = new THREE.DataTexture(
      new Uint8Array(width * height),
      width,
      height,
      THREE.RedFormat
    );
    this.highlight.unpackAlignment = 1;
    this.highlighted = [];
    this.uniforms.uHighlight.value = this.highlight;
    this.uniforms.uMapSize.value.set(width, height);
  }

  private updateRows(first: number, last: number): void {
    const { width, height, terrain, biomeId } = this.map!;
    const columns = width + 1;

    const pixels = this.colors!.image.data as Uint8Array;
    const palette = getTerrainPalette(biomeId);
    for (let y = first; y <= last; y++) {
      for (let x = 0; x < width; x++) {
        writeCellColor(pixels, (y * width + x) * 4, terrain[y][x], palette);
      }
    }
    this.colors!.needsUpdate = true;

    const positions = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let y = first; y <= last + 1; y++) {
      const above = terrain[Math.max(0, y - 1)];
      const below = terrain[Math.min(height - 1, y)];
      for (let x = 0; x <= width; x++) {
        const left = Math.max(0, x - 1);
        const right = Math.min(width - 1, x);
        const sum =
          above[left].elevation + above[right].elevation + below[left].elevation + below[right].elevation;
        const index = y * columns + x;
        this.heights[index] = (sum / 4) * ELEVATION_TO_HEIGHT_FACTOR;
        positions.setY(index, this.heights[index]);
      }
    }
    positions.needsUpdate = true;

    const normals = this.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const normal = new THREE.Vector3();
    for (let y = Math.max(0, first - 1); y <= Math.min(height, last + 2); y++) {
      for (let x = 0; x <= width; x++) {
        const index = y * columns + x;
        const west = this.heights[index - (x > 0 ? 1 : 0)];
        const east = this.heights[index + (x < width ? 1 : 0)];
        const north = this.heights[index - (y > 0 ? columns : 0)];
        const south = this.heights[index + (y < height ? columns : 0)];
        normal.set((west - east) / 2, 1, (north - south) / 2).normalize();
        normals.setXYZ(index, normal.x, normal.y, normal.z);
      }
    }
    normals.needsUpdate = true;
  }
}
