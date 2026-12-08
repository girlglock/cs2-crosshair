import { type CrosshairSettings, Outline, type Rgba, Style, roundEven, roundf } from "./settings.ts";

export const PrimType = {
    Rect: 0,
    Ring: 1,
    QuadRing: 2,
} as const;

export type PrimType = (typeof PrimType)[keyof typeof PrimType];

export interface Prim {
    type: PrimType;

    //rect: x0 y0 x1 y1
    //ring: center x y, radius, width
    params: [number, number, number, number];

    //quad ring: ang width
    angle: number;

    outlineExt: [number, number];
    fill: Rgba;
    outline: Rgba;
}

export interface FrameState {
    width: number;
    height: number;

    //always 90 tbh
    fov: number;

    //pawn m_flInterpolatedInaccuracy
    inaccuracy: number;

    //weapon m_fAccuracyPenalty
    accuracyPenalty: number;

    spread: number;

    preview: boolean;
    dynamicPreview: boolean;
    time: number;

    //style 5
    shotFeedback: number;

    //style 2 m_fFlags / player velo
    onGround: boolean;
    ducking: boolean;
    speed: number;

    viewWidth?: number;
    viewHeight?: number;

    centerX?: number;
    centerY?: number;
}

const TRANSPARENT: Rgba = { r: 0, g: 0, b: 0, a: 0 };

const withAlpha = (color: Rgba, alpha: number): Rgba => ({ r: color.r, g: color.g, b: color.b, a: alpha & 0xff });

function splitThickness(thickness: number): { low: number; high: number; even: boolean } {
    const total = Math.max(1, roundEven(thickness));
    const low = Math.trunc((total + 1) / 2);
    const high = total - low;

    return { low, high, even: low === high };
}

function outlineExtent(outline: Outline): [number, number] {
    if (outline === Outline.Full) {
        return [1, 1];
    }

    if (outline === Outline.Half) {
        return [1, 0];
    }

    return [0, 0];
}

class Builder {
    readonly prims: Prim[] = [];
    centerX = 0;
    centerY = 0;

    readonly settings: CrosshairSettings;

    constructor(settings: CrosshairSettings) {
        this.settings = settings;
    }

    get outlineColor(): Rgba {
        return this.settings.outline === Outline.None ? TRANSPARENT : this.settings.outlineColor;
    }

    get ext(): [number, number] {
        return outlineExtent(this.settings.outline);
    }

    push(prim: Prim): void {
        //64 primitives
        if (this.prims.length < 64) {
            this.prims.push(prim);
        }
    }

    rect(x0: number, y0: number, x1: number, y1: number, fill: Rgba, outline: Rgba): void {
        this.push({
            type: PrimType.Rect,
            params: [x0, y0, x1 - 1, y1 - 1],
            angle: 0,
            outlineExt: this.ext,
            fill,
            outline,
        });
    }

    ring(x: number, y: number, radius: number, width: number, fill: Rgba, outline: Rgba): void {
        this.push({
            type: PrimType.Ring,
            params: [x - 0.5, y - 0.5, radius, width],
            angle: 0,
            outlineExt: this.ext,
            fill,
            outline,
        });
    }

    quadRing(x: number, y: number, radius: number, width: number, degrees: number, fill: Rgba, outline: Rgba): void {
        this.push({
            type: PrimType.QuadRing,
            params: [x - 0.5, y - 0.5, radius, width],
            angle: Math.fround(degrees * Math.fround(0.017453292)),
            outlineExt: this.ext,
            fill,
            outline,
        });
    }

    cross(tStyle: boolean, gap: number, length: number, thickness: number, fill: Rgba, outline: Rgba): void {
        if (length <= 0 || thickness <= 0) {
            return;
        }

        const offset = Math.max(0, gap);
        const { low, high, even } = splitThickness(thickness);
        const parity = even ? 0 : -1;
        const cx = this.centerX;
        const cy = this.centerY;

        const left = Math.floor(cx - offset);
        const right = Math.ceil(cx + offset) + parity;

        this.rect(left - length, cy - low, left, cy + high, fill, outline);
        this.rect(right, cy - low, right + length, cy + high, fill, outline);

        const top = Math.floor(cy - offset - length);
        const bottom = Math.ceil(cy + offset) + parity;

        if (!tStyle) {
            this.rect(cx - low, top, cx + high, top + length, fill, outline);
        }

        this.rect(cx - low, bottom, cx + high, bottom + length, fill, outline);
    }

    dot(thickness: number, fill: Rgba, outline: Rgba): void {
        if (thickness <= 0) {
            return;
        }

        const { low, high } = splitThickness(thickness);

        this.rect(this.centerX - low, this.centerY - low, this.centerX + high, this.centerY + high, fill, outline);
    }

    circle(gap: number, thickness: number, fill: Rgba, outline: Rgba): void {
        if (gap < 0 || thickness <= 0) {
            return;
        }

        const { even } = splitThickness(thickness);
        const offset = even ? 0 : 0.5;
        const width = Math.max(1, thickness - 1);

        this.ring(this.centerX - offset, this.centerY - offset, gap + thickness, width, fill, outline);
    }
}

