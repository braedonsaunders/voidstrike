import * as THREE from 'three/webgpu';
import { CAMERA, DEFAULT_CAMERA_CONFIG } from '@/data/rendering.config';
import { clamp } from '@/utils/math';

export interface CameraConfig {
  minZoom: number;
  maxZoom: number;
  panSpeed: number;
  zoomSpeed: number;
  rotationSpeed: number;
  edgeScrollSpeed: number;
  edgeScrollThreshold: number;
  boundaryPadding: number;
  /**
   * How far below the target the middle of the screen is, as a share of the zoom.
   * The console covers the lower part, so what matters belongs a little higher.
   */
  viewShift: number;
}

const DEFAULT_CONFIG: CameraConfig = DEFAULT_CAMERA_CONFIG;

/** Offsets over which the ground height is averaged, so that small bumps do not shake the view. */
const GROUND_SAMPLES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [6, 0],
  [-6, 0],
  [0, 6],
  [0, -6],
  [4, 4],
  [-4, 4],
  [4, -4],
  [-4, -4],
];

/** Something else that decides where the camera is, such as a unit that the player steers. */
export interface CameraDriver {
  /** Place the camera, and tell which part of the map it is about. */
  update(deltaSeconds: number, camera: THREE.PerspectiveCamera): CameraFocus;
}

export interface CameraFocus {
  x: number;
  z: number;
  /** Where the view goes, as a direction on the ground. */
  directionX: number;
  directionZ: number;
}

/** What those on the ground see of it, for what is only drawn where somebody looks. In meters. */
const DRIVEN_AHEAD = 20;
const DRIVEN_REACH = 36;
/** Of the wedge that shows on the minimap where somebody looks. */
const WEDGE_LENGTH = 34;
const WEDGE_SLOPE = 0.55;

export class RTSCamera {
  public camera: THREE.PerspectiveCamera;
  public target: THREE.Vector3;

  private readonly lookedAt = new THREE.Vector3();
  private driver: CameraDriver | null = null;
  private focus: CameraFocus | null = null;
  private config: CameraConfig;
  private currentZoom: number;
  private targetZoom: number; // For smooth zoom interpolation
  private currentAngle: number;
  private currentPitch: number;
  private manualPitchOffset: number; // User's manual pitch adjustment via middle mouse

  private mapWidth: number;
  private mapHeight: number;

  // Input state
  private keys: Set<string> = new Set();
  private mousePosition = { x: 0, y: 0 };
  private isMiddleMouseDown = false;
  private lastMousePosition = { x: 0, y: 0 };
  private edgeScrollEnabled = true;
  private mouseInViewport = false; // Start false to prevent edge scroll before first mouse event

  // Screen dimensions
  private screenWidth = 0;
  private screenHeight = 0;

  // Custom viewport bounds for edge scrolling (offsets from screen edges)
  // Used in editor where UI panels occupy screen space

  // PERF: Store bound event handlers to properly remove them later
  // Using bind() in addEventListener creates new functions that can't be removed
  private boundHandleKeyDown: (e: KeyboardEvent) => void;
  private boundHandleKeyUp: (e: KeyboardEvent) => void;
  private readonly boundReleaseKeys: () => void;
  private boundHandleMouseMove: (e: MouseEvent) => void;
  private boundHandleMouseDown: (e: MouseEvent) => void;
  private boundHandleMouseUp: (e: MouseEvent) => void;
  private boundHandleWheel: (e: WheelEvent) => void;
  private boundHandleMouseLeave: (e: MouseEvent) => void;
  private boundHandleMouseEnter: () => void;

  // Terrain height function for accurate screen-to-world conversion
  private getTerrainHeight: ((x: number, z: number) => number) | null = null;

  // Cached terrain-based minimum zoom (updated when camera pans)
  /** Height of the ground being looked at, so that high ground looks as close as low ground. */
  private groundHeight = 0;

  // PERF: Cached raycaster and vectors for screenToWorld to avoid allocation per call
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _raycastMouseVec = new THREE.Vector2();

