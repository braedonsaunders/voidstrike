/** Something with weight that is pulled to a place, and swings past it a little. */
export class Spring {
  public value = 0;
  public speed = 0;

  constructor(
    /** The higher, the faster it is back. */
    private readonly stiffness: number,
    /** Share of what would keep it from swinging at all. */
    private readonly damping: number
  ) {}

  public push(speed: number): void {
    this.speed += speed;
  }

  public set(value: number): void {
    this.value = value;
    this.speed = 0;
  }

  public update(seconds: number, target = 0): number {
    const friction = 2 * Math.sqrt(this.stiffness) * this.damping;
    // Quicker than frames can be
    for (let left = Math.min(seconds, 0.1); left > 0; left -= 0.004) {
      const step = Math.min(left, 0.004);
      this.speed += ((target - this.value) * this.stiffness - this.speed * friction) * step;
      this.value += this.speed * step;
    }
    return this.value;
  }
}
