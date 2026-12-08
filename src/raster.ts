//csgo_crosshair.vfx shader

import { type Prim, PrimType } from "./builder.ts";
import { type Rgba } from "./settings.ts";

const HALF_PI = 1.5707963705062866;
const PI = 3.1415927410125732;
const QUARTER_PI = 0.7853981852531433;
const TWO_OVER_PI = 0.6366197466850281;

export function srgbToLinear(channel: number): number {
    const value = Math.min(1, Math.max(0, channel / 255));

    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(value: number): number {
    const clamped = Math.min(1, Math.max(0, value));
    const encoded = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;

    return Math.round(encoded * 255);
}

const SRGB_TO_LINEAR = new Float32Array(256);

for (let i = 0; i < 256; i++) {
    SRGB_TO_LINEAR[i] = srgbToLinear(i);
}

const LINEAR_STEPS = 4096;
const LINEAR_TO_SRGB = new Uint8Array(LINEAR_STEPS + 1);

for (let i = 0; i <= LINEAR_STEPS; i++) {
    LINEAR_TO_SRGB[i] = linearToSrgb(i / LINEAR_STEPS);
}

function encode(value: number): number {
    if (value <= 0) {
        return 0;
    }

    if (value >= 1) {
        return 255;
    }

    if (value < 0.01) {
        return linearToSrgb(value);
    }

    return LINEAR_TO_SRGB[Math.round(value * LINEAR_STEPS)];
}

//hlsl
function smoothstep(edge0: number, edge1: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));

    return t * t * (3 - 2 * t);
}

interface GpuPrim {
    type: PrimType;
    x: number;
    y: number;
    z: number;
    w: number;
    angle: number;
    extLow: number;
    extHigh: number;
    fillR: number;
    fillG: number;
    fillB: number;
    fillA: number;
    outR: number;
    outG: number;
    outB: number;
    outA: number;
}

function toGpu(prim: Prim): GpuPrim {
    const color = (rgba: Rgba) => [SRGB_TO_LINEAR[rgba.r], SRGB_TO_LINEAR[rgba.g], SRGB_TO_LINEAR[rgba.b], rgba.a / 255];
    const fill = color(prim.fill);
    const outline = color(prim.outline);

    return {
        type: prim.type,
        x: prim.params[0],
        y: prim.params[1],
        z: prim.params[2],
        w: prim.params[3],
        angle: prim.angle,
        extLow: prim.outlineExt[0],
        extHigh: prim.outlineExt[1],
        fillR: fill[0],
        fillG: fill[1],
        fillB: fill[2],
        fillA: fill[3],
        outR: outline[0],
        outG: outline[1],
        outB: outline[2],
        outA: outline[3],
    };
}

export interface Bounds {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}

export function primBounds(prim: Prim): Bounds {
    if (prim.type === PrimType.Rect) {
        const ext = Math.max(prim.outlineExt[0], prim.outlineExt[1]);

        return {
            x0: Math.floor(prim.params[0]) - ext - 1,
            y0: Math.floor(prim.params[1]) - ext - 1,
            x1: Math.ceil(prim.params[2]) + ext + 1,
            y1: Math.ceil(prim.params[3]) + ext + 1,
        };
    }

    const reach = Math.ceil(prim.params[2]) + 3;

    return {
        x0: Math.floor(prim.params[0]) - reach,
        y0: Math.floor(prim.params[1]) - reach,
        x1: Math.ceil(prim.params[0]) + reach,
        y1: Math.ceil(prim.params[1]) + reach,
    };
}

export function unionBounds(prims: Prim[], width: number, height: number): Bounds | null {
    if (prims.length === 0) {
        return null;
    }

    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;

    for (const prim of prims) {
        const bounds = primBounds(prim);

        x0 = Math.min(x0, bounds.x0);
        y0 = Math.min(y0, bounds.y0);
        x1 = Math.max(x1, bounds.x1);
        y1 = Math.max(y1, bounds.y1);
    }

    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(width - 1, x1);
    y1 = Math.min(height - 1, y1);

    if (x1 < x0 || y1 < y0) {
        return null;
    }

    return { x0, y0, x1, y1 };
}

function coverage(prim: GpuPrim, px: number, py: number, out: Float64Array): void {
    if (prim.type === PrimType.Ring || prim.type === PrimType.QuadRing) {
        const dx = px - prim.x;
        const dy = py - prim.y;
        const angle = Math.atan2(dx, -dy);
        const inner = prim.z - prim.w;
        const dist = Math.sqrt(dx * dx + dy * dy);

        const side = Math.max(smoothstep(0, HALF_PI, angle), smoothstep(-HALF_PI, -PI, angle));
        const lerpLow = prim.extLow + (prim.extHigh - prim.extLow) * side;
        const lerpHigh = prim.extHigh + (prim.extLow - prim.extHigh) * side;
        const outlineOuter = prim.z + lerpLow;
        const outlineInner = inner - lerpHigh;

        let outline = smoothstep(outlineOuter + 0.5, outlineOuter - 0.5, dist) * smoothstep(outlineInner - 0.5, outlineInner + 0.5, dist);
        let fill = smoothstep(prim.z + 0.5, prim.z - 0.5, dist) * smoothstep(inner - 0.5, inner + 0.5, dist);

        if (prim.type === PrimType.QuadRing) {
            const fromDiagonal = Math.abs(angle - Math.floor(angle * TWO_OVER_PI) * HALF_PI - QUARTER_PI);
            const radius = Math.max(dist, 1);
            const halfAngle = 0.5 * prim.angle;
            const halfPixel = 0.5 / radius;

            outline *= smoothstep(halfAngle + (lerpLow + 0.5) / radius, halfAngle + (lerpLow - 0.5) / radius, fromDiagonal);
            fill *= smoothstep(halfAngle + halfPixel, halfAngle - halfPixel, fromDiagonal);
        }

        out[0] = outline;
        out[1] = fill;

        return;
    }

    const insideOutline = px >= prim.x - prim.extLow && py >= prim.y - prim.extLow && px <= prim.z + prim.extHigh && py <= prim.w + prim.extHigh;
    const insideFill = px >= prim.x && py >= prim.y && px <= prim.z && py <= prim.w;

    out[0] = insideOutline ? 1 : 0;
    out[1] = insideFill ? 1 : 0;
}

