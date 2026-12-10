export interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
}

export const Style = {
    DynamicCross: 0,
    DynamicCircle: 1,
    DynamicCrossClassic: 2,
    StaticCircle: 3,
    StaticCross: 4,
    LegacyShotFeedback: 5,
    DotOnly: 6,
    DynamicQuad: 7,
    StaticSquare: 8,
    StaticQuad: 9,
} as const;

export type Style = (typeof Style)[keyof typeof Style];

export const STYLE_NAMES: Record<Style, string> = {
    [Style.DynamicCross]: "Dynamic Cross",
    [Style.DynamicCircle]: "Dynamic Circle",
    [Style.DynamicCrossClassic]: "Dynamic Cross (Classic)",
    [Style.StaticCircle]: "Static Circle",
    [Style.StaticCross]: "Static Cross",
    [Style.LegacyShotFeedback]: "Dynamic Cross (Legacy)",
    [Style.DotOnly]: "Dot Only",
    [Style.DynamicQuad]: "Dynamic Quadrant",
    [Style.StaticSquare]: "Static Square",
    [Style.StaticQuad]: "Static Quadrant",
};

export const Outline = {
    None: 0,
    Full: 1,
    Half: 2,
} as const;

export type Outline = (typeof Outline)[keyof typeof Outline];

export interface CrosshairSettings {
    screenHeight: number;       //cl_crosshair_screen_height
    style: Style;               //cl_crosshairstyle
    recoil: boolean;            //cl_crosshair_recoil
    outline: Outline;           //cl_crosshair_drawoutline
    dot: boolean;               //cl_crosshairdot
    tStyle: boolean;            //cl_crosshair_t
    gap: number;                //cl_crosshair_gap
    thickness: number;          //cl_crosshair_thickness
    length: number;             //cl_crosshair_length
    spreadLimit: number;        //cl_crosshair_dynamic_spread_limit
    color: Rgba;                //cl_crosshaircolor_r _g _b _a
    outlineColor: Rgba;         //cl_crosshairoutline_r _g _b _a
    splitDist: number;          //cl_crosshair_dynamic_splitdist
    innerSplitAlpha: number;    //cl_crosshair_dynamic_splitalpha_innermod
    outerSplitAlpha: number;    //cl_crosshair_dynamic_splitalpha_outermod
    splitRatio: number;         //cl_crosshair_dynamic_maxdist_splitratio
    ironsightUseColor: boolean; //cl_ironsight_usecrosshaircolor
    ironsightDotScale: number;  //cl_ironsight_dot_scale
}

export function defaultSettings(): CrosshairSettings {
    return {
        screenHeight: 1080,
        style: Style.DynamicQuad,
        recoil: true,
        outline: Outline.Full,
        dot: false,
        tStyle: false,
        gap: 4,
        thickness: 2,
        length: 8,
        spreadLimit: 255,
        color: { r: 0, g: 255, b: 0, a: 255 },
        outlineColor: { r: 0, g: 0, b: 0, a: 255 },
        splitDist: 3,
        innerSplitAlpha: 0,
        outerSplitAlpha: 1,
        splitRatio: 1,
        ironsightUseColor: false,
        ironsightDotScale: 1,
    };
}

const randomInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
const randomChance = (chance: number) => Math.random() < chance;
const randomStep = (min: number, max: number, step: number) => min + randomInt(0, Math.round((max - min) / step)) * step;

function randomColor(): Rgba {
    const hue = Math.random() * 6;
    const saturation = 0.6 + Math.random() * 0.4;
    const channel = (offset: number) => {
        const distance = Math.abs(((hue + offset) % 6) - 3);
        const ramp = Math.min(1, Math.max(0, distance - 1));

        return Math.round(255 * (1 - saturation * (1 - ramp)));
    };

    return { r: channel(0), g: channel(4), b: channel(2), a: randomChance(0.8) ? 255 : randomInt(180, 254) };
}

export function randomSettings(recoil: boolean): CrosshairSettings {
    const style = randomInt(0, 9) as Style;
    const outlineRoll = Math.random();

    return {
        ...defaultSettings(),
        style,
        recoil,
        outline: outlineRoll < 0.55 ? Outline.Full : outlineRoll < 0.65 ? Outline.Half : Outline.None,
        dot: randomChance(0.25),
        tStyle: randomChance(0.1),
        gap: style === Style.DynamicCrossClassic ? randomInt(-3, 3) : randomInt(0, 5),
        thickness: randomInt(1, 3),
        length: randomInt(2, 12),
        spreadLimit: randomInt(0, 160),
        color: randomColor(),
        outlineColor: randomChance(0.5) ? { r: 0, g: 0, b: 0, a: randomInt(160, 255) } : { ...randomColor(), a: randomInt(160, 255) },
        splitDist: randomInt(2, 10),
        innerSplitAlpha: randomStep(0, 1, 0.05),
        outerSplitAlpha: randomStep(0.3, 1, 0.05),
        splitRatio: randomStep(0.2, 0.8, 0.05),
    };
}

export function cloneSettings(settings: CrosshairSettings): CrosshairSettings {
    return {
        ...settings,
        color: { ...settings.color },
        outlineColor: { ...settings.outlineColor },
    };
}

export function roundf(value: number): number {
    const value32 = Math.fround(value);
    return value32 < 0 ? -Math.floor(-value32 + 0.5) : Math.floor(value32 + 0.5);
}

//cvtss2si
export function roundEven(value: number): number {
    const value32 = Math.fround(value);
    const floor = Math.floor(value32);
    const diff = value32 - floor;

    if (diff > 0.5) {
        return floor + 1;
    }

    if (diff < 0.5) {
        return floor;
    }

    return floor % 2 === 0 ? floor : floor + 1;
}

export function rescaleToScreen(settings: CrosshairSettings, screenHeight: number): CrosshairSettings {
    const out = cloneSettings(settings);

    if (out.screenHeight === screenHeight) {
        return out;
    }

    if (out.screenHeight <= 0) {
        out.screenHeight = screenHeight;

        return out;
    }

    const factor = Math.fround(screenHeight / out.screenHeight);

    const scalePositive = (value: number): number => {
        return value > 0 ? Math.max(1, roundf(value * factor)) : value;
    };

    if (out.gap > 0) {
        out.gap = Math.max(1, roundf(out.gap * factor));
    } else if (out.gap < 0) {
        out.gap = Math.min(-1, roundf(out.gap * factor));
    }

    out.length = scalePositive(out.length);
    out.thickness = scalePositive(out.thickness);
    out.spreadLimit = scalePositive(out.spreadLimit);
    out.splitDist = scalePositive(out.splitDist);
    out.screenHeight = screenHeight;

    return out;
}
