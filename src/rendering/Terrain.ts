import * as THREE from 'three';
import { MapData, MapCell, TerrainFeature, TERRAIN_FEATURE_CONFIG } from '@/data/maps';
import { BiomeConfig, BIOMES } from './Biomes';
import { TSLTerrainMaterial } from './tsl/TerrainMaterial';
import { debugTerrain } from '@/utils/debugLogger';
import { clamp, lerp } from '@/utils/math';
import { getGPUMemoryTracker, estimateGeometryMemory } from '@/engine/core/GPUMemoryTracker';

// Import from central pathfinding config - SINGLE SOURCE OF TRUTH
import { elevationToHeight, RAMP_BOUNDARY_ELEVATION_THRESHOLD } from '@/data/pathfinding.config';

// Import from central rendering config
import { TERRAIN } from '@/data/rendering.config';

/**
 * Feature color tints for rendering
 */
const FEATURE_COLOR_TINTS: Record<TerrainFeature, THREE.Color> = {
  none: new THREE.Color(1, 1, 1), // No tint
  water_shallow: new THREE.Color(0.6, 0.8, 1.0), // Blue tint
  water_deep: new THREE.Color(0.2, 0.4, 0.7), // Deep blue
  forest_light: new THREE.Color(0.7, 0.9, 0.6), // Light green
  forest_dense: new THREE.Color(0.4, 0.6, 0.3), // Dark green
  mud: new THREE.Color(0.6, 0.5, 0.3), // Brown
  road: new THREE.Color(0.85, 0.8, 0.7), // Tan/beige
  void: new THREE.Color(0.15, 0.1, 0.25), // Dark purple
  cliff: new THREE.Color(0.5, 0.45, 0.4), // Gray-brown
};

/** Grid corners of a cell's two triangles, in the order the vertices are written. */
const CELL_CORNERS = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

const TOUCHING_CELLS = [
  [-1, -1],
  [0, -1],
  [-1, 0],
  [0, 0],
] as const;

export interface TerrainConfig {
  mapData: MapData;
  cellSize?: number;
}

// ============================================
// ENHANCED TERRAIN NOISE SYSTEM
// Based on THREE.Terrain algorithms for natural-looking terrain
// ============================================

// Permutation table for Perlin noise (pre-computed for performance)
const PERM = new Uint8Array(512);
const GRAD3 = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
];

// Initialize permutation table with seed
function initPermutation(seed: number = 0): void {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;

  // Fisher-Yates shuffle with seed
  let n = seed || Date.now();
  for (let i = 255; i > 0; i--) {
    n = (n * 1103515245 + 12345) & 0x7fffffff;
    const j = n % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }

  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
}

// Initialize once
initPermutation(42);

// Smooth interpolation (quintic curve for C2 continuity)
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad(hash: number, x: number, y: number): number {
  const g = GRAD3[hash % 12];
  return g[0] * x + g[1] * y;
}

// Proper Perlin noise implementation
function perlinNoise(x: number, y: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;

  x -= Math.floor(x);
  y -= Math.floor(y);

  const u = fade(x);
  const v = fade(y);

  const A = PERM[X] + Y;
  const B = PERM[X + 1] + Y;

  return lerp(
    lerp(grad(PERM[A], x, y), grad(PERM[B], x - 1, y), u),
    lerp(grad(PERM[A + 1], x, y - 1), grad(PERM[B + 1], x - 1, y - 1), u),
    v
  );
}

// Fractal Brownian Motion (fBM) - multi-octave Perlin noise
function fbmNoise(
  x: number,
  y: number,
  octaves: number,
  lacunarity: number = 2.0,
  persistence: number = 0.5
): number {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let maxValue = 0;

  for (let i = 0; i < octaves; i++) {
    total += perlinNoise(x * frequency, y * frequency) * amplitude;
    maxValue += amplitude;
    amplitude *= persistence;
    frequency *= lacunarity;
  }

  return total / maxValue;
}

// Simple deterministic noise for color variation
function noise2D(x: number, y: number, seed: number = 0): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453;
  return n - Math.floor(n);
}

// PERF: Terrain chunk size for frustum culling
// Each chunk is a separate mesh with its own bounding box
// Chunks outside the camera frustum are automatically culled by Three.js
const TERRAIN_CHUNK_SIZE = TERRAIN.CHUNK_SIZE;

export class Terrain {
  public mesh: THREE.Group; // Group containing chunk meshes
  public mapData: MapData;
  public biome: BiomeConfig;

  private cellSize: number;
  private chunkMeshes: THREE.Mesh[] = []; // Individual chunk meshes
  private chunkGeometries: THREE.BufferGeometry[] = [];
  private guardrailMesh: THREE.Mesh | null = null;
  private guardrailGeometry: THREE.BufferGeometry | null = null;
  private material: THREE.Material;
  private tslMaterial: TSLTerrainMaterial | null = null;

