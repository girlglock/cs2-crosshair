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
    [Style.LegacyShotFeedback]: "Dynamic Cross (Legacy/Shot Feedback)",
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
