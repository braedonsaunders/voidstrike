/**
 * Deterministic math utilities for lockstep simulation.
 *
 * The simulation uses quantization plus integer square roots instead of a
 * mixed fixed-point/float pipeline. This keeps the runtime math path explicit
 * and avoids the old Q16.16 helpers that were no longer used by gameplay code.
 */

/**
 * Quantization precision levels
 */
export const QUANT_POSITION = 1000; // 0.001 unit precision for positions
export const QUANT_DAMAGE = 100; // 0.01 precision for damage
export const QUANT_COOLDOWN = 1000; // 0.001 second precision for cooldowns

/**
 * Quantize a floating-point value to a deterministic grid
 * Returns an integer that can be safely compared across platforms
 */
export function quantize(value: number, precision: number): number {
  return Math.round(value * precision) | 0;
}

/**
 * Dequantize an integer back to floating-point
 */
export function dequantize(quantized: number, precision: number): number {
  return quantized / precision;
}

/**
 * Quantize damage value for deterministic damage calculations
 */
function quantizeDamage(damage: number): number {
  return quantize(damage, QUANT_DAMAGE);
}

/**
 * Dequantize damage back to float
 */
function dequantizeDamage(quantized: number): number {
  return dequantize(quantized, QUANT_DAMAGE);
}

/**
 * Snap a floating-point position to the quantization grid
 * Use this when setting positions to ensure they're deterministic
 */
export function snapPosition(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.round(x * QUANT_POSITION) / QUANT_POSITION,
    y: Math.round(y * QUANT_POSITION) / QUANT_POSITION,
  };
}

/**
 * Snap a single value to the position grid
 */
export function snapValue(value: number, precision: number = QUANT_POSITION): number {
  return Math.round(value * precision) / precision;
}

/**
 * floor(sqrt(n)) for non-negative integers
 *
 * IEEE 754 requires Math.sqrt to be correctly rounded, so unlike the
 * trigonometric functions it returns the same bits on every platform.
 */
export function integerSqrt(n: number): number {
  return n > 0 ? Math.floor(Math.sqrt(n)) : 0;
}

// Pi/2 split in two so that range reduction does not lose precision
const HALF_PI_HIGH = 1.57079632673412561417;
const HALF_PI_LOW = 6.07710050650619224932e-11;
const TWO_OVER_PI = 0.63661977236758134308;

function sinKernel(x: number): number {
  const z = x * x;
  return (
    x +
    x *
      z *
      (-1.66666666666666324348e-1 +
        z *
          (8.33333333332248946124e-3 +
            z *
              (-1.98412698298579493134e-4 +
                z *
                  (2.75573137070700676789e-6 +
                    z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)))))
  );
}

function cosKernel(x: number): number {
  const z = x * x;
  return (
    1 -
    0.5 * z +
    z *
      z *
      (4.16666666666666019037e-2 +
        z *
          (-1.38888888888741095749e-3 +
            z *
              (2.48015872894767294178e-5 +
                z *
                  (-2.75573143513906633035e-7 +
                    z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11)))))
  );
}

/**
 * Sine and cosine that return the same bits in every browser.
 *
 * Math.sin and friends are implementation-defined and do differ between
 * engines. These use only +, -, * and /, which IEEE 754 fixes exactly.
 * Coefficients are from fdlibm. Intended for angles, not huge arguments.
 */
export function deterministicSin(angle: number): number {
  const quadrant = Math.round(angle * TWO_OVER_PI);
  const x = angle - quadrant * HALF_PI_HIGH - quadrant * HALF_PI_LOW;
  switch (quadrant & 3) {
    case 0:
      return sinKernel(x);
    case 1:
      return cosKernel(x);
    case 2:
      return -sinKernel(x);
    default:
      return -cosKernel(x);
  }
}

export function deterministicCos(angle: number): number {
  const quadrant = Math.round(angle * TWO_OVER_PI);
  const x = angle - quadrant * HALF_PI_HIGH - quadrant * HALF_PI_LOW;
  switch (quadrant & 3) {
    case 0:
      return cosKernel(x);
    case 1:
      return -sinKernel(x);
    case 2:
      return -cosKernel(x);
    default:
      return sinKernel(x);
  }
}

const ATAN_COEFFICIENTS = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1,
  -1.1111110405462355788e-1, 9.09088713343650656196e-2, -7.69187620504482999495e-2,
  6.66107313738753120669e-2, -5.83357013379057348645e-2, 4.97687799461593236017e-2,
  -3.6531572744216915527e-2, 1.62858201153657823623e-2,
];

function atanKernel(x: number): number {
  const z = x * x;
  let sum = 0;
  for (let i = ATAN_COEFFICIENTS.length - 1; i >= 0; i--) {
    sum = z * (ATAN_COEFFICIENTS[i] + sum);
  }
  return x - x * sum;
}