  // Store heightmap for queries
  private heightMap: Float32Array;
  private gridWidth: number;
  private gridHeight: number;

  constructor(config: TerrainConfig) {
    this.mapData = config.mapData;
    this.cellSize = config.cellSize ?? 1;
    this.gridWidth = this.mapData.width + 1;
    this.gridHeight = this.mapData.height + 1;
    this.heightMap = new Float32Array(this.gridWidth * this.gridHeight);

    // Get biome configuration
    this.biome = BIOMES[this.mapData.biome || 'grassland'];

    // Create TSL terrain material (WebGPU + WebGL compatible)
    debugTerrain.log(
      '[Terrain] Using TSL terrain material for biome:',
      this.mapData.biome || 'grassland'
    );
    this.tslMaterial = new TSLTerrainMaterial(this.mapData.biome || 'grassland');
    this.material = this.tslMaterial.material;

    // PERF: Create terrain as chunked meshes for frustum culling
    // Each chunk is a separate mesh that Three.js can cull independently
    this.mesh = new THREE.Group();
    this.mesh.rotation.x = -Math.PI / 2;

    // Create chunked terrain geometries and meshes
    this.createChunkedTerrain();

    // Create RTS-style guardrails on platform edges
    this.createGuardrails();

    const numChunks = this.chunkMeshes.length;
    debugTerrain.log(`[Terrain] Created ${numChunks} terrain chunks for frustum culling`);

    // Report memory usage to central GPU memory tracker
    this.updateMemoryUsage();
  }

  /**
   * Calculate and report terrain memory usage to the central GPU memory tracker.
   */
  private updateMemoryUsage(): void {
    let geometryMB = 0;
    let heightMapMB = 0;

    // Sum up chunk geometry memory
    for (const geometry of this.chunkGeometries) {
      geometryMB += estimateGeometryMemory(geometry);
    }

    // Guardrail geometry
    if (this.guardrailGeometry) {
      geometryMB += estimateGeometryMemory(this.guardrailGeometry);
    }

    // Height map memory (Float32Array)
    heightMapMB = this.heightMap.byteLength / (1024 * 1024);

    // NavMesh height map if present

    const totalMB = geometryMB + heightMapMB;

    getGPUMemoryTracker().updateUsage('terrain', totalMB, {
      geometry: geometryMB,
      heightMap: heightMapMB,
    });

    debugTerrain.log(
      `[Terrain] Memory usage: ${totalMB.toFixed(2)}MB (geometry: ${geometryMB.toFixed(2)}MB, heightMap: ${heightMapMB.toFixed(2)}MB)`
    );
  }

  /**
   * PERF: Create terrain as multiple chunk meshes for frustum culling.
   * Each chunk is a separate mesh that Three.js can cull independently.
   */
  private createChunkedTerrain(): void {
    const { width, height, terrain } = this.mapData;
    const cellSize = this.cellSize;

    // Pre-calculate height map with smooth transitions and natural variation
    const vertexGrid: THREE.Vector3[][] = [];
    const mapScale = Math.min(width, height);

    // Build vertex grid and heightmap
    for (let y = 0; y <= height; y++) {
      vertexGrid[y] = [];
      for (let x = 0; x <= width; x++) {
        const cell = this.sampleTerrain(terrain, x, y, width, height);
        const baseHeight = elevationToHeight(cell.elevation);
        const edgeFactor = this.calculateElevationEdgeFactor(terrain, x, y, width, height);
        const nx = x / mapScale;
        const ny = y / mapScale;

        let detailNoise = 0;
        if (cell.terrain === 'unwalkable') {
          const largeNoise = fbmNoise(nx * 2, ny * 2, 3, 2.0, 0.5) * 0.06;
          const mediumNoise = fbmNoise(nx * 5, ny * 5, 2, 2.0, 0.5) * 0.03;
          const smallNoise = fbmNoise(nx * 12, ny * 12, 2, 2.0, 0.5) * 0.015;
          detailNoise = largeNoise + mediumNoise + smallNoise;
          if (edgeFactor > 0) {
            detailNoise += edgeFactor * 0.04 * fbmNoise(nx * 3, ny * 3, 2, 2.0, 0.5);
          }
        } else if (cell.terrain === 'ramp' || cell.terrain === 'platform') {
          // Ramps and platforms: completely smooth with NO noise
          // RTS-style geometric surfaces are perfectly flat
          detailNoise = 0;
        } else {
          const groundNoise = fbmNoise(nx * 6, ny * 6, 3, 2.0, 0.5) * 0.015;
          const microDetail = perlinNoise(nx * 30, ny * 30) * 0.008;
          detailNoise = groundNoise + microDetail;
          if (edgeFactor > 0) {
            detailNoise += edgeFactor * 0.12 * fbmNoise(nx * 4, ny * 4, 2, 2.0, 0.5);
          }
        }

        const finalHeight = baseHeight + detailNoise;
        vertexGrid[y][x] = new THREE.Vector3(x * cellSize, -y * cellSize, finalHeight);
        this.heightMap[y * this.gridWidth + x] = finalHeight;
      }
    }

    // Apply smoothing
    this.smoothHeightMap(2);

    // Update vertex grid with smoothed heights
    for (let y = 0; y <= height; y++) {
      for (let x = 0; x <= width; x++) {
        vertexGrid[y][x].z = this.heightMap[y * this.gridWidth + x];
      }
    }

    // Calculate chunk grid dimensions
    const chunksX = Math.ceil(width / TERRAIN_CHUNK_SIZE);
    const chunksY = Math.ceil(height / TERRAIN_CHUNK_SIZE);

    // Create a chunk for each grid cell
    for (let chunkY = 0; chunkY < chunksY; chunkY++) {
      for (let chunkX = 0; chunkX < chunksX; chunkX++) {
        const startX = chunkX * TERRAIN_CHUNK_SIZE;
        const startY = chunkY * TERRAIN_CHUNK_SIZE;
        const endX = Math.min(startX + TERRAIN_CHUNK_SIZE, width);
        const endY = Math.min(startY + TERRAIN_CHUNK_SIZE, height);

        const geometry = this.createChunkGeometry(startX, startY, endX, endY, vertexGrid);

        const chunkMesh = new THREE.Mesh(geometry, this.material);
        chunkMesh.receiveShadow = true;
        chunkMesh.castShadow = false;
        // frustumCulled defaults to true - Three.js will cull this chunk when outside camera

        // Compute bounding box for proper frustum culling
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();

        this.chunkGeometries.push(geometry);
        this.chunkMeshes.push(chunkMesh);
        this.mesh.add(chunkMesh);
      }
    }
  }