  constructor(
    aspect: number,
    mapWidth: number,
    mapHeight: number,
    config: Partial<CameraConfig> = {}
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.mapWidth = mapWidth;
    this.mapHeight = mapHeight;

    this.camera = new THREE.PerspectiveCamera(
      CAMERA.FOV,
      aspect,
      CAMERA.NEAR_PLANE,
      CAMERA.FAR_PLANE
    );
    this.target = new THREE.Vector3(mapWidth / 2, 0, mapHeight / 2);

    this.currentZoom = CAMERA.INITIAL_ZOOM;
    this.targetZoom = CAMERA.INITIAL_ZOOM;
    this.currentAngle = 0;
    this.manualPitchOffset = 0; // User can adjust pitch via middle mouse drag
    this.currentPitch = this.calculateZoomBasedPitch(this.currentZoom);

    // PERF: Bind event handlers once in constructor to enable proper cleanup
    this.boundHandleKeyDown = this.handleKeyDown.bind(this);
    this.boundHandleKeyUp = this.handleKeyUp.bind(this);
    this.boundReleaseKeys = this.releaseKeys.bind(this);
    this.boundHandleMouseMove = this.handleMouseMove.bind(this);
    this.boundHandleMouseDown = this.handleMouseDown.bind(this);
    this.boundHandleMouseUp = this.handleMouseUp.bind(this);
    this.boundHandleWheel = this.handleWheel.bind(this);
    this.boundHandleMouseLeave = this.handleMouseLeaveViewport.bind(this);
    this.boundHandleMouseEnter = this.handleMouseEnterViewport.bind(this);

    this.updateCameraPosition();
    this.setupEventListeners();
  }

  // Calculate pitch based on zoom level
  // Zoomed in (minZoom) = looking more horizontally at building sides
  // Zoomed out (maxZoom) = looking more top-down at the map
  private calculateZoomBasedPitch(zoom: number): number {
    const { minZoom, maxZoom } = this.config;
    // Normalize zoom to 0-1 range (0 = zoomed in, 1 = zoomed out)
    const t = (zoom - minZoom) / (maxZoom - minZoom);

    // Pitch range: MIN_PITCH (nearly horizontal) to MAX_PITCH (~72 degrees, more top-down)
    const minPitch = CAMERA.MIN_PITCH;
    const maxPitch = CAMERA.MAX_PITCH;

    // Interpolate and add manual offset
    const basePitch = minPitch + t * (maxPitch - minPitch);

    // Clamp final pitch to valid range
    return clamp(
      basePitch + this.manualPitchOffset,
      CAMERA.PITCH_CLAMP_MIN,
      CAMERA.PITCH_CLAMP_MAX
    );
  }

  private setupEventListeners(): void {
    if (typeof window === 'undefined') return;

    // Use pre-bound handlers so they can be properly removed in dispose()
    window.addEventListener('keydown', this.boundHandleKeyDown);
    window.addEventListener('keyup', this.boundHandleKeyUp);
    window.addEventListener('blur', this.boundReleaseKeys);
    window.addEventListener('mousemove', this.boundHandleMouseMove);
    window.addEventListener('mousedown', this.boundHandleMouseDown);
    window.addEventListener('mouseup', this.boundHandleMouseUp);
    window.addEventListener('wheel', this.boundHandleWheel, { passive: false });
    // Note: resize handling is done externally via setScreenDimensions() to support
    // container-based sizing (needed when DevTools is docked). Do not auto-subscribe to window resize.

    // Track when cursor leaves/enters the viewport
    document.addEventListener('mouseleave', this.boundHandleMouseLeave);
    document.addEventListener('mouseenter', this.boundHandleMouseEnter);

    this.screenWidth = window.innerWidth;
    this.screenHeight = window.innerHeight;
  }

  private releaseKeys(): void {
    this.keys.clear();
    this.isMiddleMouseDown = false;
    // Somebody who went on to another window does not want the view to keep moving
    this.mouseInViewport = false;
  }