export class Rasterizer {
    width = 0;
    height = 0;

    private background = new Float32Array(0);
    private backgroundBytes: Uint8ClampedArray = new Uint8ClampedArray(0);

    setBackground(width: number, height: number, rgba: Uint8ClampedArray): void {
        this.width = width;
        this.height = height;
        this.backgroundBytes = rgba;
        this.background = new Float32Array(width * height * 3);

        for (let i = 0, j = 0; i < width * height * 4; i += 4, j += 3) {
            this.background[j] = SRGB_TO_LINEAR[rgba[i]];
            this.background[j + 1] = SRGB_TO_LINEAR[rgba[i + 1]];
            this.background[j + 2] = SRGB_TO_LINEAR[rgba[i + 2]];
        }
    }

    get backgroundData(): Uint8ClampedArray {
        return this.backgroundBytes;
    }

    render(prims: Prim[], bounds: Bounds): ImageData {
        const regionWidth = bounds.x1 - bounds.x0 + 1;
        const regionHeight = bounds.y1 - bounds.y0 + 1;
        const image = new ImageData(regionWidth, regionHeight);
        const data = image.data;
        const gpu = prims.map(toGpu);
        const cov = new Float64Array(2);
        const src = new Float64Array(4);

        for (let row = 0; row < regionHeight; row++) {
            const py = bounds.y0 + row;

            for (let col = 0; col < regionWidth; col++) {
                const px = bounds.x0 + col;

                shade(gpu, px, py, cov, src);

                const alpha = src[3];
                const bgIdx = (py * this.width + px) * 3;
                const dstIdx = (row * regionWidth + col) * 4;

                data[dstIdx] = encode(src[0] + this.background[bgIdx] * (1 - alpha));
                data[dstIdx + 1] = encode(src[1] + this.background[bgIdx + 1] * (1 - alpha));
                data[dstIdx + 2] = encode(src[2] + this.background[bgIdx + 2] * (1 - alpha));
                data[dstIdx + 3] = 255;
            }
        }

        return image;
    }

    renderTransparent(prims: Prim[], bounds: Bounds): ImageData {
        const regionWidth = bounds.x1 - bounds.x0 + 1;
        const regionHeight = bounds.y1 - bounds.y0 + 1;
        const image = new ImageData(regionWidth, regionHeight);
        const data = image.data;
        const gpu = prims.map(toGpu);
        const cov = new Float64Array(2);
        const src = new Float64Array(4);

        for (let row = 0; row < regionHeight; row++) {
            for (let col = 0; col < regionWidth; col++) {
                shade(gpu, bounds.x0 + col, bounds.y0 + row, cov, src);

                const alpha = src[3];
                const dstIdx = (row * regionWidth + col) * 4;

                if (alpha <= 0) {
                    continue;
                }

                data[dstIdx] = encode(src[0] / alpha);
                data[dstIdx + 1] = encode(src[1] / alpha);
                data[dstIdx + 2] = encode(src[2] / alpha);
                data[dstIdx + 3] = Math.round(Math.min(1, alpha) * 255);
            }
        }

        return image;
    }
}

// premulted linear rgb and alpha
function shade(gpu: GpuPrim[], px: number, py: number, cov: Float64Array, src: Float64Array): void {
    let fillR = 0;
    let fillG = 0;
    let fillB = 0;
    let fillA = 0;
    let outR = 0;
    let outG = 0;
    let outB = 0;
    let outA = 0;

    for (const prim of gpu) {
        coverage(prim, px, py, cov);

        const fa = cov[1] * prim.fillA;

        if (fa >= fillA) {
            fillR = prim.fillR;
            fillG = prim.fillG;
            fillB = prim.fillB;
            fillA = fa;
        }

        const oa = cov[0] * prim.outA;

        if (oa >= outA) {
            outR = prim.outR;
            outG = prim.outG;
            outB = prim.outB;
            outA = oa;
        }
    }

    const outlineWeight = (1 - fillA) * outA;

    src[0] = outR * outlineWeight * (1 - fillA) + fillR * fillA;
    src[1] = outG * outlineWeight * (1 - fillA) + fillG * fillA;
    src[2] = outB * outlineWeight * (1 - fillA) + fillB * fillA;
    src[3] = outlineWeight + (1 - outlineWeight) * fillA;
}

