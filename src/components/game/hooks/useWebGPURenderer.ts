/**
 * useWebGPURenderer Hook
 *
 * Handles WebGPU renderer initialization, sub-renderer creation,
 * and game loop management. Responsible for all Three.js scene setup and teardown.
 */

import type { MutableRefObject, RefObject } from 'react';
import { useRef, useEffect, useCallback } from 'react';
import * as THREE from 'three/webgpu';

import { Game } from '@/engine/core/Game';
import { PerformanceMonitor } from '@/engine/core/PerformanceMonitor';
import type { IWorldProvider } from '@/engine/ecs/IWorldProvider';
import type { EventBus } from '@/engine/core/EventBus';
import { RTSCamera } from '@/rendering/Camera';
import { setPilotController } from '@/pilot/current';
import { PilotController } from '@/pilot/PilotController';
import { TerrainGrid } from '@/rendering/Terrain';
import { EnvironmentManager } from '@/rendering/EnvironmentManager';
import { AdaptiveResolution } from '@/rendering/AdaptiveResolution';
import { AutoQuality } from '@/rendering/AutoQuality';
import { isOnBattery, watchBattery } from '@/rendering/battery';
import { chooseGraphics, rememberPreset } from '@/rendering/chooseGraphics';
import { FramePacer, getFrameLimit } from '@/rendering/FramePacer';
import { EntityRenderer } from '@/rendering/EntityRenderer';
import { MapOverlay } from '@/rendering/MapOverlay';
import { BuildingPlacementPreview } from '@/rendering/BuildingPlacementPreview';
import { WallPlacementPreview } from '@/rendering/WallPlacementPreview';

import {
  createWebGPURenderer,
  RenderContext,
  GameRenderPipeline,
  TSLFogOfWar,
} from '@/rendering/tsl';

import { AudioManager } from '@/audio/AudioManager';
import { pilotReadout } from '@/store/pilotStore';
import { loadGraphicsSettings, useUIStore } from '@/store/uiStore';
import { DEFAULT_PRESET, findPreset } from '@/data/graphicsSettings';
import { useGameStore } from '@/store/gameStore';
import { getPortraitRect } from '../console/portraitElement';
import { Portrait } from '@/rendering/Portrait';
import { getPortraitSubject } from '@/rendering/portraitSubject';
import {
  getLocalPlayerId,
  isBattleSimulatorMode,
  isSpectatorMode,
  useGameSetupStore,
} from '@/store/gameSetupStore';
import { isCovered } from '@/engine/systems/TerritorySystem';
import { canPlaceBuilding } from '@/engine/workers/placement';
import { RenderStateWorldAdapter } from '@/engine/workers/RenderStateAdapter';
import { WorkerBridge } from '@/engine/workers/WorkerBridge';
import { DamageNumbers } from '@/rendering/DamageNumbers';
import { setCameraRef } from '@/store/cameraStore';
import { InputManager } from '@/engine/input';
import { MapData } from '@/data/maps';
import { CAMERA } from '@/data/rendering.config';
import { Resource } from '@/engine/components/Resource';
import { Transform } from '@/engine/components/Transform';
import { debugInitialization, debugPerformance } from '@/utils/debugLogger';

const MAX_RECOVERY_ATTEMPTS = 2;
/** Every so many frames, the graphics card is asked how long it took. */
const GPU_TIMING_INTERVAL = 12;

export interface WebGPURendererRefs {
  renderContext: MutableRefObject<RenderContext | null>;
  scene: MutableRefObject<THREE.Scene | null>;
  camera: MutableRefObject<RTSCamera | null>;
  entityRenderer: MutableRefObject<EntityRenderer | null>;
  fogOfWar: MutableRefObject<TSLFogOfWar | null>;
  placementPreview: MutableRefObject<BuildingPlacementPreview | null>;
  wallPlacementPreview: MutableRefObject<WallPlacementPreview | null>;
  environment: MutableRefObject<EnvironmentManager | null>;
  mapOverlay: MutableRefObject<MapOverlay | null>;
  renderPipeline: MutableRefObject<GameRenderPipeline | null>;
}