  /**
   * Create geometry for a single terrain chunk.
   */
  private createChunkGeometry(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    vertexGrid: THREE.Vector3[][]
  ): THREE.BufferGeometry {
    const vertices: number[] = [];
    const normals: number[] = [];
    const tints: number[] = [];
    const blends: number[] = [];
    const indices: number[] = [];
    const platforms: number[] = [];

    let vertexIndex = 0;

    for (let y = startY; y < endY; y++) {
      for (let x = startX; x < endX; x++) {
        // Get cell corners
        const v00 = vertexGrid[y][x];
        const v10 = vertexGrid[y][x + 1];
        const v01 = vertexGrid[y + 1][x];
        const v11 = vertexGrid[y + 1][x + 1];

        // Triangle 1
        vertices.push(v00.x, v00.y, v00.z);
        vertices.push(v01.x, v01.y, v01.z);
        vertices.push(v10.x, v10.y, v10.z);

        // Triangle 2
        vertices.push(v10.x, v10.y, v10.z);
        vertices.push(v01.x, v01.y, v01.z);
        vertices.push(v11.x, v11.y, v11.z);

        for (const [cornerX, cornerY] of CELL_CORNERS) {
          this.pushVertexLook(x + cornerX, y + cornerY, normals, tints, blends);
        }

        const isPlatform = this.isPlatformCell(x, y) ? 1 : 0;
        platforms.push(isPlatform, isPlatform, isPlatform, isPlatform, isPlatform, isPlatform);

        indices.push(vertexIndex, vertexIndex + 1, vertexIndex + 2);
        indices.push(vertexIndex + 3, vertexIndex + 4, vertexIndex + 5);
        vertexIndex += 6;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
    geometry.setAttribute('aBlend', new THREE.Float32BufferAttribute(blends, 1));
    geometry.setAttribute('aPlatform', new THREE.Float32BufferAttribute(platforms, 1));
    geometry.setIndex(new THREE.Uint32BufferAttribute(indices, 1));

    return geometry;
  }

  /** Platforms are made of metal, and so are their sides and the ramps leading onto them. */
  private isPlatformCell(x: number, y: number): boolean {
    const { terrain } = this.mapData;
    const cell = terrain[y][x];
    if (cell.terrain === 'platform') return true;
    if (cell.terrain !== 'unwalkable' && cell.terrain !== 'ramp') return false;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const neighbor = terrain[y + dy]?.[x + dx];
        if (neighbor?.terrain !== 'platform') continue;
        const isLevel = Math.abs(neighbor.elevation - cell.elevation) < 30;
        if (cell.terrain === 'unwalkable' || isLevel) return true;
      }
    }
    return false;
  }

