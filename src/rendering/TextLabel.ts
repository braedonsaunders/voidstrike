import * as THREE from 'three/webgpu';
import { RENDER_ORDER } from '@/data/rendering.config';

const HEIGHT = 80;
const FONT = '600 44px system-ui, sans-serif';
const PADDING = 28;
const WIDTH = 384;

/** A line of text in the world that always faces the camera. */
export class TextLabel {
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private readonly sprite: THREE.Sprite;
  private shown = '';

  constructor(
    private readonly parent: THREE.Object3D,
    /** Width of the widest text there is room for, in meters. */
    width: number
  ) {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.texture,
        depthTest: false,
        depthWrite: false,
        fog: false,
      })
    );
    this.sprite.scale.set(width * 1.6, (width * 1.6 * HEIGHT) / WIDTH, 1);
    this.sprite.renderOrder = RENDER_ORDER.UI;
    this.sprite.visible = false;
    parent.add(this.sprite);
  }

  public moveTo(x: number, height: number, z: number): void {
    this.sprite.position.set(x, height, z);
  }

  public setVisible(isVisible: boolean): void {
    this.sprite.visible = isVisible;
  }

  public setText(text: string, color: string): void {
    const shown = `${color}/${text}`;
    if (shown === this.shown) return;
    this.shown = shown;
    const context = this.canvas.getContext('2d')!;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.font = FONT;
    const width = context.measureText(text).width + PADDING * 2;
    context.fillStyle = 'rgba(8, 11, 16, 0.78)';
    context.beginPath();
    context.roundRect((WIDTH - width) / 2, 4, width, HEIGHT - 8, 14);
    context.fill();
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = color;
    context.fillText(text, WIDTH / 2, HEIGHT / 2 + 3);
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.parent.remove(this.sprite);
    this.sprite.material.dispose();
    this.texture.dispose();
  }
}