export interface UseWebGPURendererProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
  gameRef: MutableRefObject<Game | null>;
  /** Worker bridge for sending navmesh data to worker */
  /** World provider for entity queries - if provided, uses this instead of game.world */
  worldProviderRef?: MutableRefObject<IWorldProvider | null>;
  /** Event bus for subscribing to game events - if provided, uses this instead of game.eventBus */
  eventBusRef?: MutableRefObject<EventBus | null>;
  /** Function to get current game time - if provided, uses this instead of game.getGameTime() */
  getGameTime?: () => number;
  /** Function to check if game is finished - if provided, uses this instead of game.gameStateSystem */
  isGameFinished?: () => boolean;
  map: MapData;
  onProgress: (progress: number, status: string) => void;
}

export interface UseWebGPURendererReturn {
  refs: WebGPURendererRefs;
  isInitialized: boolean;
  initializeRenderer: () => Promise<boolean>;
}

export function useWebGPURenderer({
  canvasRef,
  containerRef,
  gameRef,
  worldProviderRef,
  eventBusRef,
  getGameTime: getGameTimeProp,
  isGameFinished: isGameFinishedProp,
  map,
  onProgress,
}: UseWebGPURendererProps): UseWebGPURendererReturn {
  // Store map in a ref so initializeRenderer always gets the latest value
  // This fixes timing issues where CURRENT_MAP is updated after the hook is called
  const mapRef = useRef<MapData>(map);
  mapRef.current = map;

  // All renderer refs
  const renderContextRef = useRef<RenderContext | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<RTSCamera | null>(null);
  const entityRendererRef = useRef<EntityRenderer | null>(null);
  const fogOfWarRef = useRef<TSLFogOfWar | null>(null);
  const placementPreviewRef = useRef<BuildingPlacementPreview | null>(null);
  const wallPlacementPreviewRef = useRef<WallPlacementPreview | null>(null);
  const environmentRef = useRef<EnvironmentManager | null>(null);
  const mapOverlayRef = useRef<MapOverlay | null>(null);
  const pilotRef = useRef<PilotController | null>(null);
  const damageNumbersRef = useRef<DamageNumbers | null>(null);
  const renderPipelineRef = useRef<GameRenderPipeline | null>(null);

  // Event cleanup
  const eventUnsubscribersRef = useRef<(() => void)[]>([]);
  const isInitializedRef = useRef(false);
  const initializePromiseRef = useRef<Promise<boolean> | null>(null);
  const initializeRendererRef = useRef<(() => Promise<boolean>) | null>(null);

  // Track if final game time update has been done
  const finalGameTimeUpdatedRef = useRef(false);

  // Animation frame ID for cleanup
  const animationFrameIdRef = useRef<number | null>(null);

  // Accumulators for per-frame render metrics (triangles/drawCalls reset each frame in WebGPU)
  const framesSinceMeasureRef = useRef(0);
  const lastMeasureRef = useRef(0);
  const portraitRef = useRef<Portrait | null>(null);
  const autoQualityRef = useRef<AutoQuality | null>(null);
  const adaptiveResolutionRef = useRef<AdaptiveResolution | null>(null);
  const accumulatedTrianglesRef = useRef<number>(0);
  const accumulatedDrawCallsRef = useRef<number>(0);

  const recoveryAttemptsRef = useRef(0);

  /** Fit the image to the space it has on the page. */
  const handleResize = useCallback(() => {
    const renderer = renderContextRef.current?.renderer;
    if (!renderer || !cameraRef.current) return;
    const width = containerRef.current?.clientWidth ?? window.innerWidth;
    const height = containerRef.current?.clientHeight ?? window.innerHeight;
    const { maxPixelRatio } = useUIStore.getState().graphicsSettings;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));
    renderer.setSize(width, height, false);
    renderPipelineRef.current?.updateResolution();
    cameraRef.current.setScreenDimensions(width, height);
  }, [containerRef]);

  /** Remove everything that was set up by `initializeRenderer`. */
  const disposeRenderers = useCallback(() => {
    if (animationFrameIdRef.current) cancelAnimationFrame(animationFrameIdRef.current);
    animationFrameIdRef.current = null;
    for (const unsubscribe of eventUnsubscribersRef.current) unsubscribe();
    eventUnsubscribersRef.current = [];
    setCameraRef(null);
    setPilotController(null);

    const disposables: MutableRefObject<{ dispose: () => void } | null>[] = [
      portraitRef,
      renderPipelineRef,
      fogOfWarRef,
      mapOverlayRef,
      pilotRef,
      damageNumbersRef,
      entityRendererRef,
      placementPreviewRef,
      wallPlacementPreviewRef,
      environmentRef,
      cameraRef,
    ];
    for (const ref of disposables) {
      ref.current?.dispose();
      ref.current = null;
    }
    renderContextRef.current?.renderer.dispose();
    renderContextRef.current = null;

    isInitializedRef.current = false;
    initializePromiseRef.current = null;
  }, []);

  /** The match goes on in its worker, so the picture only has to be set up again. */
  const recoverFromDeviceLoss = async (message: string): Promise<void> => {
    debugInitialization.error('[useWebGPURenderer] Graphics device lost:', message);
    const { addNotification, suggestGraphics } = useUIStore.getState();
    const position = cameraRef.current?.getPosition();
    disposeRenderers();

    recoveryAttemptsRef.current++;
    const isHopeless = recoveryAttemptsRef.current > MAX_RECOVERY_ATTEMPTS;
    // Ask less of a graphics card that has just given up
    if (!isHopeless) suggestGraphics('low');
    if (isHopeless || !(await initializeRendererRef.current?.())) {
      addNotification(
        'error',
        'The graphics card stopped responding. Reload the page to continue.',
        0
      );
      return;
    }
    if (position) cameraRef.current?.setPosition(position.x, position.z);
    addNotification('warning', 'The graphics card had a problem. Graphics were set to low.', 8000);
  };

  const initializeRenderer = useCallback(async (): Promise<boolean> => {
    if (!canvasRef.current || !containerRef.current) return false;
    if (isInitializedRef.current) return true;
    if (initializePromiseRef.current) return initializePromiseRef.current;

    const initPromise = (async (): Promise<boolean> => {
      const game = gameRef.current;
      const canvas = canvasRef.current;
      if (!game || !canvas) return false;

      const getWorldProvider = (): IWorldProvider =>
        worldProviderRef?.current ?? (game.world as unknown as IWorldProvider);
      const getEventBus = (): EventBus => eventBusRef?.current ?? game.eventBus;

      try {
        await chooseGraphics();
        // Whoever chose their graphics gets exactly what they chose
        const isUndecided = loadGraphicsSettings() === null;
        const preset = findPreset(useUIStore.getState().graphicsSettings) ?? DEFAULT_PRESET;
        autoQualityRef.current = isUndecided ? new AutoQuality(preset) : null;
        adaptiveResolutionRef.current = isUndecided ? new AdaptiveResolution() : null;
        const { graphicsSettings } = useUIStore.getState();
        const renderContext = await createWebGPURenderer({
          canvas,
          hasDynamicLights: graphicsSettings.dynamicLights > 0,
          onDeviceLost: (message) => void recoverFromDeviceLoss(message),
        });

        renderContextRef.current = renderContext;

        useUIStore.getState().setGpuInfo(renderContext.gpuInfo);

        const renderer = renderContext.renderer;
        const scene = new THREE.Scene();
        sceneRef.current = scene;

        const currentMap = mapRef.current;
        const mapWidth = currentMap.width;
        const mapHeight = currentMap.height;
        const camera = new RTSCamera(1, mapWidth, mapHeight, {
          viewShift: CAMERA.CONSOLE_VIEW_SHIFT,
        });
        cameraRef.current = camera;
        setCameraRef(camera);
        handleResize();

        const inputManager = InputManager.getInstanceSync();
        if (inputManager) {
          inputManager.updateDependencies({ camera });
        }

        const environment = new EnvironmentManager(scene, renderer, currentMap, graphicsSettings);
        environmentRef.current = environment;
        const terrain = environment.terrain;

        portraitRef.current = new Portrait(renderer, environment.getSkyTexture());

        camera.setTerrainHeightFunction((x, z) => terrain.getHeightAt(x, z));

        const localPlayerSlot = useGameSetupStore.getState().getLocalPlayerSlot();
        const mapCenter = { x: mapWidth / 2, y: mapHeight / 2 };
        const [first, second] = currentMap.spawns ?? [];
        const playerSpawn = isBattleSimulatorMode()
          ? // On the open ground between both sides
            { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
          : (currentMap.spawns?.find((s) => s.playerSlot === localPlayerSlot) ??
            currentMap.spawns?.[0] ??
            mapCenter);
        camera.setPosition(playerSpawn.x, playerSpawn.y);
        camera.setAngle(0);

        const grid = new TerrainGrid(mapWidth, mapHeight, 1);
        scene.add(grid.mesh);

        game.selectionSystem.setWorldToScreen((worldX: number, worldZ: number, worldY?: number) => {
          return camera.worldToScreen(worldX, worldZ, worldY);
        });
        game.selectionSystem.setTerrainHeightFunction((x: number, z: number) => {
          return terrain.getHeightAt(x, z);
        });

        const fogOfWarEnabled = useGameSetupStore.getState().fogOfWar;

        const effectsScene = new THREE.Scene();
        entityRendererRef.current = new EntityRenderer(
          scene,
          effectsScene,
          getWorldProvider(),
          getEventBus(),
          environment,
          graphicsSettings
        );

        damageNumbersRef.current = new DamageNumbers(
          getEventBus(),
          containerRef.current!,
          camera,
          (x, y) => terrain.getHeightAt(x, y)
        );

        const bridge = WorkerBridge.getInstanceSync();
        if (bridge) {
          pilotRef.current = new PilotController(
            camera,
            containerRef.current!,
            RenderStateWorldAdapter.getInstance(),
            bridge,
            environment,
            scene
          );
          setPilotController(pilotRef.current);
        }

        const debugWindow = window as Window & {
          VOIDSTRIKE?: {
            /** For inspecting a running match from the browser console. */
            view: {
              renderer: unknown;
              scene: THREE.Scene;
              camera: RTSCamera;
              environment: EnvironmentManager;
              entities: EntityRenderer | null;
              pilot: PilotController | null;
              readout: typeof pilotReadout;
            };
          };
        };
        debugWindow.VOIDSTRIKE = {
          view: {
            renderer,
            scene,
            camera,
            environment,
            entities: entityRendererRef.current,
            pilot: pilotRef.current,
            readout: pilotReadout,
          },
        };

        if (fogOfWarEnabled && !isSpectatorMode()) {
          const fogOfWar = new TSLFogOfWar({ mapWidth, mapHeight });
          fogOfWarRef.current = fogOfWar;
        }

        placementPreviewRef.current = new BuildingPlacementPreview(
          currentMap,
          (x: number, y: number) => terrain.getHeightAt(x, y)
        );
        placementPreviewRef.current.setPlasmaGeyserChecker((x: number, y: number) => {
          const world = getWorldProvider();
          const resources = world.getEntitiesWith('Resource', 'Transform');
          const searchRadius = 1.5;
          for (const entity of resources) {
            const resource = entity.get<Resource>('Resource');
            if (resource?.resourceType !== 'plasma') continue;
            if (resource.hasExtractor?.()) continue;
            const transform = entity.get<Transform>('Transform');
            if (!transform) continue;
            const dx = Math.abs(transform.x - x);
            const dy = Math.abs(transform.y - y);
            if (dx <= searchRadius && dy <= searchRadius) return true;
          }
          return false;
        });
        placementPreviewRef.current.setPlacementValidator((centerX, centerY, w, h, site) =>
          canPlaceBuilding(game, getWorldProvider(), centerX, centerY, w, h, site)
        );
        placementPreviewRef.current.setTerritoryCheck((kind, x, y) =>
          isCovered(
            RenderStateWorldAdapter.getInstance().getTerritory(),
            kind,
            x,
            y,
            getLocalPlayerId() ?? ''
          )
        );
        scene.add(placementPreviewRef.current.group);

        wallPlacementPreviewRef.current = new WallPlacementPreview(
          currentMap,
          (x: number, y: number) => terrain.getHeightAt(x, y)
        );
        wallPlacementPreviewRef.current.setPlacementValidator(
          (x: number, y: number, w: number, h: number) => {
            return canPlaceBuilding(game, getWorldProvider(), x, y, w, h);
          }
        );
        scene.add(wallPlacementPreviewRef.current.group);

        renderPipelineRef.current = new GameRenderPipeline(
          renderer,
          scene,
          effectsScene,
          camera.camera,
          graphicsSettings,
          fogOfWarRef.current ? { width: mapWidth, height: mapHeight } : null
        );

        mapOverlayRef.current = new MapOverlay(currentMap, terrain, getWorldProvider());

        isInitializedRef.current = true;
        startAnimationLoop();
        return true;
      } catch (error) {
        debugInitialization.error('[useWebGPURenderer] Initialization failed:', error);
        return false;
      } finally {
        initializePromiseRef.current = null;
      }
    })();

    initializePromiseRef.current = initPromise;
    return initPromise;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- startAnimationLoop uses ref-backed state and workerBridgeRef is stable
  }, [canvasRef, containerRef, gameRef, worldProviderRef, eventBusRef, onProgress, handleResize]);
  initializeRendererRef.current = initializeRenderer;

  const startAnimationLoop = useCallback(() => {
    const game = gameRef.current;
    const camera = cameraRef.current;
    const scene = sceneRef.current;
    const renderContext = renderContextRef.current;

    if (!game || !camera || !scene || !renderContext) return;

    // Helper to get game time (uses prop if available, falls back to game.getGameTime())
    const getGameTimeValue = (): number => getGameTimeProp?.() ?? game.getGameTime();
    // Helper to check if game is finished (uses prop if available, falls back to game.gameStateSystem)
    const checkGameFinished = (): boolean =>
      isGameFinishedProp?.() ?? game.gameStateSystem.isGameFinished();

    let lastTime = performance.now();
    const pacer = new FramePacer();
    let gpuMilliseconds: number | null = null;
    const gpuTimer = new THREE.GPUTimer(renderContext.renderer);
    let timedFrame = 0;
    let frameCount = 0;
    let lastFpsLog = performance.now();

    const animate = (currentTime: number) => {
      const { maxFPS } = useUIStore.getState().graphicsSettings;
      const stamina = autoQualityRef.current?.getStamina() ?? 'usual';
      const frameLimit = getFrameLimit(maxFPS, stamina, document.hasFocus());
      if (!pacer.isDue(currentTime, frameLimit)) {
        animationFrameIdRef.current = requestAnimationFrame(animate);
        return;
      }

      const frameStart = performance.now();
      const deltaTime = currentTime - lastTime;
      const prevTime = lastTime;
      lastTime = currentTime;

      // FPS logging
      frameCount++;
      if (currentTime - lastFpsLog > 1000) {
        const actualFps = frameCount / ((currentTime - lastFpsLog) / 1000);
        if (actualFps < 30) {
          debugPerformance.warn(`[FPS] Actual: ${actualFps.toFixed(1)}`);
        }
        frameCount = 0;
        lastFpsLog = currentTime;
      }

      // Handle pending camera moves
      const pendingMove = useGameStore.getState().pendingCameraMove;
      if (pendingMove) {
        camera.setPosition(pendingMove.x, pendingMove.y);
        useGameStore.getState().clearPendingCameraMove();
      }

      // Update systems
      const updatesStart = performance.now();
      RenderStateWorldAdapter.getInstance().beginFrame(currentTime);
      camera.update(deltaTime);
      InputManager.getInstanceSync()?.followView();

      // Update viewport bounds
      const viewportBounds = camera.getViewportBounds();
      game.selectionSystem.setViewportBounds(
        viewportBounds.minX,
        viewportBounds.maxX,
        viewportBounds.minZ,
        viewportBounds.maxZ
      );

      const threeCamera = camera.camera;
      threeCamera.updateMatrixWorld();

      AudioManager.updateListener(threeCamera, camera.target);

      const share = adaptiveResolutionRef.current?.measure(deltaTime, frameLimit) ?? null;
      if (share !== null) renderPipelineRef.current?.setResolutionShare(share);

      const deltaSeconds = deltaTime / 1000;
      entityRendererRef.current?.update(deltaSeconds, threeCamera);
      fogOfWarRef.current?.update(RenderStateWorldAdapter.getInstance(), deltaTime);
      if (fogOfWarRef.current) {
        renderPipelineRef.current?.setVisionTexture(fogOfWarRef.current.getVisionTexture());
      }

      const gameTime = getGameTimeValue();
      environmentRef.current?.update(
        deltaSeconds,
        gameTime,
        camera.target,
        viewportBounds,
        threeCamera
      );
      mapOverlayRef.current?.update(deltaSeconds);
      damageNumbersRef.current?.update(deltaSeconds);

      const updatesElapsed = performance.now() - updatesStart;
      // Throttle zustand store updates
      if (deltaTime > 0) {
        const isFinished = checkGameFinished();
        if (Math.floor(currentTime / 1000) !== Math.floor(prevTime / 1000)) {
          if (!isFinished) {
            useGameStore.getState().setGameTime(gameTime);
          }
        }
        if (isFinished && !finalGameTimeUpdatedRef.current) {
          finalGameTimeUpdatedRef.current = true;
          useGameStore.getState().setGameTime(gameTime);
        }
        if (Math.floor(currentTime / 100) !== Math.floor(prevTime / 100)) {
          const pos = camera.getPosition();
          useGameStore.getState().setCamera(pos.x, pos.z, camera.getZoom());
        }
      }

      // Render
      const renderStart = performance.now();

      const isTimed = ++timedFrame % GPU_TIMING_INTERVAL === 0;
      if (isTimed) gpuTimer.begin();
      const { current: surroundings } = environmentRef;
      if (surroundings) {
        renderPipelineRef.current?.setGroundView(
          surroundings.getGroundView(),
          surroundings.getHazeColor()
        );
      }
      renderPipelineRef.current?.render();
      const portraitWindow = getPortraitRect();
      const portraitSubject = portraitWindow && getPortraitSubject();
      if (portraitWindow && portraitSubject) {
        portraitRef.current?.render(deltaSeconds, portraitSubject, portraitWindow);
      }
      if (isTimed) {
        void gpuTimer.end().then((timing) => {
          const milliseconds = timing?.delta ?? 0;
          // A little calmer than single frames, which can be far off
          if (milliseconds > 0) {
            gpuMilliseconds = THREE.MathUtils.lerp(
              gpuMilliseconds ?? milliseconds,
              milliseconds,
              0.3
            );
          }
          PerformanceMonitor.updateGPUTiming(milliseconds, milliseconds, timing !== null);
        });
      }

      const renderElapsed = performance.now() - renderStart;

      // Accumulate render metrics immediately after render (before info gets reset)
      // In WebGPU, renderer.info is reset at start of each render call, so we must
      // accumulate across all frames to get accurate per-second totals
      const rendererInfo = renderContext.renderer.info;
      accumulatedTrianglesRef.current += rendererInfo.render.triangles;
      accumulatedDrawCallsRef.current += rendererInfo.render.calls;

      framesSinceMeasureRef.current++;
      const frameElapsed = performance.now() - frameStart;
      if (useUIStore.getState().debugSettings.debugPerformance && frameElapsed > 16) {
        debugPerformance.warn(
          `[FRAME] Total: ${frameElapsed.toFixed(1)}ms, Render: ${renderElapsed.toFixed(1)}ms`
        );
      }

      // Update performance metrics once per second
      if (Math.floor(currentTime / 1000) !== Math.floor(prevTime / 1000)) {
        const cpuTime = updatesElapsed;
        const gpuTime = renderElapsed;

        const drawn = renderPipelineRef.current?.getRenderResolution();
        const shown = renderPipelineRef.current?.getDisplayResolution();

        // Use accumulated metrics (summed across all frames this second)
        const trianglesThisSecond = accumulatedTrianglesRef.current;
        const drawCallsThisSecond = accumulatedDrawCallsRef.current;

        useUIStore.getState().updatePerformanceMetrics({
          cpuTime,
          gpuTime,
          frameTime: frameElapsed,
          triangles: trianglesThisSecond,
          drawCalls: drawCallsThisSecond,
          renderWidth: drawn?.width ?? 0,
          renderHeight: drawn?.height ?? 0,
          displayWidth: shown?.width ?? 0,
          displayHeight: shown?.height ?? 0,
        });

        const fps = (framesSinceMeasureRef.current * 1000) / (currentTime - lastMeasureRef.current);
        lastMeasureRef.current = currentTime;
        framesSinceMeasureRef.current = 0;

        const { graphicsSettings, suggestGraphics } = useUIStore.getState();
        const workload = {
          fps,
          gpu: gpuMilliseconds === null ? null : (gpuMilliseconds * fps) / 1000,
          isFrugal: renderContext.gpuInfo.isIntegrated || isOnBattery(),
        };
        const nextPreset = document.hasFocus()
          ? autoQualityRef.current?.measure(workload, findPreset(graphicsSettings))
          : null;
        if (nextPreset) {
          suggestGraphics(nextPreset);
          rememberPreset(renderContext.gpuInfo.name, nextPreset);
          adaptiveResolutionRef.current?.reset();
          renderPipelineRef.current?.setResolutionShare(1);
          gpuMilliseconds = null;
        }

        // Convert accumulated per-second totals to per-frame values
        const trianglesPerFrame =
          fps > 0 ? Math.round(trianglesThisSecond / fps) : trianglesThisSecond;
        const drawCallsPerFrame =
          fps > 0 ? Math.round(drawCallsThisSecond / fps) : drawCallsThisSecond;
        PerformanceMonitor.updateGPUMemory(renderContext.renderer.info.memory.total);
        PerformanceMonitor.updateRenderMetrics(drawCallsPerFrame, trianglesPerFrame, fps);

        // Reset accumulators for next second
        accumulatedTrianglesRef.current = 0;
        accumulatedDrawCallsRef.current = 0;
      }

      animationFrameIdRef.current = requestAnimationFrame(animate);
    };

    animationFrameIdRef.current = requestAnimationFrame(animate);
  }, [gameRef, getGameTimeProp, isGameFinishedProp]);

  // Apply changes of the graphics settings
  useEffect(
    () =>
      useUIStore.subscribe(({ graphicsSettings }, previous) => {
        if (graphicsSettings === previous.graphicsSettings) return;
        environmentRef.current?.applySettings(graphicsSettings);
        entityRendererRef.current?.applySettings(graphicsSettings);
        renderPipelineRef.current?.applySettings(graphicsSettings);
        if (graphicsSettings.maxPixelRatio !== previous.graphicsSettings.maxPixelRatio) {
          handleResize();
        }
      }),
    [handleResize]
  );

  // From the start, although there is nothing to resize until the renderer is ready: this
  // runs only once
  useEffect(() => {
    window.addEventListener('resize', handleResize);

    let resizeObserver: ResizeObserver | null = null;
    if (containerRef.current) {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
    };
  }, [handleResize, containerRef]);

  useEffect(() => {
    watchBattery();
    return disposeRenderers;
  }, [disposeRenderers]);

  return {
    refs: {
      renderContext: renderContextRef,
      scene: sceneRef,
      camera: cameraRef,
      entityRenderer: entityRendererRef,
      fogOfWar: fogOfWarRef,
      placementPreview: placementPreviewRef,
      wallPlacementPreview: wallPlacementPreviewRef,
      environment: environmentRef,
      mapOverlay: mapOverlayRef,
      renderPipeline: renderPipelineRef,
    },
    isInitialized: isInitializedRef.current,
    initializeRenderer,
  };
}
