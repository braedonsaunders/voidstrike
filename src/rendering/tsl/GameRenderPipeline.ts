/**
 * GameRenderPipeline - Turns the scene into the final image.
 *
 *   pre-pass (normals, motion, depth)      only if a screen space effect needs it
 *     -> ambient occlusion or global illumination, reflections
 *   scene, lit with the results
 *     -> fog of war
 *     -> temporal upscaling to the size of the screen, sharpening
 *   effects and markers, laid over it
 *     -> bloom, tone mapping, grading
 *
 * With fast anti-aliasing there is no temporal filter: everything happens in the lower
 * resolution, and one pass smooths the edges while it fills the screen.
 *
 * Everything up to the upscaling runs at `renderScale`, which is where the
 * performance comes from. Effects come after it, because smoke and sparks have no
 * motion that the temporal filter could follow.
 */

import * as THREE from 'three/webgpu';
import {
  Fn,
  builtinAOContext,
  builtinIndirectDiffuseContext,
  builtinIndirectSpecularContext,
  dot,
  float,
  interleavedGradientNoise,
  metalness,
  mix,
  mrt,
  normalView,
  normalViewGeometry,
  output,
  packNormalToRGB,
  pass,
  renderOutput,
  roughness,
  rtt,
  sample,
  saturation,
  screenCoordinate,
  screenUV,
  smoothstep,
  uniform,
  unpackRGBToNormal,
  vec2,
  vec3,
  vec4,
  velocity,
  velocityViewZ,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { recurrentDenoise } from 'three/addons/tsl/display/RecurrentDenoiseNode.js';
import { reprojectedBeauty } from 'three/addons/tsl/display/ReprojectedBeautyNode.js';
import { sharpen } from 'three/addons/tsl/display/SharpenNode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { temporalReproject } from 'three/addons/tsl/display/TemporalReprojectNode.js';
import type { GraphicsSettings } from '@/data/graphicsSettings';
import { shiftGrain } from '../models/ModelMaterial';
import { setSceneDepth } from '../effects/sceneDepth';
import { setMirrorSource } from '../water/mirror';
import { COVER_LAYER } from '../layers';
import { createFogOfWarPass, type FogOfWarPass } from './FogOfWarPass';

/** Only light brighter than this blooms, which is what glows and what the sun glints off. */
const BLOOM_THRESHOLD = 1;
const BLOOM_RADIUS = 0.55;

/**
 * How much each frame adds to the picture. Less is calmer, but what moving units uncover
 * begins with a single grainy frame and has to get over it.
 */
const NEW_FRAME_SHARE = 0.07;

/** Pixel ratio from which on single pixels cannot be seen. */
const SHARP_SCREEN = 1.5;

/** With less than this share of the pixels to go by, the temporal filter leaves jagged edges. */
const LOWEST_RENDER_SCALE = 0.5;

/** What gives the tone mapping its punch, on top of what the player sets. */
const FILM_EXPOSURE = 1.3;
const FILM_SATURATION = 1.22;
const FILM_CONTRAST = 1.32;
const MIDDLE_GRAY = 0.42;

/** With air and a sky in it, the picture would be paler than the one from above. */
const GROUND_GRADE = { exposure: 0.92, saturation: 1.06, contrast: 1.1 };

/** In meters. Reaches from a soldier's boots to the gaps between buildings. */
const OCCLUSION_RADIUS = 1.6;
const GLOBAL_ILLUMINATION_RADIUS = 10;
const REFLECTION_DISTANCE = 14;

/** Settings that change which passes there are, so that the graph has to be built again. */
const STRUCTURAL_SETTINGS = [
  'antiAliasing',
  'ambientOcclusion',
  'globalIllumination',
  'reflections',
] as const satisfies readonly (keyof GraphicsSettings)[];

interface Disposable {
  dispose: () => void;
}

export interface Resolution {
  width: number;
  height: number;
}

export class GameRenderPipeline {
  private readonly pipeline: THREE.RenderPipeline;
  private readonly passes: THREE.PassNode[] = [];
  private readonly effects: Disposable[] = [];
  private overlayPass: THREE.PassNode | null = null;
  /** What goes into the temporal filter, in the resolution of the passes. */
  private filterInput: THREE.RTTNode | null = null;
  private resolutionShare = 1;
  private groundView = 0;
  private frame = 0;
  private fogOfWar: FogOfWarPass | null = null;
  /** Stays still while the temporal filter shakes the other one by fractions of a pixel. */
  private readonly steadyCamera = new THREE.PerspectiveCamera();

  private readonly uBloom = uniform(0);
  private readonly uSharpness = uniform(0);
  private readonly uExposure = uniform(1);
  private readonly uSaturation = uniform(1);
  private readonly uContrast = uniform(1);
  private readonly uVignette = uniform(0);

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly scene: THREE.Scene,
    private readonly effectsScene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private settings: GraphicsSettings,
    /** Size of the map if the player cannot see all of it. */
    private readonly fogOfWarMap: Resolution | null
  ) {
    this.pipeline = new THREE.RenderPipeline(renderer);
    // Tone mapping has to come before grading, so the graph does it
    this.pipeline.outputColorTransform = false;
    this.build();
    this.applyLooks();
  }

  public applySettings(settings: GraphicsSettings): void {
    const previous = this.settings;
    this.settings = settings;
    this.applyLooks();
    const hasNewPasses = STRUCTURAL_SETTINGS.some((key) => settings[key] !== previous[key]);
    if (hasNewPasses || settings.bloom > 0 !== previous.bloom > 0) {
      this.disposePasses();
      this.build();
    }
  }

  public setVisionTexture(vision: THREE.Texture | null): void {
    this.fogOfWar?.setVisionTexture(vision);
  }

  /** Colors and mist for somebody who stands on the ground, 0-1. */
  public setGroundView(amount: number, mist: THREE.Color): void {
    this.fogOfWar?.setGroundView(amount, mist);
    if (amount === this.groundView) return;
    this.groundView = amount;
    this.applyGrade();
  }

  public render(): void {
    shiftGrain(this.settings.antiAliasing === 'temporal' ? this.frame++ : null);
    this.fogOfWar?.updateCamera(this.camera);
    this.camera.updateMatrixWorld();
    this.steadyCamera.copy(this.camera, false);
    this.steadyCamera.updateMatrixWorld();
    this.pipeline.render();
  }

  public getDisplayResolution(): Resolution {
    const { x, y } = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return { width: x, height: y };
  }

  public getRenderResolution(): Resolution {
    const { width, height } = this.getDisplayResolution();
    const renderScale = this.getRenderScale();
    return { width: Math.round(width * renderScale), height: Math.round(height * renderScale) };
  }

  public dispose(): void {
    this.disposePasses();
    this.pipeline.dispose();
  }

  private disposePasses(): void {
    setMirrorSource(null);
    for (const effect of this.effects) effect.dispose();
    for (const scenePass of new Set([...this.passes, this.overlayPass])) scenePass?.dispose();
    this.overlayPass = null;
    this.filterInput?.dispose();
    this.filterInput = null;
    this.effects.length = 0;
    this.passes.length = 0;
    this.fogOfWar?.dispose();
    this.fogOfWar = null;
  }

  private applyLooks(): void {
    const { settings } = this;
    this.uBloom.value = settings.bloom;
    this.uSharpness.value = settings.sharpness;
    this.uVignette.value = settings.vignette;
    this.applyGrade();
    this.updateResolution();
  }

  private applyGrade(): void {
    const { exposure, saturation: colors, contrast } = this.settings;
    const share = this.groundView;
    this.uExposure.value = exposure * THREE.MathUtils.lerp(1, GROUND_GRADE.exposure, share);
    this.uSaturation.value = colors * THREE.MathUtils.lerp(1, GROUND_GRADE.saturation, share);
    this.uContrast.value = contrast * THREE.MathUtils.lerp(1, GROUND_GRADE.contrast, share);
  }

  /** Screens with large pixels show every one that is missing, and are quick to fill. */
  private getRenderScale(): number {
    const { renderScale } = this.settings;
    const wanted =
      this.renderer.getPixelRatio() < SHARP_SCREEN ? Math.min(1, renderScale * 1.2) : renderScale;
    return Math.max(wanted * this.resolutionShare, Math.min(wanted, LOWEST_RENDER_SCALE));
  }

  /** Draw only this share of the width and height that was asked for, 0-1. */
  public setResolutionShare(share: number): void {
    this.resolutionShare = share;
    this.updateResolution();
  }

  /** Call when the renderer has got another size or pixel ratio. */
  public updateResolution(): void {
    for (const scenePass of this.passes) scenePass.setResolutionScale(this.getRenderScale());
    this.filterInput?.setResolutionScale(this.getRenderScale());
  }

  private createPass(): THREE.PassNode {
    const scenePass = pass(this.scene, this.camera, { samples: 0 });
    scenePass.setResolutionScale(this.getRenderScale());
    this.passes.push(scenePass);
    return scenePass;
  }

  private build(): void {
    const { settings, camera } = this;
    const isTemporal = settings.antiAliasing === 'temporal';
    const needsPrePass =
      settings.ambientOcclusion || settings.globalIllumination || settings.reflections;

    const beauty = this.createPass();
    const everything = new THREE.Layers();
    everything.enable(COVER_LAYER);
    beauty.setLayers(everything);
    const prePass = needsPrePass ? this.createPrePass() : null;
    if (prePass) {
      this.addIndirectLight(beauty, prePass);
    } else if (isTemporal) {
      beauty.setMRT(mrt({ output, velocity }));
      const motion = beauty.getTexture('velocity');
      motion.type = THREE.HalfFloatType;
      motion.format = THREE.RGFormat;
    }

    if (!prePass) setMirrorSource(null);

    const surfaces = prePass ?? beauty;
    let image: THREE.Node<'vec4'> = beauty.getTextureNode() as unknown as THREE.Node<'vec4'>;
    if (this.fogOfWarMap) {
      this.fogOfWar = createFogOfWarPass(
        beauty.getTextureNode(),
        beauty.getTextureNode('depth'),
        this.fogOfWarMap
      );
      image = this.fogOfWar.node;
    }

    if (isTemporal) {
      // The filter looks up depth and motion pixel by pixel. In another resolution they would
      // be those of other places on the screen
      this.filterInput = rtt(image);
      this.filterInput.setResolutionScale(this.getRenderScale());
      const upscaled = taau(
        this.filterInput,
        surfaces.getTextureNode('depth'),
        surfaces.getTextureNode('velocity'),
        camera
      );
      upscaled.currentFrameWeight = NEW_FRAME_SHARE;
      const sharpened = sharpen(upscaled.getTextureNode(), this.uSharpness);
      this.effects.push(upscaled, sharpened);
      image = sharpened;
    }

    setSceneDepth(surfaces.getTexture('depth'));
    const overlay = pass(this.effectsScene, this.steadyCamera, { samples: 0 });
    this.overlayPass = overlay;
    // Everything in one go at the lower resolution, and smooth edges on the way to the screen
    if (settings.antiAliasing === 'fast') this.passes.push(overlay);
    // Its colors already have their opacity applied
    const effects = overlay.getTextureNode();
    image = vec4(vec4(image).rgb.mul(effects.a.oneMinus()).add(effects.rgb), 1);

    if (settings.bloom > 0) {
      const source = rtt(image);
      const glow = bloom(source, 1, BLOOM_RADIUS, BLOOM_THRESHOLD);
      this.effects.push(glow);
      image = vec4(vec4(source).rgb.add(glow.rgb.mul(this.uBloom)), 1);
    }

    if (settings.antiAliasing === 'fast') {
      this.filterInput = rtt(this.grade(image), null, null, { type: THREE.UnsignedByteType });
      const smooth = fxaa(this.filterInput) as unknown as THREE.Node<'vec4'>;
      this.pipeline.outputNode = vec4(smooth.rgb, 1);
    } else {
      this.pipeline.outputNode = this.grade(image);
    }
    this.updateResolution();
    this.pipeline.needsUpdate = true;
  }

  /** Draws the shape and motion of all solid surfaces, without any light. */
  private createPrePass(): THREE.PassNode {
    const prePass = this.createPass();
    prePass.transparent = false;
    const motion = vec3(velocity, velocityViewZ);
    if (this.settings.reflections) {
      prePass.setMRT(
        mrt({
          output: packNormalToRGB(normalView),
          surface: vec2(metalness, roughness),
          velocity: motion,
        })
      );
      const surface = prePass.getTexture('surface');
      surface.type = THREE.UnsignedByteType;
      surface.format = THREE.RGFormat;
    } else {
      // Bumps are too small to shade each other, and reading them would cost a lot
      prePass.setMRT(mrt({ output: packNormalToRGB(normalViewGeometry), velocity: motion }));
    }
    prePass.getTexture('output').type = THREE.UnsignedByteType;
    prePass.getTexture('velocity').type = THREE.HalfFloatType;
    return prePass;
  }

  /** Lights the scene with what the pre-pass knows about its surroundings. */
  private addIndirectLight(beauty: THREE.PassNode, prePass: THREE.PassNode): void {
    const { settings, camera } = this;
    const depth = prePass.getTextureNode('depth');
    const packedNormal = prePass.getTextureNode();
    const normal = sample((coordinate) => unpackRGBToNormal(packedNormal.sample(coordinate).rgb));
    // Both effects look up the image of the previous frame
    const previousImage =
      settings.globalIllumination || settings.reflections
        ? rtt(reprojectedBeauty(beauty, prePass))
        : null;
    let light: THREE.ContextNode<unknown> | null = null;

    if (settings.globalIllumination && previousImage) {
      const bounced = ssgi(previousImage, depth, normal, camera);
      bounced.radius.value = GLOBAL_ILLUMINATION_RADIUS;
      bounced.sliceCount.value = 2;
      bounced.stepCount.value = 8;
      bounced.giIntensity.value = 6;
      bounced.resolutionScale = 0.5;
      this.effects.push(bounced);
      light = builtinIndirectDiffuseContext(
        vec4(
          bounced.getGINode().sample(screenUV).rgb.mul(Math.PI),
          bounced.getAONode().sample(screenUV).r.oneMinus()
        )
      );
    } else if (settings.ambientOcclusion) {
      const occlusion = ao(depth, normal, camera);
      occlusion.radius.value = OCCLUSION_RADIUS;
      occlusion.scale.value = 1.3;
      occlusion.samples.value = 8;
      occlusion.resolutionScale = 0.5;
      occlusion.useTemporalFiltering = settings.antiAliasing === 'temporal';
      this.effects.push(occlusion);
      light = builtinAOContext(occlusion.getTextureNode().sample(screenUV).r);
    }

    if (settings.reflections && previousImage) {
      light = builtinIndirectSpecularContext(
        this.createReflections(previousImage, prePass, normal),
        light
      );
    }
    beauty.contextNode = light;
    setMirrorSource(
      previousImage && {
        depth: prePass.getTexture('depth'),
        picture: previousImage.value,
      }
    );
  }

  private createReflections(
    previousImage: THREE.TextureNode,
    prePass: THREE.PassNode,
    normal: THREE.Node<'vec3'>
  ): THREE.Node<'vec4'> {
    const { camera } = this;
    const depth = prePass.getTextureNode('depth');
    const surface = prePass.getTextureNode('surface');
    const rays = ssr(previousImage, depth, normal, {
      camera,
      stochastic: true,
      roughnessNode: surface.g,
    });
    rays.maxDistance.value = REFLECTION_DISTANCE;
    rays.thickness.value = 0.4;
    rays.quality.value = 0.4;
    rays.resolutionScale = 0.5;
    const hitDistance = rays.getHitDistanceNode();

    const history = temporalReproject(
      rays,
      depth,
      prePass.getTextureNode(),
      prePass.getTextureNode('velocity'),
      camera,
      {
        mode: 'specular',
        accumulate: false,
        normalDecode: (value) => unpackRGBToNormal(value.rgb),
        hitDistance,
      }
    );
    const clean = recurrentDenoise(history, camera, {
      depth,
      normal,
      raw: rays,
      hitDistance,
      metalRoughness: surface,
      mode: 'specular',
      accumulate: true,
    });
    history.setHistoryTexture(clean);
    this.effects.push(rays, history, clean);
    return clean.getTextureNode().sample(screenUV);
  }

  /** Exposure, tone mapping, color and vignette. */
  private grade(image: THREE.Node<'vec4'>): THREE.Node<'vec4'> {
    return Fn(() => {
      const exposed = vec4(vec4(image).rgb.mul(this.uExposure.mul(FILM_EXPOSURE)), 1);
      // Keeps the colors of explosions, but is meant to be graded: it is flat on its own
      const mapped = renderOutput(exposed, THREE.AgXToneMapping, THREE.SRGBColorSpace);
      const color = saturation(mapped.rgb, this.uSaturation.mul(FILM_SATURATION)).toVar();
      const contrast = this.uContrast.mul(FILM_CONTRAST);
      color.assign(color.sub(MIDDLE_GRAY).mul(contrast).add(MIDDLE_GRAY));

      const fromCenter = screenUV.sub(0.5);
      const corner = smoothstep(0.12, 0.6, dot(fromCenter, fromCenter));
      color.mulAssign(mix(float(1), float(0.35), corner.mul(this.uVignette).mul(2)));

      // Smooth gradients show steps in 8 bits, which a little noise hides
      const dither = interleavedGradientNoise(screenCoordinate).sub(0.5).div(255);
      return vec4(color.add(dither), 1);
    }, 'vec4')();
  }
}