function softLimit(value: number, knee: number, limit: number): number {
    if (value <= knee) {
        return value;
    }

    return limit - Math.exp(-(1 / (limit - knee)) * (value - knee)) * (limit - knee);
}

export function spreadToPixels(angle: number, height: number, fov: number): number {
    const tanHalf = Math.tan((fov * Math.PI) / 360);

    return roundf((angle * height) / (1.5 * tanHalf));
}

function scaleAlpha(color: Rgba, factor: number): Rgba {
    return withAlpha(color, roundf(color.a * factor));
}

export function buildCrosshair(settings: CrosshairSettings, frame: FrameState): Prim[] {
    const builder = new Builder(settings);

    //view center.. cs2 floors width*0.5 + viewport orig and then truncates
    builder.centerX = frame.centerX ?? Math.trunc(Math.floor((frame.viewWidth ?? frame.width) * 0.5));
    builder.centerY = frame.centerY ?? Math.trunc(Math.floor((frame.viewHeight ?? frame.height) * 0.5));

    let inaccuracy = frame.inaccuracy;
    let penalty = frame.accuracyPenalty;
    let spread = frame.spread;

    if (frame.preview) {
        inaccuracy = 0;
        penalty = 0;
        spread = 0;
    }

    let spreadPixels = 0;
    let basePixels = 0;
    let dynamicGap = 0;
    let alphaMod = 1;

    if (settings.style < 2 || settings.style === Style.DynamicQuad) {
        let total = spread + inaccuracy;

        if (frame.preview && frame.dynamicPreview) {
            total = Math.abs(Math.sin(frame.time)) * 0.1;
        }

        spreadPixels = spreadToPixels(total, frame.height, frame.fov);

        if (settings.style === Style.DynamicQuad) {
            basePixels = spreadToPixels(spread + penalty, frame.height, frame.fov);
        }

        //"the additional distance the dynamic elements are allowed to spread out to from the baseline"
        const limit = settings.spreadLimit + 64;
        const minimum = settings.dot ? settings.thickness : 0;

        dynamicGap = Math.trunc(Math.max(Math.min(softLimit(spreadPixels, limit * 0.75, limit), limit), minimum));

        const base = spread + penalty;

        if (base === 0.25) {
            alphaMod = total - 0.25 < 0 ? 1 : 0.2;
        } else {
            const t = Math.min(1, Math.max(0, (total - base) / (0.25 - base)));

            alphaMod = 1 - t * 0.8;
        }
    }

    const outline = builder.outlineColor;

    if (settings.dot) {
        builder.dot(settings.thickness, settings.color, outline);
    }

    switch (settings.style) {
        case Style.DynamicCross: {
            builder.cross(
                settings.tStyle,
                dynamicGap,
                settings.length,
                settings.thickness,
                scaleAlpha(settings.color, alphaMod),
                scaleAlpha(outline, alphaMod),
            );

            break;
        }

        case Style.DynamicCircle: {
            builder.circle(dynamicGap, settings.thickness, scaleAlpha(settings.color, alphaMod), scaleAlpha(outline, alphaMod));

            break;
        }

        case Style.DynamicCrossClassic: {
            classicCross(builder, settings, frame);

            break;
        }

        case Style.StaticCircle: {
            builder.circle(Math.max(1, settings.gap), settings.thickness, settings.color, outline);

            break;
        }

        case Style.StaticCross: {
            builder.cross(settings.tStyle, Math.max(0, settings.gap), settings.length, settings.thickness, settings.color, outline);

            break;
        }

        case Style.LegacyShotFeedback: {
            const gap = roundf(Math.max(0, settings.gap) + (frame.height * frame.shotFeedback) / 1200);

            builder.cross(settings.tStyle, gap, settings.length, settings.thickness, settings.color, outline);

            break;
        }

        case Style.DotOnly: {
            //cl_crosshairdot is ALWAYS very top
            if (!settings.dot) {
                builder.dot(settings.thickness, settings.color, outline);
            }

            break;
        }

        case Style.DynamicQuad: {
            dynamicQuad(builder, settings, spreadPixels, basePixels, dynamicGap, alphaMod, inaccuracy, penalty);

            break;
        }

        case Style.StaticSquare: {
            staticSquare(builder, settings);

            break;
        }

        case Style.StaticQuad: {
            staticQuad(builder, settings);

            break;
        }
    }

    return builder.prims;
}