/** Arc tangent for x >= 0 */
function atanPositive(x: number): number {
  if (x < 0.4375) return atanKernel(x);
  if (x < 0.6875) return 0.46364760900080609352 + atanKernel((2 * x - 1) / (2 + x));
  if (x < 1.1875) return 0.785398163397448279 + atanKernel((x - 1) / (x + 1));
  if (x < 2.4375) return 0.98279372324732905408 + atanKernel((x - 1.5) / (1 + 1.5 * x));
  return Math.PI / 2 + atanKernel(-1 / x);
}

/** Math.atan2 with the same guarantee as deterministicSin. */
export function deterministicAtan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const angle = x === 0 ? Math.PI / 2 : atanPositive(Math.abs(y / x));
  const upper = x < 0 ? Math.PI - angle : angle;
  return y < 0 ? -upper : upper;
}

/**
 * Math.pow with the same guarantee as deterministicSin. The exponent is
 * rounded to the nearest 1/16, which covers every curve the simulation uses.
 */
export function deterministicPow(base: number, exponent: number): number {
  if (exponent < 0) return 1 / deterministicPow(base, -exponent);
  const sixteenths = Math.round(exponent * 16);
  let whole = sixteenths >> 4;
  let result = 1;
  for (let factor = base; whole > 0; whole >>= 1, factor *= factor) {
    if (whole & 1) result *= factor;
  }
  for (let bit = 8, root = Math.sqrt(base); bit > 0; bit >>= 1, root = Math.sqrt(root)) {
    if (sixteenths & bit) result *= root;
  }
  return result;
}

/**
 * Deterministic distance calculation using quantized positions
 * Uses integer sqrt instead of Math.sqrt for cross-platform determinism.
 *
 * This function and related deterministic math utilities are integrated into
 * all multiplayer-critical game systems (CombatSystem, ProjectileSystem,
 * PathfindingSystem, MovementOrchestrator, FlockingBehavior, etc.) to prevent
 * desync caused by floating-point differences across CPUs/browsers.
 */
export function deterministicDistance(x1: number, y1: number, x2: number, y2: number): number {
  // Quantize inputs
  const qx1 = quantize(x1, QUANT_POSITION);
  const qy1 = quantize(y1, QUANT_POSITION);
  const qx2 = quantize(x2, QUANT_POSITION);
  const qy2 = quantize(y2, QUANT_POSITION);

  // Calculate squared distance in quantized space
  const dx = qx2 - qx1;
  const dy = qy2 - qy1;
  const distSq = dx * dx + dy * dy;

  // Use deterministic integer square root, then convert back
  const dist = integerSqrt(distSq);
  return dist / QUANT_POSITION;
}

/**
 * Deterministic squared distance (avoids sqrt entirely)
 */
export function deterministicDistanceSquared(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const qx1 = quantize(x1, QUANT_POSITION);
  const qy1 = quantize(y1, QUANT_POSITION);
  const qx2 = quantize(x2, QUANT_POSITION);
  const qy2 = quantize(y2, QUANT_POSITION);

  const dx = qx2 - qx1;
  const dy = qy2 - qy1;

  // Return in original units squared
  return (dx * dx + dy * dy) / (QUANT_POSITION * QUANT_POSITION);
}

/**
 * Deterministic damage calculation
 */
export function deterministicDamage(baseDamage: number, multiplier: number, armor: number): number {
  // Quantize all inputs
  const qDamage = quantizeDamage(baseDamage);
  const qMultiplier = quantize(multiplier, QUANT_DAMAGE);
  const qArmor = quantizeDamage(armor);

  // Calculate in quantized space
  // damage = baseDamage * multiplier - armor
  const scaledDamage = Math.floor((qDamage * qMultiplier) / QUANT_DAMAGE);
  const finalDamage = Math.max(QUANT_DAMAGE, scaledDamage - qArmor); // Min 1 damage

  return dequantizeDamage(finalDamage);
}

/**
 * Deterministic normalization of a 2D vector
 * Uses integerSqrt for cross-platform determinism
 */
export function deterministicNormalize(x: number, y: number): { x: number; y: number } {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);

  const magSq = qx * qx + qy * qy;
  if (magSq === 0) return { x: 0, y: 0 };

  const mag = integerSqrt(magSq);
  if (mag === 0) return { x: 0, y: 0 };

  return {
    x: qx / mag,
    y: qy / mag,
  };
}

// =============================================================================
// Deterministic Magnitude Functions for Multiplayer
// =============================================================================

/**
 * Deterministic 2D vector magnitude
 * Uses quantization + integer sqrt for cross-platform determinism.
 *
 * @param x - X component of vector
 * @param y - Y component of vector
 * @returns Deterministic magnitude value
 */