  /**
   * On a full screen the mouse can only leave by being pushed against an edge: to another
   * screen, or into the menu bar of the system. That is where the player wants to look.
   */
  private handleMouseLeaveViewport(e: MouseEvent): void {
    this.mouseInViewport = fillsScreen();
    if (!this.mouseInViewport) return;
    const { screenWidth: width, screenHeight: height } = this;
    const x = clamp(e.clientX, 0, width);
    const y = clamp(e.clientY, 0, height);
    const nearest = Math.min(x, y, width - x, height - y);
    if (nearest === x) this.mousePosition = { x: 0, y };
    else if (nearest === width - x) this.mousePosition = { x: width, y };
    else if (nearest === y) this.mousePosition = { x, y: 0 };
    else this.mousePosition = { x, y: height };
  }

  private handleMouseEnterViewport(): void {
    this.mouseInViewport = true;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    // Typing in a form is not a camera command
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
    this.keys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  /** Hand the camera over, or take it back with null. */
  public setDriver(driver: CameraDriver | null): void {
    this.driver = driver;
    this.focus = null;
    this.releaseKeys();
    if (driver) return;
    this.camera.fov = CAMERA.FOV;
    this.camera.near = CAMERA.NEAR_PLANE;
    this.camera.far = CAMERA.FAR_PLANE;
    this.camera.updateProjectionMatrix();
    this.updateCameraPosition();
  }

  public isDriven(): boolean {
    return this.driver !== null;
  }

  private handleMouseMove(e: MouseEvent): void {
    this.mousePosition.x = e.clientX;
    this.mousePosition.y = e.clientY;
    this.mouseInViewport = true; // Mouse is in viewport when moving

    if (this.isMiddleMouseDown) {
      const deltaX = e.clientX - this.lastMousePosition.x;
      const deltaY = e.clientY - this.lastMousePosition.y;

      // Rotate camera angle (horizontal rotation)
      this.currentAngle -= deltaX * this.config.rotationSpeed * 0.01;

      // Adjust manual pitch offset (vertical rotation)
      // Clamp offset so total pitch stays within valid range
      const newOffset = this.manualPitchOffset + deltaY * 0.01;
      this.manualPitchOffset = clamp(
        newOffset,
        CAMERA.MANUAL_PITCH_OFFSET_MIN,
        CAMERA.MANUAL_PITCH_OFFSET_MAX
      );

      // Recalculate pitch with new offset
      this.currentPitch = this.calculateZoomBasedPitch(this.currentZoom);

      this.updateCameraPosition();
    }

    this.lastMousePosition.x = e.clientX;
    this.lastMousePosition.y = e.clientY;
  }

  private handleMouseDown(e: MouseEvent): void {
    if (e.button === 1) {
      // Middle mouse
      this.isMiddleMouseDown = true;
      this.lastMousePosition.x = e.clientX;
      this.lastMousePosition.y = e.clientY;
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 1) {
      this.isMiddleMouseDown = false;
    }
  }

  private handleWheel(e: WheelEvent): void {
    // Menus and panels on top of the view scroll as usual
    if (isInsideScrollable(e.target)) return;
    e.preventDefault();

    // Set target zoom - actual zoom will smoothly interpolate in update()
    const zoomDelta = e.deltaY * CAMERA.WHEEL_ZOOM_MULTIPLIER;
    const newTargetZoom = Math.max(
      this.config.minZoom,
      Math.min(this.config.maxZoom, this.targetZoom + zoomDelta)
    );

    // Only update if actually changing (prevents jitter at limits)
    if (Math.abs(newTargetZoom - this.targetZoom) > 0.01) {
      this.targetZoom = newTargetZoom;
    }
  }

  private sampleGroundHeight(): number {
    if (!this.getTerrainHeight) return 0;
    let total = 0;
    for (const [dx, dz] of GROUND_SAMPLES) {
      total += this.getTerrainHeight(this.target.x + dx, this.target.z + dz);
    }
    return total / GROUND_SAMPLES.length;
  }

  public update(deltaTime: number): void {
    const dt = deltaTime / 1000;
    if (this.driver) {
      const focus = this.driver.update(dt, this.camera);
      // Whoever has just let go has already put everything back in its place
      if (this.driver) {
        this.focus = focus;
        const { x, z } = focus;
        this.target.set(x, this.getTerrainHeight?.(x, z) ?? 0, z);
      }
      this.camera.updateMatrixWorld();
      return;
    }
    let dx = 0;
    let dz = 0;

    // Keyboard input (arrow keys only - WASD reserved for unit commands)
    if (this.keys.has('ArrowUp')) {
      dz -= this.config.panSpeed * dt;
    }
    if (this.keys.has('ArrowDown')) {
      dz += this.config.panSpeed * dt;
    }
    if (this.keys.has('ArrowLeft')) {
      dx -= this.config.panSpeed * dt;
    }
    if (this.keys.has('ArrowRight')) {
      dx += this.config.panSpeed * dt;
    }

    // Edge scrolling (disabled when mouse is over UI or outside viewport)
    if (!this.isMiddleMouseDown && this.edgeScrollEnabled && this.mouseInViewport) {
      const { edgeScrollThreshold, edgeScrollSpeed } = this.config;

      if (this.mousePosition.x < edgeScrollThreshold) {
        dx -= edgeScrollSpeed * dt;
      } else if (this.mousePosition.x > this.screenWidth - edgeScrollThreshold) {
        dx += edgeScrollSpeed * dt;
      }

      if (this.mousePosition.y < edgeScrollThreshold) {
        dz -= edgeScrollSpeed * dt; // Top of screen = scroll up (same as W key)
      } else if (this.mousePosition.y > this.screenHeight - edgeScrollThreshold) {
        dz += edgeScrollSpeed * dt; // Bottom of screen = scroll down (same as S key)
      }
    }

    // Smooth zoom interpolation
    const zoomDiff = this.targetZoom - this.currentZoom;
    if (Math.abs(zoomDiff) > 0.01) {
      // Lerp towards target zoom
      this.currentZoom += zoomDiff * Math.min(1, dt * CAMERA.ZOOM_LERP_FACTOR);
      // Update pitch based on new zoom level
      this.currentPitch = this.calculateZoomBasedPitch(this.currentZoom);
      this.updateCameraPosition();
    } else if (zoomDiff !== 0) {
      // Snap to exact target when close enough
      this.currentZoom = this.targetZoom;
      // Update pitch based on final zoom level
      this.currentPitch = this.calculateZoomBasedPitch(this.currentZoom);
      this.updateCameraPosition();
    }

    if (dx !== 0 || dz !== 0) {
      // Rotate movement direction based on camera angle
      // Use negative angle to compensate for camera rotation - movement should be screen-relative
      const cos = Math.cos(-this.currentAngle);
      const sin = Math.sin(-this.currentAngle);
      const rotatedX = dx * cos - dz * sin;
      const rotatedZ = dx * sin + dz * cos;

      this.target.x += rotatedX;
      this.target.z += rotatedZ;

      // Clamp to map boundaries - allow panning close to edges
      const viewHalfWidth = this.currentZoom * CAMERA.VIEW_HALF_SIZE_FACTOR;
      const viewHalfHeight = this.currentZoom * CAMERA.VIEW_HALF_SIZE_FACTOR;
      this.target.x = clamp(this.target.x, viewHalfWidth, this.mapWidth - viewHalfWidth);
      this.target.z = clamp(this.target.z, viewHalfHeight, this.mapHeight - viewHalfHeight);

      this.updateCameraPosition();
    }

    const climb = this.sampleGroundHeight() - this.groundHeight;
    if (Math.abs(climb) > 0.01) {
      this.groundHeight += climb * Math.min(1, dt * CAMERA.GROUND_FOLLOW_FACTOR);
      this.updateCameraPosition();
    }
  }

  private updateCameraPosition(): void {
    if (this.driver) return;
    this.placeOverview(this.camera);
    // What is under the mouse is looked up before the next image is drawn
    this.camera.updateMatrixWorld();
  }

  /** Where the camera is, or would be, when nobody drives it. */
  public placeOverview(camera: THREE.Camera): void {
    this.target.y = this.groundHeight;
    const shift = this.currentZoom * this.config.viewShift;
    this.lookedAt.copy(this.target);
    this.lookedAt.x += shift * Math.sin(this.currentAngle);
    this.lookedAt.z += shift * Math.cos(this.currentAngle);
    const reach = this.currentZoom * Math.cos(this.currentPitch);
    const x = this.lookedAt.x + reach * Math.sin(this.currentAngle);
    let y = this.target.y + this.currentZoom * Math.sin(this.currentPitch);
    const z = this.lookedAt.z + reach * Math.cos(this.currentAngle);

    // Ensure camera stays above terrain at its position
    if (this.getTerrainHeight) {
      const terrainHeight = this.getTerrainHeight(x, z);
      const minCameraHeight = terrainHeight + CAMERA.MIN_TERRAIN_CLEARANCE;
      if (y < minCameraHeight) {
        y = minCameraHeight;
      }
    }

    camera.position.set(x, y, z);
    camera.lookAt(this.lookedAt);
  }

  public setPosition(x: number, z: number): void {
    // Calculate viewport half-sizes
    const viewHalfWidth = this.currentZoom * CAMERA.VIEW_HALF_SIZE_FACTOR;
    const viewHalfHeight = this.currentZoom * CAMERA.VIEW_HALF_SIZE_FACTOR;

    // Clamp position while allowing camera to get close to edges
    this.target.x = clamp(x, viewHalfWidth, this.mapWidth - viewHalfWidth);
    this.target.z = clamp(z, viewHalfHeight, this.mapHeight - viewHalfHeight);

    this.groundHeight = this.sampleGroundHeight();
    this.updateCameraPosition();
  }

  public setZoom(zoom: number, instant = false): void {
    const clampedZoom = Math.max(this.config.minZoom, Math.min(this.config.maxZoom, zoom));
    this.targetZoom = clampedZoom;
    if (instant) {
      this.currentZoom = clampedZoom;
      this.currentPitch = this.calculateZoomBasedPitch(clampedZoom);
      this.updateCameraPosition();
    }
    // Non-instant will smoothly interpolate in update()
  }

  public getZoom(): number {
    return this.currentZoom;
  }

  public setAngle(angle: number): void {
    this.currentAngle = angle;
    this.updateCameraPosition();
  }

  public getAngle(): number {
    return this.currentAngle;
  }

  // Enable/disable edge scrolling (used when mouse is over UI elements)
  public setEdgeScrollEnabled(enabled: boolean): void {
    this.edgeScrollEnabled = enabled;
  }

  public isEdgeScrollEnabled(): boolean {
    return this.edgeScrollEnabled;
  }

  public getPosition(): { x: number; z: number } {
    return { x: this.target.x, z: this.target.z };
  }

  // Set the terrain height function for accurate screen-to-world conversion
  public setTerrainHeightFunction(fn: (x: number, z: number) => number): void {
    this.getTerrainHeight = fn;
    this.groundHeight = this.sampleGroundHeight();
    this.updateCameraPosition();
  }

  // Get the terrain height function (for external use in screen-space calculations)
  public getTerrainHeightFunction(): ((x: number, z: number) => number) | null {
    return this.getTerrainHeight;
  }

  /** The point on the ground shown at a point on the screen. */
  public screenToWorld(screenX: number, screenY: number): THREE.Vector3 {
    this._raycastMouseVec.set(
      (screenX / this.screenWidth) * 2 - 1,
      -(screenY / this.screenHeight) * 2 + 1
    );
    this._raycaster.setFromCamera(this._raycastMouseVec, this.camera);
    const { origin, direction } = this._raycaster.ray;

    // Walk along the ray until it dips below the ground, then narrow the crossing down
    const slope = Math.hypot(direction.x, direction.z);
    const reach = (this.mapWidth + this.mapHeight) / Math.max(slope, 0.1);
    const step = CAMERA.RAYCAST_STEP / Math.max(slope, 0.3);
    const isBelow = (distance: number): boolean =>
      origin.y + direction.y * distance <=
      (this.getTerrainHeight?.(
        origin.x + direction.x * distance,
        origin.z + direction.z * distance
      ) ?? 0);

    let far = step;
    while (far < reach && !isBelow(far)) far += step;
    let near = far - step;
    for (let i = 0; i < CAMERA.RAYCAST_REFINEMENTS; i++) {
      const middle = (near + far) / 2;
      if (isBelow(middle)) far = middle;
      else near = middle;
    }
    return new THREE.Vector3().copy(origin).addScaledVector(direction, far);
  }

  // Convert world coordinates to screen coordinates
  // Takes world position (x, y for ground plane, optionally z for height)
  // Returns screen position { x, y } in pixels, or null if behind camera
  public worldToScreen(
    worldX: number,
    worldZ: number,
    worldY?: number
  ): { x: number; y: number } | null {
    // Use provided height or get terrain height
    const height = worldY ?? (this.getTerrainHeight ? this.getTerrainHeight(worldX, worldZ) : 0);

    // Create 3D position (Three.js uses Y for up)
    const worldPos = new THREE.Vector3(worldX, height, worldZ);

    // Project to normalized device coordinates (-1 to 1)
    const projected = worldPos.clone().project(this.camera);

    // Check if behind camera
    if (projected.z > 1) {
      return null;
    }

    // Convert to screen coordinates
    const screenX = (projected.x * 0.5 + 0.5) * this.screenWidth;
    const screenY = (-projected.y * 0.5 + 0.5) * this.screenHeight;

    return { x: screenX, y: screenY };
  }

  // Get screen dimensions
  public getScreenDimensions(): { width: number; height: number } {
    return { width: this.screenWidth, height: this.screenHeight };
  }

  // Set screen dimensions externally (for when container resizes without window resize event)
  public setScreenDimensions(width: number, height: number): void {
    this.screenWidth = width;
    this.screenHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /**
   * World positions at the corners of the screen, clockwise from the top left. Or of a wedge,
   * for somebody on the ground whose view has no end.
   */
  public getViewCorners(): THREE.Vector3[] {
    if (this.focus) {
      const { x, z, directionX, directionZ } = this.focus;
      const corner = (aside: number): THREE.Vector3 =>
        new THREE.Vector3(
          x + (directionX - directionZ * aside) * WEDGE_LENGTH,
          0,
          z + (directionZ + directionX * aside) * WEDGE_LENGTH
        );
      return [new THREE.Vector3(x, 0, z), corner(-WEDGE_SLOPE), corner(WEDGE_SLOPE)];
    }
    const { screenWidth: width, screenHeight: height } = this;
    return [
      this.screenToWorld(0, 0),
      this.screenToWorld(width, 0),
      this.screenToWorld(width, height),
      this.screenToWorld(0, height),
    ];
  }

  public getViewportBounds(): { minX: number; maxX: number; minZ: number; maxZ: number } {
    if (this.focus) {
      const x = this.focus.x + this.focus.directionX * DRIVEN_AHEAD;
      const z = this.focus.z + this.focus.directionZ * DRIVEN_AHEAD;
      const reach = DRIVEN_REACH;
      return { minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach };
    }
    const corners = this.getViewCorners();
    const xs = corners.map((corner) => corner.x);
    const zs = corners.map((corner) => corner.z);
    return {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    };
  }

  public dispose(): void {
    if (typeof window === 'undefined') return;

    // Use pre-bound handlers - these are the same references used in addEventListener
    window.removeEventListener('keydown', this.boundHandleKeyDown);
    window.removeEventListener('keyup', this.boundHandleKeyUp);
    window.removeEventListener('blur', this.boundReleaseKeys);
    window.removeEventListener('mousemove', this.boundHandleMouseMove);
    window.removeEventListener('mousedown', this.boundHandleMouseDown);
    window.removeEventListener('mouseup', this.boundHandleMouseUp);
    window.removeEventListener('wheel', this.boundHandleWheel);
    // Note: resize listener not added (handled externally via setScreenDimensions)
    document.removeEventListener('mouseleave', this.boundHandleMouseLeave);
    document.removeEventListener('mouseenter', this.boundHandleMouseEnter);
  }
}

/** Whether there is nothing on the screen but the game. */
function fillsScreen(): boolean {
  return (
    document.fullscreenElement !== null || window.matchMedia('(display-mode: fullscreen)').matches
  );
}

function isInsideScrollable(target: EventTarget | null): boolean {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight) continue;
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return true;
  }
  return false;
}