  /** Smooth normal, tint and texture blend at a grid point. */
  private pushVertexLook(
    x: number,
    y: number,
    normals: number[],
    tints: number[],
    blends: number[]
  ): void {
    const { width, height } = this.mapData;
    const heightAt = (gridX: number, gridY: number): number =>
      this.heightMap[clamp(gridY, 0, height) * this.gridWidth + clamp(gridX, 0, width)];
    const normal = new THREE.Vector3(
      heightAt(x - 1, y) - heightAt(x + 1, y),
      heightAt(x, y + 1) - heightAt(x, y - 1),
      2 * this.cellSize
    ).normalize();
    normals.push(normal.x, normal.y, normal.z);

    const tint = new THREE.Color(0, 0, 0);
    let count = 0;
    for (const [dx, dy] of TOUCHING_CELLS) {
      const cell = this.mapData.terrain[y + dy]?.[x + dx];
      if (!cell) continue;
      tint.add(FEATURE_COLOR_TINTS[cell.feature ?? 'none']);
      count++;
    }
    const brightness = 0.9 + noise2D(x * 0.045, y * 0.045, 789) * 0.14;
    tint.multiplyScalar(brightness / Math.max(1, count));
    tints.push(tint.r, tint.g, tint.b);

    const patches = noise2D(x * 0.09, y * 0.09, 4711) + noise2D(x * 0.31, y * 0.31, 17) * 0.35;
    blends.push(clamp(0.5 + patches * 1.6, 0, 1));
  }