export function deterministicMagnitude(x: number, y: number): number {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);

  const magSq = qx * qx + qy * qy;
  if (magSq === 0) return 0;

  const mag = integerSqrt(magSq);
  return mag / QUANT_POSITION;
}

/**
 * Deterministic 2D vector magnitude squared
 * Avoids sqrt entirely - use when comparing against thresholds.
 *
 * @param x - X component of vector
 * @param y - Y component of vector
 * @returns Deterministic magnitude squared value
 */
export function deterministicMagnitudeSquared(x: number, y: number): number {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);

  return (qx * qx + qy * qy) / (QUANT_POSITION * QUANT_POSITION);
}

/**
 * Deterministic 3D vector magnitude
 * Uses quantization + integer sqrt for cross-platform determinism.
 *
 * @param x - X component of vector
 * @param y - Y component of vector
 * @param z - Z component of vector
 * @returns Deterministic magnitude value
 */
export function deterministicMagnitude3D(x: number, y: number, z: number): number {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);
  const qz = quantize(z, QUANT_POSITION);

  const magSq = qx * qx + qy * qy + qz * qz;
  if (magSq === 0) return 0;

  const mag = integerSqrt(magSq);
  return mag / QUANT_POSITION;
}

/**
 * Deterministic 3D vector magnitude squared
 * Avoids sqrt entirely - use when comparing against thresholds.
 *
 * @param x - X component of vector
 * @param y - Y component of vector
 * @param z - Z component of vector
 * @returns Deterministic magnitude squared value
 */
export function deterministicMagnitude3DSquared(x: number, y: number, z: number): number {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);
  const qz = quantize(z, QUANT_POSITION);

  return (qx * qx + qy * qy + qz * qz) / (QUANT_POSITION * QUANT_POSITION);
}

/**
 * Deterministic square root for general use
 * Uses quantization + integer sqrt for cross-platform determinism.
 * Suitable for physics calculations like sqrt(2 * decel * dist).
 *
 * @param value - Non-negative value to take sqrt of
 * @returns Deterministic square root
 */
export function deterministicSqrt(value: number): number {
  if (value <= 0) return 0;

  // Quantize to fixed precision
  const qValue = quantize(value, QUANT_POSITION);
  if (qValue <= 0) return 0;

  // Scale up for precision, compute sqrt, scale back down
  // We use a higher precision scale for the input to preserve accuracy
  const scaledValue = qValue * QUANT_POSITION;
  const sqrtScaled = integerSqrt(scaledValue);

  return sqrtScaled / QUANT_POSITION;
}

/**
 * Deterministic 2D normalization with separate output
 * Returns both the normalized vector and the original magnitude.
 * More efficient when you need both values.
 *
 * @param x - X component of vector
 * @param y - Y component of vector
 * @returns Object with normalized components (nx, ny) and magnitude
 */
export function deterministicNormalizeWithMagnitude(
  x: number,
  y: number
): { nx: number; ny: number; magnitude: number } {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);

  const magSq = qx * qx + qy * qy;
  if (magSq === 0) return { nx: 0, ny: 0, magnitude: 0 };

  const magInt = integerSqrt(magSq);
  if (magInt === 0) return { nx: 0, ny: 0, magnitude: 0 };

  return {
    nx: qx / magInt,
    ny: qy / magInt,
    magnitude: magInt / QUANT_POSITION,
  };
}

/**
 * Deterministic 3D normalization with separate output
 * Returns both the normalized vector and the original magnitude.
 *
 * @param x - X component of vector
 * @param y - Y component of vector
 * @param z - Z component of vector
 * @returns Object with normalized components (nx, ny, nz) and magnitude
 */
export function deterministicNormalize3DWithMagnitude(
  x: number,
  y: number,
  z: number
): { nx: number; ny: number; nz: number; magnitude: number } {
  const qx = quantize(x, QUANT_POSITION);
  const qy = quantize(y, QUANT_POSITION);
  const qz = quantize(z, QUANT_POSITION);

  const magSq = qx * qx + qy * qy + qz * qz;
  if (magSq === 0) return { nx: 0, ny: 0, nz: 0, magnitude: 0 };

  const magInt = integerSqrt(magSq);
  if (magInt === 0) return { nx: 0, ny: 0, nz: 0, magnitude: 0 };

  return {
    nx: qx / magInt,
    ny: qy / magInt,
    nz: qz / magInt,
    magnitude: magInt / QUANT_POSITION,
  };
}

/**
 * Distance from a point to the edge of an axis-aligned rectangle, 0 inside it.
 * Measured per axis, so every point along a border of even width is equally far,
 * corners included.
 */
export function distanceToFootprint(
  x: number,
  y: number,
  centerX: number,
  centerY: number,
  width: number,
  height: number
): number {
  return Math.max(0, Math.abs(x - centerX) - width / 2, Math.abs(y - centerY) - height / 2);
}