function classicCross(builder: Builder, settings: CrosshairSettings, frame: FrameState): void {
    let extra = frame.preview ? 0 : frame.spread;

    if (frame.preview) {
        extra = frame.dynamicPreview ? Math.max(0, Math.sin(frame.time) * 0.15) : 0;
    }

    const inaccuracy = frame.preview ? 0 : frame.inaccuracy;
    const tanHalf = Math.tan(frame.fov * 0.017453292 * 0.5);
    const spreadDistance = ((inaccuracy + extra) * 320) / tanHalf;
    const cappedDistance = Math.min(spreadDistance, settings.splitDist);
    const spreadPixels = roundf((frame.height / 480) * spreadDistance);
    const cappedPixels = roundf((frame.height / 480) * cappedDistance);

    let innerGap: number;
    let outerGap: number;

    if (spreadPixels > 0) {
        innerGap = settings.gap + cappedPixels;
        outerGap = settings.gap + spreadPixels;
    } else {
        let base = 4;

        if (!frame.preview) {
            if (!frame.onGround) {
                base = 8;
            } else if (frame.ducking) {
                base = 2;
            } else if (frame.speed > 100) {
                base = 6;
            }
        }

        innerGap = settings.gap;
        outerGap = Math.trunc(settings.gap + base - 4);
    }

    innerGap = Math.max(0, innerGap);

    const outline = builder.outlineColor;

    if (spreadDistance > settings.splitDist) {
        const innerLength = Math.ceil((1 - settings.splitRatio) * settings.length);
        const outerLength = Math.floor(settings.length * settings.splitRatio);

        builder.cross(
            settings.tStyle,
            innerLength + outerGap,
            outerLength,
            settings.thickness,
            withAlpha(settings.color, Math.trunc(settings.color.a * settings.outerSplitAlpha)),
            withAlpha(outline, Math.trunc(outline.a * settings.outerSplitAlpha)),
        );

        builder.cross(
            settings.tStyle,
            innerGap,
            innerLength,
            settings.thickness,
            withAlpha(settings.color, Math.trunc(settings.color.a * settings.innerSplitAlpha)),
            withAlpha(outline, Math.trunc(outline.a * settings.innerSplitAlpha)),
        );

        return;
    }

    builder.cross(settings.tStyle, outerGap, settings.length, settings.thickness, settings.color, outline);
}

function dynamicQuad(
    builder: Builder,
    settings: CrosshairSettings,
    spreadPixels: number,
    basePixels: number,
    dynamicGap: number,
    alphaMod: number,
    inaccuracy: number,
    penalty: number,
): void {
    const outline = builder.outlineColor;
    const fill = scaleAlpha(settings.color, alphaMod);
    const outlineFaded = scaleAlpha(outline, alphaMod);

    if (spreadPixels > 0) {
        const thickness = settings.thickness;
        const fullRing = spreadPixels < 100 && spreadPixels <= basePixels + 10;
        const { even } = splitThickness(thickness);
        const offset = thickness < 1 || even ? 0 : 0.5;
        const cx = builder.centerX - offset;
        const cy = builder.centerY - offset;

        if (fullRing) {
            const width = Math.max(1, thickness - 1);

            builder.ring(cx, cy, width + dynamicGap, width, fill, outlineFaded);
        } else {
            let degrees: number;

            if (penalty === 0.2) {
                degrees = inaccuracy - 0.2 < 0 ? 45 : 5;
            } else {
                const t = Math.min(1, Math.max(0, (inaccuracy - penalty) / (0.2 - penalty)));

                degrees = 45 - t * 40;
            }

            builder.quadRing(cx, cy, thickness + dynamicGap, thickness, degrees, fill, outlineFaded);
        }
    }

    builder.cross(settings.tStyle, Math.max(0, settings.gap), settings.length, settings.thickness, settings.color, outline);
}

function staticSquare(builder: Builder, settings: CrosshairSettings): void {
    const thickness = settings.thickness;

    if (thickness <= 0) {
        return;
    }

    const { even } = splitThickness(thickness);
    const shift = settings.dot && !even ? -1 : 0;
    const gap = Math.max(0, settings.gap);
    const outline = builder.outlineColor;

    const x0 = Math.floor(builder.centerX - gap - thickness + shift);
    const x1 = Math.floor(builder.centerX + gap);
    const y0 = Math.floor(builder.centerY - gap - thickness + shift);
    const y1 = Math.floor(builder.centerY + gap);

    builder.rect(x0, y0, x1, y0 + thickness, settings.color, outline);
    builder.rect(x0, y1, x1, y1 + thickness, settings.color, outline);
    builder.rect(x0, y0, x0 + thickness, y1 + thickness, settings.color, outline);
    builder.rect(x1, y0, x1 + thickness, y1 + thickness, settings.color, outline);
}

function staticQuad(builder: Builder, settings: CrosshairSettings): void {
    const thickness = settings.thickness;
    const { even } = splitThickness(thickness);
    const offset = thickness >= 1 && !even ? 0.5 : 0;
    const degrees = Math.fround(Math.min(1, Math.max(0, settings.splitRatio)) * 90);
    const radius = Math.max(1, settings.gap) + thickness;

    builder.quadRing(
        builder.centerX - offset,
        builder.centerY - offset,
        radius,
        thickness,
        degrees,
        settings.color,
        builder.outlineColor,
    );
}