  /**
   * Create RTS-style guardrails on platform edges.
   * Guardrails are placed on platform/ramp edges that don't connect to other platforms.
   */
  private createGuardrails(): void {
    const { width, height, terrain } = this.mapData;
    const cellSize = this.cellSize;

    const vertices: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    let vertexIndex = 0;

    // Guardrail dimensions
    const RAIL_HEIGHT = 0.4; // Height of guardrail
    const POST_WIDTH = 0.08; // Width of posts
    const RAIL_THICKNESS = 0.05; // Thickness of horizontal rails
    const _POST_SPACING = 1.0; // One post per cell edge

    // Helper to check if a cell is a platform (not ramp)
    const isPlatform = (x: number, y: number): boolean => {
      if (x < 0 || x >= width || y < 0 || y >= height) return false;
      return terrain[y][x].terrain === 'platform';
    };

    // Helper to check if a cell is a ramp
    const isRamp = (x: number, y: number): boolean => {
      if (x < 0 || x >= width || y < 0 || y >= height) return false;
      return terrain[y][x].terrain === 'ramp';
    };

    // Helper to get cell elevation
    const getElevation = (x: number, y: number): number => {
      if (x < 0 || x >= width || y < 0 || y >= height) return 0;
      return terrain[y][x].elevation;
    };

    // Helper to add a box (post or rail segment)
    const addBox = (
      cx: number,
      cy: number,
      cz: number, // Center position
      sx: number,
      sy: number,
      sz: number // Half-sizes
    ) => {
      // 8 vertices of a box
      const v = [
        [cx - sx, cy - sy, cz - sz], // 0: left-bottom-back
        [cx + sx, cy - sy, cz - sz], // 1: right-bottom-back
        [cx + sx, cy + sy, cz - sz], // 2: right-top-back
        [cx - sx, cy + sy, cz - sz], // 3: left-top-back
        [cx - sx, cy - sy, cz + sz], // 4: left-bottom-front
        [cx + sx, cy - sy, cz + sz], // 5: right-bottom-front
        [cx + sx, cy + sy, cz + sz], // 6: right-top-front
        [cx - sx, cy + sy, cz + sz], // 7: left-top-front
      ];

      // 6 faces with normals (each face has 4 verts, 2 triangles)
      const faces = [
        { verts: [0, 1, 2, 3], normal: [0, 0, -1] }, // Back
        { verts: [5, 4, 7, 6], normal: [0, 0, 1] }, // Front
        { verts: [4, 0, 3, 7], normal: [-1, 0, 0] }, // Left
        { verts: [1, 5, 6, 2], normal: [1, 0, 0] }, // Right
        { verts: [3, 2, 6, 7], normal: [0, 1, 0] }, // Top
        { verts: [4, 5, 1, 0], normal: [0, -1, 0] }, // Bottom
      ];

      for (const face of faces) {
        const [i0, i1, i2, i3] = face.verts;
        const [nx, ny, nz] = face.normal;

        // Add 4 vertices for this face
        for (const vi of [i0, i1, i2, i3]) {
          vertices.push(v[vi][0], v[vi][1], v[vi][2]);
          normals.push(nx, ny, nz);
        }

        // Add 2 triangles (indices relative to vertexIndex)
        indices.push(vertexIndex, vertexIndex + 1, vertexIndex + 2);
        indices.push(vertexIndex, vertexIndex + 2, vertexIndex + 3);
        vertexIndex += 4;
      }
    };

    // Scan terrain for platform edges (guardrails only on platforms, not ramps)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Only place guardrails on platforms, not ramps
        if (!isPlatform(x, y)) continue;

        const elevation = getElevation(x, y);
        const baseZ = elevationToHeight(elevation);

        // Check each edge direction (N, S, E, W)
        const edges = [
          { dx: 0, dy: -1, startX: x, startY: y, endX: x + 1, endY: y }, // North edge
          { dx: 0, dy: 1, startX: x, startY: y + 1, endX: x + 1, endY: y + 1 }, // South edge
          { dx: -1, dy: 0, startX: x, startY: y, endX: x, endY: y + 1 }, // West edge
          { dx: 1, dy: 0, startX: x + 1, startY: y, endX: x + 1, endY: y + 1 }, // East edge
        ];

        for (const edge of edges) {
          const neighborX = x + edge.dx;
          const neighborY = y + edge.dy;

          const neighborElevation = getElevation(neighborX, neighborY);
          const sameElevation = Math.abs(neighborElevation - elevation) < 20; // ~0.8 height diff

          // Skip if neighbor is platform at same elevation (no guardrail between connected platforms)
          if (isPlatform(neighborX, neighborY) && sameElevation) continue;

          // Skip if neighbor is a ramp (leave entrance open for units)
          if (isRamp(neighborX, neighborY)) continue;

          // Calculate edge center position (in local terrain coordinates)
          const edgeCenterX = ((edge.startX + edge.endX) / 2) * cellSize;
          const edgeCenterY = -((edge.startY + edge.endY) / 2) * cellSize; // Negative Y for terrain rotation

          // Determine edge orientation (horizontal or vertical in local space)
          const isHorizontalEdge = edge.dy !== 0;

          // Add post at edge center
          const postCenterZ = baseZ + RAIL_HEIGHT / 2;
          addBox(
            edgeCenterX,
            edgeCenterY,
            postCenterZ,
            POST_WIDTH / 2,
            POST_WIDTH / 2,
            RAIL_HEIGHT / 2
          );

          // Add horizontal rail
          const railZ = baseZ + RAIL_HEIGHT * 0.85;
          if (isHorizontalEdge) {
            // Rail runs along X
            addBox(
              edgeCenterX,
              edgeCenterY,
              railZ,
              cellSize / 2,
              RAIL_THICKNESS / 2,
              RAIL_THICKNESS / 2
            );
          } else {
            // Rail runs along Y
            addBox(
              edgeCenterX,
              edgeCenterY,
              railZ,
              RAIL_THICKNESS / 2,
              cellSize / 2,
              RAIL_THICKNESS / 2
            );
          }

          // Add corner posts at edge ends
          const post1X = edge.startX * cellSize;
          const post1Y = -edge.startY * cellSize;
          const post2X = edge.endX * cellSize;
          const post2Y = -edge.endY * cellSize;

          addBox(post1X, post1Y, postCenterZ, POST_WIDTH / 2, POST_WIDTH / 2, RAIL_HEIGHT / 2);
          addBox(post2X, post2Y, postCenterZ, POST_WIDTH / 2, POST_WIDTH / 2, RAIL_HEIGHT / 2);
        }
      }
    }

    // Create geometry if we have any guardrails
    if (vertices.length === 0) {
      debugTerrain.log('[Terrain] No guardrails needed');
      return;
    }

    this.guardrailGeometry = new THREE.BufferGeometry();
    this.guardrailGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    this.guardrailGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    this.guardrailGeometry.setIndex(new THREE.Uint32BufferAttribute(indices, 1));

    // RTS-style yellow/orange hazard color for guardrails
    const guardrailMaterial = new THREE.MeshStandardMaterial({
      color: 0xd4a017, // Golden/orange hazard color
      roughness: 0.6,
      metalness: 0.4,
    });

    this.guardrailMesh = new THREE.Mesh(this.guardrailGeometry, guardrailMaterial);
    this.guardrailMesh.castShadow = true;
    this.guardrailMesh.receiveShadow = true;
    this.mesh.add(this.guardrailMesh);

    const numPosts = Math.floor(vertices.length / (24 * 3)); // Rough estimate
    debugTerrain.log(`[Terrain] Created guardrails with ~${numPosts} posts`);
  }

  private calculateElevationEdgeFactor(
    terrain: MapCell[][],
    x: number,
    y: number,
    width: number,
    height: number
  ): number {
    // Check all 8 neighbors for elevation changes to create cliff edges
    const neighbors = [
      { dx: -1, dy: -1 },
      { dx: 0, dy: -1 },
      { dx: 1, dy: -1 },
      { dx: -1, dy: 0 },
      { dx: 1, dy: 0 },
      { dx: -1, dy: 1 },
      { dx: 0, dy: 1 },
      { dx: 1, dy: 1 },
    ];

    let maxElevationDiff = 0;
    const cell = this.sampleTerrain(terrain, x, y, width, height);

    for (const { dx, dy } of neighbors) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx <= width && ny >= 0 && ny <= height) {
        const neighbor = this.sampleTerrain(terrain, nx, ny, width, height);
        const diff = Math.abs(neighbor.elevation - cell.elevation);
        maxElevationDiff = Math.max(maxElevationDiff, diff);
      }
    }

    // Normalize to 0-1 range (max possible diff is 255)
    return maxElevationDiff / 255;
  }

  private sampleTerrain(
    terrain: MapCell[][],
    x: number,
    y: number,
    width: number,
    height: number
  ): MapCell {
    // Vertex (x, y) is at the corner of 4 cells: (x-1,y-1), (x-1,y), (x,y-1), (x,y)
    // Sample all 4 touching cells (clamped to valid indices)
    const x0 = clamp(x - 1, 0, width - 1);
    const x1 = clamp(x, 0, width - 1);
    const y0 = clamp(y - 1, 0, height - 1);
    const y1 = clamp(y, 0, height - 1);

    const cell00 = terrain[y0][x0]; // Top-left
    const cell10 = terrain[y0][x1]; // Top-right
    const cell01 = terrain[y1][x0]; // Bottom-left
    const cell11 = terrain[y1][x1]; // Bottom-right (primary cell)

    const cells = [cell00, cell10, cell01, cell11];

    // Check if any of the 4 cells is a ramp
    const rampCells = cells.filter((c) => c.terrain === 'ramp');
    const hasRamp = rampCells.length > 0;

    // Check if any of the 4 cells is a platform
    const platformCells = cells.filter((c) => c.terrain === 'platform');
    const hasPlatform = platformCells.length > 0;

    let avgElevation: number;

    if (hasRamp) {
      // Ramp boundary height calculation - needs to handle two cases:
      //
      // Case 1: Ramp meets terrain at SIMILAR elevation (platform-ramp connection)
      //   - Use MAX elevation to ensure vertices match exactly
      //   - Prevents 0.2-unit gaps that break Recast polygon connectivity
      //
      // Case 2: Ramp meets terrain at DIFFERENT elevation (ramp-cliff boundary)
      //   - Use RAMP cells' average elevation to preserve smooth ramp slope
      //   - Using MAX would create impossibly steep slopes (>50 degrees)
      //
      // Uses RAMP_BOUNDARY_ELEVATION_THRESHOLD from pathfinding.config.ts

      const rampElevations = rampCells.map((c) => c.elevation);
      const nonRampElevations = cells.filter((c) => c.terrain !== 'ramp').map((c) => c.elevation);

      const avgRampElev = rampElevations.reduce((a, b) => a + b, 0) / rampElevations.length;

      if (nonRampElevations.length === 0) {
        // All cells are ramps - use their average for smooth internal slope
        avgElevation = avgRampElev;
      } else {
        // Ramp-to-terrain boundary - use the ramp cell closest to the non-ramp terrain
        // This ensures the height step at the boundary stays within walkableClimb
        const avgNonRampElev =
          nonRampElevations.reduce((a, b) => a + b, 0) / nonRampElevations.length;
        const maxRampElev = Math.max(...rampElevations);
        const minRampElev = Math.min(...rampElevations);

        // Determine if non-ramp terrain is above or below the ramp
        if (avgNonRampElev >= maxRampElev) {
          // Non-ramp is at or above the highest ramp cell - this is a ramp top boundary
          // Use MAX to match the platform elevation and prevent gaps
          const elevationDiff = avgNonRampElev - maxRampElev;
          if (elevationDiff <= RAMP_BOUNDARY_ELEVATION_THRESHOLD) {
            avgElevation = Math.max(...cells.map((c) => c.elevation));
          } else {
            // Large gap - use max ramp elevation, step will be handled by navmesh
            avgElevation = maxRampElev;
          }
        } else {
          // Non-ramp is below the ramp - this is a ramp bottom boundary
          // Use MIN ramp elevation to meet the lower terrain
          const elevationDiff = minRampElev - avgNonRampElev;
          if (elevationDiff <= RAMP_BOUNDARY_ELEVATION_THRESHOLD) {
            avgElevation = Math.min(...cells.map((c) => c.elevation));
          } else {
            // Large gap - use min ramp elevation
            avgElevation = minRampElev;
          }
        }
      }
    } else if (hasPlatform) {
      // Use platform elevation for consistent flat surfaces
      avgElevation = platformCells.reduce((sum, c) => sum + c.elevation, 0) / platformCells.length;
    } else {
      // No ramps or platforms - use simple average elevation for smooth ground
      avgElevation =
        (cell00.elevation + cell10.elevation + cell01.elevation + cell11.elevation) / 4;
    }

    // For terrain type: prioritize ramp > platform > cell11.terrain
    // This prevents noise from being added to ramp/platform-adjacent vertices
    const terrainType = hasRamp ? 'ramp' : hasPlatform ? 'platform' : cell11.terrain;

    return {
      terrain: terrainType as typeof cell11.terrain,
      elevation: Math.round(avgElevation),
      feature: cell11.feature || 'none',
      textureId: cell11.textureId,
    };
  }

  public getHeightAt(worldX: number, worldY: number): number {
    const x = worldX / this.cellSize;
    const y = worldY / this.cellSize;

    if (x < 0 || x >= this.mapData.width || y < 0 || y >= this.mapData.height) {
      return 0;
    }

    // Bilinear interpolation for smooth height
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, this.mapData.width);
    const y1 = Math.min(y0 + 1, this.mapData.height);

    const fx = x - x0;
    const fy = y - y0;

    const h00 = this.heightMap[y0 * this.gridWidth + x0];
    const h10 = this.heightMap[y0 * this.gridWidth + x1];
    const h01 = this.heightMap[y1 * this.gridWidth + x0];
    const h11 = this.heightMap[y1 * this.gridWidth + x1];

    return h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy;
  }

  public getTerrainAt(worldX: number, worldY: number): MapCell | null {
    const x = Math.floor(worldX / this.cellSize);
    const y = Math.floor(worldY / this.cellSize);

    if (x < 0 || x >= this.mapData.width || y < 0 || y >= this.mapData.height) {
      return null;
    }

    return this.mapData.terrain[y][x];
  }

  public isWalkable(worldX: number, worldY: number, isFlying: boolean = false): boolean {
    const cell = this.getTerrainAt(worldX, worldY);
    if (!cell) return false;

    // Check terrain type first
    if (cell.terrain === 'unwalkable') {
      // Flying units can cross some unwalkable terrain
      return isFlying;
    }

    // Check terrain feature
    const feature = cell.feature || 'none';
    const config = TERRAIN_FEATURE_CONFIG[feature];

    // Flying units ignore most features
    if (isFlying && config.flyingIgnores) {
      return true;
    }

    return config.walkable;
  }

  public isBuildable(worldX: number, worldY: number): boolean {
    const cell = this.getTerrainAt(worldX, worldY);
    if (!cell) return false;

    // Must be ground terrain type
    if (cell.terrain !== 'ground') return false;

    // Check feature buildability
    const feature = cell.feature || 'none';
    const config = TERRAIN_FEATURE_CONFIG[feature];

    return config.buildable;
  }

  /**
   * Get speed modifier for terrain at position
   */
  public getSpeedModifier(worldX: number, worldY: number, isFlying: boolean = false): number {
    const cell = this.getTerrainAt(worldX, worldY);
    if (!cell) return 1.0;

    const feature = cell.feature || 'none';
    const config = TERRAIN_FEATURE_CONFIG[feature];

    // Flying units ignore terrain speed modifiers
    if (isFlying && config.flyingIgnores) {
      return 1.0;
    }

    return config.speedModifier;
  }

  /**
   * Check if terrain blocks vision
   */
  public blocksVision(worldX: number, worldY: number): boolean {
    const cell = this.getTerrainAt(worldX, worldY);
    if (!cell) return false;

    const feature = cell.feature || 'none';
    return TERRAIN_FEATURE_CONFIG[feature].blocksVision;
  }

  /**
   * Check if terrain provides partial vision cover
   */
  public hasPartialVisionCover(worldX: number, worldY: number): boolean {
    const cell = this.getTerrainAt(worldX, worldY);
    if (!cell) return false;

    const feature = cell.feature || 'none';
    return TERRAIN_FEATURE_CONFIG[feature].partialVision;
  }

  public getWidth(): number {
    return this.mapData.width * this.cellSize;
  }

  public getHeight(): number {
    return this.mapData.height * this.cellSize;
  }

  /**
   * Get the raw heightmap data for vision LOS calculations
   * Returns a copy of the heightmap array (gridWidth x gridHeight)
   */
  public getHeightMapData(): Float32Array {
    return this.heightMap.slice();
  }

  /**
   * Get heightmap dimensions
   */
  public getHeightMapDimensions(): { width: number; height: number; cellSize: number } {
    return {
      width: this.gridWidth,
      height: this.gridHeight,
      cellSize: this.cellSize,
    };
  }

  /**
   * Smooth the heightmap using Gaussian-like averaging
   * Preserves large features while smoothing rough transitions
   * IMPORTANT: Skips ramp cells and plateau edges to preserve clean geometry
   */
  private smoothHeightMap(iterations: number = 1): void {
    const { width, height, terrain } = this.mapData;
    const temp = new Float32Array(this.heightMap.length);

    // Helper to check if a vertex touches a ramp/platform cell or is adjacent to one
    // (protecting adjacent vertices prevents discontinuities at edges)
    const isRampOrPlatformOrAdjacentVertex = (vx: number, vy: number): boolean => {
      // A vertex at (vx, vy) touches up to 4 cells
      // Also check cells that are 1 step further out to protect the boundary
      for (let dy = -2; dy <= 1; dy++) {
        for (let dx = -2; dx <= 1; dx++) {
          const cx = vx + dx;
          const cy = vy + dy;
          if (cx >= 0 && cx < width && cy >= 0 && cy < height) {
            const cellTerrain = terrain[cy][cx].terrain;
            // Ramps and platforms should stay perfectly flat
            if (cellTerrain === 'ramp' || cellTerrain === 'platform') {
              return true;
            }
          }
        }
      }
      return false;
    };

    // Helper to check if a vertex is on a plateau edge (ground adjacent to cliff)
    // This preserves the clean circular shape of base plateaus
    // IMPORTANT: Does NOT apply to vertices near ramps - those need smoothing for proper transitions
    const isPlateauEdgeVertex = (vx: number, vy: number): boolean => {
      // Check the 4 cells this vertex touches
      const cellCoords = [
        { cx: vx - 1, cy: vy - 1 },
        { cx: vx, cy: vy - 1 },
        { cx: vx - 1, cy: vy },
        { cx: vx, cy: vy },
      ];

      let hasGround = false;
      let hasUnwalkable = false;
      let hasRamp = false;

      for (const { cx, cy } of cellCoords) {
        if (cx >= 0 && cx < width && cy >= 0 && cy < height) {
          const cellTerrain = terrain[cy][cx].terrain;
          if (
            cellTerrain === 'ground' ||
            cellTerrain === 'unbuildable' ||
            cellTerrain === 'platform'
          ) {
            hasGround = true;
          }
          if (cellTerrain === 'unwalkable') {
            hasUnwalkable = true;
          }
          if (cellTerrain === 'ramp') {
            hasRamp = true;
          }
        }
      }

      // This is a plateau edge if it touches both ground and unwalkable (cliff)
      // BUT NOT if it also touches a ramp - ramp areas need full smoothing
      return hasGround && hasUnwalkable && !hasRamp;
    };

    for (let iter = 0; iter < iterations; iter++) {
      for (let y = 0; y <= height; y++) {
        for (let x = 0; x <= width; x++) {
          const idx = y * this.gridWidth + x;

          // SKIP RAMP VERTICES AND ADJACENT - preserve their exact calculated heights
          // This ensures ramps stay as clean linear slopes, not smoothed flat steps
          // Also protects adjacent vertices to prevent discontinuities at ramp boundaries
          if (isRampOrPlatformOrAdjacentVertex(x, y)) {
            temp[idx] = this.heightMap[idx];
            continue;
          }

          // SKIP PLATEAU EDGE VERTICES - preserve clean circular base shapes
          // This prevents the base circle from being deformed by smoothing
          if (isPlateauEdgeVertex(x, y)) {
            temp[idx] = this.heightMap[idx];
            continue;
          }

          let sum = this.heightMap[idx] * 4; // Center weight
          let weight = 4;

          // Sample neighbors with distance-based weighting
          const offsets = [
            { dx: -1, dy: 0, w: 2 },
            { dx: 1, dy: 0, w: 2 },
            { dx: 0, dy: -1, w: 2 },
            { dx: 0, dy: 1, w: 2 },
            { dx: -1, dy: -1, w: 1 },
            { dx: 1, dy: -1, w: 1 },
            { dx: -1, dy: 1, w: 1 },
            { dx: 1, dy: 1, w: 1 },
          ];

          for (const { dx, dy, w } of offsets) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && nx <= width && ny >= 0 && ny <= height) {
              sum += this.heightMap[ny * this.gridWidth + nx] * w;
              weight += w;
            }
          }

          temp[idx] = sum / weight;
        }
      }

      // Copy back
      for (let i = 0; i < this.heightMap.length; i++) {
        this.heightMap[i] = temp[i];
      }
    }
  }

  public dispose(): void {
    // Dispose all chunk geometries
    for (const geometry of this.chunkGeometries) {
      geometry.dispose();
    }
    this.chunkGeometries = [];
    this.chunkMeshes = [];

    // Dispose guardrail geometry
    if (this.guardrailGeometry) {
      this.guardrailGeometry.dispose();
      this.guardrailGeometry = null;
    }
    this.guardrailMesh = null;

    if (this.tslMaterial) {
      this.tslMaterial.dispose();
    } else {
      this.material.dispose();
    }

    // Clear terrain memory from GPU tracker
    getGPUMemoryTracker().updateUsage('terrain', 0, {});
  }
}

// Grid overlay for building placement
export class TerrainGrid {
  public mesh: THREE.LineSegments;

  private width: number;
  private height: number;
  private cellSize: number;

  constructor(width: number, height: number, cellSize = 1) {
    this.width = width;
    this.height = height;
    this.cellSize = cellSize;
    this.mesh = this.createMesh();
    this.mesh.visible = false;
  }

  private createMesh(): THREE.LineSegments {
    const geometry = new THREE.BufferGeometry();
    const vertices: number[] = [];

    for (let x = 0; x <= this.width; x += this.cellSize) {
      vertices.push(x, 0, 0.1);
      vertices.push(x, this.height, 0.1);
    }

    for (let y = 0; y <= this.height; y += this.cellSize) {
      vertices.push(0, y, 0.1);
      vertices.push(this.width, y, 0.1);
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));

    const material = new THREE.LineBasicMaterial({
      color: 0x00ff00,
      opacity: 0.2,
      transparent: true,
    });

    const mesh = new THREE.LineSegments(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }

  public show(): void {
    this.mesh.visible = true;
  }

  public hide(): void {
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
