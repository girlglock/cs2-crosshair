import { type FrameState, type Prim, buildCrosshair } from "./builder.ts";
import { demoFrames, demoInput } from "./demo.ts";
import { encodeGif } from "./gif.ts";
import { type Bounds, Rasterizer, unionBounds } from "./raster.ts";
import { type CrosshairSettings, Outline, Style, cloneSettings, defaultSettings, randomSettings, rescaleToScreen } from "./settings.ts";
import { buildSaved } from "./saved.ts";
import { type Search, buildSearch } from "./search.ts";
import { decodeShareCode, encodeShareCode } from "./sharecode.ts";
import { type Control, colorRow, dropdownRow, element, openPopup, sectionTitle, separator, setOverlayRoot, sliderRow } from "./ui.ts";
import { WEAPONS, WeaponSim, weaponLabel } from "./weapons.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const ASSET_BASE = import.meta.env.BASE_URL + "assets/";
const MAPS = ["dust2", "nuke", "mirage", "ancient", "anubis", "cache", "inferno"];
const HEIGHTS: [number, string][] = [
    [720, "720p"],
    [768, "768p"],
    [864, "864p"],
    [900, "900p"],
    [960, "960p"],
    [1024, "1024p"],
    [1050, "1050p"],
    [1080, "1080p"],
    [1200, "1200p"],
    [1440, "1440p"],
    [1600, "1600p"],
    [2160, "2160p"],
];

const CUSTOM = -1;

type Aspect = "4:3" | "5:4" | "16:10" | "16:9";

const ASPECTS: [Aspect, number, string][] = [
    ["4:3", 4 / 3, "Normal 4:3"],
    ["5:4", 5 / 4, "Normal 5:4"],
    ["16:10", 16 / 10, "Widescreen 16:10"],
    ["16:9", 16 / 9, "Widescreen 16:9"],
];

const PRESET_ASPECT: Record<number, Aspect> = {
    768: "4:3",
    864: "4:3",
    960: "4:3",
    1024: "5:4",
    1050: "16:10",
    1200: "16:10",
};

type Scaling = "stretched" | "blackbars" | "native";

const SCALINGS: [Scaling, string][] = [
    ["stretched", "Stretched - 84% of pros"],
    ["blackbars", "Black Bars - 5% of pros"],
    ["native", "No Scaling"],
];

const MENU_WIDTH = 946 + 12;

const MIN_PREVIEW_WIDTH = 360;

//this is where the sphagetti starts from  now on
const REF_W = 2560;
const REF_H = 1440;

const MAGNIFIER_SOURCE = 48;
const STORAGE_KEY = "cs2-crosshair";

interface Stored {
    code?: string;
    height?: number;
    aspect?: Aspect;
    scaling?: Scaling;
    map?: number;
    weapon?: string;
    animate?: boolean;
    lockHeight?: boolean;
}

const stored: Stored = (() => {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Stored;
    } catch {
        return {};
    }
})();

const monitorWidth = Math.round(window.screen.width * (window.devicePixelRatio || 1));
const monitorHeight = Math.round(window.screen.height * (window.devicePixelRatio || 1));
const detectedHeight = monitorHeight;

const monitorAspect = (): Aspect => {
    const ratio = monitorWidth / monitorHeight;
    const closest = [...ASPECTS].sort((left, right) => Math.abs(left[1] - ratio) - Math.abs(right[1] - ratio));

    return closest[0][0];
};

//source is the crosshair as that was saved then shared, settings is what the cvars are at the emulated res
let source: CrosshairSettings = defaultSettings();
let settings: CrosshairSettings = defaultSettings();
let gameHeight = stored.height ?? detectedHeight;
let aspect: Aspect = stored.aspect ?? PRESET_ASPECT[gameHeight] ?? monitorAspect();
let scaling: Scaling = stored.scaling ?? "stretched";
let mapIndex = Math.min(MAPS.length - 1, Math.max(0, stored.map ?? 0));

let crouch = false;
let airborne = false;
let moveSpeed = 0;
let firingHeld = false;
let idleAnimation = stored.animate ?? true;
let heightLocked = stored.lockHeight ?? false;

const weaponSim = new WeaponSim(WEAPONS.find((weapon) => weapon.id === (stored.weapon ?? "weapon_ak47")) ?? WEAPONS[0]);

function save(): void {
    const data: Stored = {
        code: encodeShareCode(source),
        height: gameHeight,
        aspect,
        scaling,
        map: mapIndex,
        weapon: weaponSim.weapon.id,
        animate: idleAnimation,
        lockHeight: heightLocked,
    };

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch { }

    history.replaceState(null, "", "#" + (hashLookup ? hashLookup + (hashDate ? "?d=" + hashDate : "") : data.code));
    showCode();
    document.title = (hashLookup && playerName ? playerName + "'s crosshair" : "cs2-crosshair-viewer") + " - " + location.host;
}

const readHash = (): { text: string; date: string | null } => {
    let full = "";

    try {
        full = decodeURIComponent(location.hash.slice(1)).trim();
    } catch { }

    const [text, query = ""] = full.split("?");

    return { text: text.trim(), date: new URLSearchParams(query).get("d") };
};

const { text: initialHash, date: initialDate } = readHash();

let hashLookup: string | null = initialHash && !decodeShareCode(initialHash).ok ? initialHash : null;
let hashDate: string | null = hashLookup ? initialDate : null;
let fromCsgo = false;

for (const candidate of [initialHash, stored.code ?? ""]) {
    const result = candidate ? decodeShareCode(candidate, gameHeight) : null;

    if (result?.ok) {
        source = result.settings;
        fromCsgo = result.csgo;

        if (!heightLocked && source.screenHeight > 0 && source.screenHeight !== gameHeight) {
            gameHeight = source.screenHeight;
            aspect = PRESET_ASPECT[gameHeight] ?? aspect;
        }

        break;
    }
}

settings = rescaleToScreen(source, gameHeight);

const undoSnapshot = cloneSettings(source);

const mapImages = new Map<string, ImageBitmap>();

const mapUrl = (name: string) => ASSET_BASE + "maps/" + name + ".webp";

for (const name of MAPS) {
    const image = new Image();

    image.src = mapUrl(name);

    image.decode()
        .then(() => createImageBitmap(image))
        .then((bitmap) => {
            mapImages.set(name, bitmap);
            surface.backgroundDirty = true;
        })
        .catch(() => { });
}

function updateBackdrop(): void {
    $("backdrop").style.backgroundImage = "url(\"" + mapUrl(MAPS[mapIndex]) + "\")";
}

type BackgroundPainter = (ctx: OffscreenCanvasRenderingContext2D, width: number, height: number) => void;

class CrosshairSurface {
    readonly rasterizer: Rasterizer;
    width = 0;
    height = 0;
    backgroundDirty = true;

    private readonly paintBackground: BackgroundPainter;

    constructor(display: HTMLCanvasElement, paintBackground: BackgroundPainter) {
        this.rasterizer = new Rasterizer(display);
        this.paintBackground = paintBackground;
    }

    setSize(width: number, height: number): void {
        width = Math.max(1, Math.round(width));
        height = Math.max(1, Math.round(height));

        if (width === this.width && height === this.height) {
            return;
        }

        this.width = width;
        this.height = height;
        this.backgroundDirty = true;
    }

    private rebuildBackground(): void {
        const offscreen = new OffscreenCanvas(this.width, this.height);
        const ctx = offscreen.getContext("2d")!;

        this.paintBackground(ctx, this.width, this.height);
        this.rasterizer.setBackground(offscreen);
        this.backgroundDirty = false;
    }

    draw(prims: Prim[]): void {
        if (this.backgroundDirty) {
            this.rebuildBackground();
        }

        this.rasterizer.render(prims);
    }
}

const display = $<HTMLCanvasElement>("monitor");

const surface = new CrosshairSurface(display, (ctx, width, height) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);

    const image = mapImages.get(MAPS[mapIndex]);

    if (!image) {
        return;
    }

    const scale = Math.max(width / image.width, height / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;

    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
});

const gameWidth = () => Math.round(gameHeight * (ASPECTS.find(([key]) => key === aspect)?.[1] ?? 16 / 9));

let savedThumbnailsDirty = true;

function applyGameSize(): void {
    surface.setSize(gameWidth(), gameHeight);
    savedThumbnailsDirty = true;
}

interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

function framePlacement(): Rect {
    const width = surface.width;
    const height = surface.height;

    if (scaling === "stretched") {
        return { x: 0, y: 0, width: monitorWidth, height: monitorHeight };
    }

    if (scaling === "blackbars") {
        const scale = Math.min(monitorWidth / width, monitorHeight / height);
        const scaledWidth = Math.round(width * scale);
        const scaledHeight = Math.round(height * scale);

        return {
            x: Math.floor((monitorWidth - scaledWidth) / 2),
            y: Math.floor((monitorHeight - scaledHeight) / 2),
            width: scaledWidth,
            height: scaledHeight,
        };
    }

    return {
        x: Math.floor((monitorWidth - width) / 2),
        y: Math.floor((monitorHeight - height) / 2),
        width,
        height,
    };
}

const displayOffsetX = () => Math.floor(display.width / 2) - Math.floor(monitorWidth / 2);
const displayOffsetY = () => Math.floor(display.height / 2) - Math.floor(monitorHeight / 2);

function present(): void {
    const frame = framePlacement();

    surface.rasterizer.present({ x: displayOffsetX() + frame.x, y: displayOffsetY() + frame.y, width: frame.width, height: frame.height });
}

const menuColumn = $("menu-column");
const uiRoot = $("ui-root");
const overlayRoot = $("overlay-root");
const monitorColumn = $("monitor-column");

function applyLayout(): void {
    const dpr = window.devicePixelRatio || 1;
    const uiScale = Math.min(window.innerWidth / REF_W, window.innerHeight / REF_H);

    const menuScale = Math.max(0.3, Math.min(uiScale, (window.innerWidth - MIN_PREVIEW_WIDTH * uiScale) / MENU_WIDTH));

    const columnWidth = Math.round(MENU_WIDTH * menuScale * dpr) / dpr;

    document.documentElement.style.setProperty("--ui-scale", uiScale + "");
    menuColumn.style.width = columnWidth + "px";
    uiRoot.style.width = columnWidth / menuScale + "px";
    uiRoot.style.height = window.innerHeight / menuScale + "px";
    uiRoot.style.transform = "scale(" + menuScale + ")";
    overlayRoot.style.width = window.innerWidth / menuScale + "px";
    overlayRoot.style.height = window.innerHeight / menuScale + "px";
    overlayRoot.style.transform = "scale(" + menuScale + ")";
    setOverlayRoot(overlayRoot, menuScale, menuScale);
    updateBadge();
}

window.addEventListener("resize", applyLayout);

new ResizeObserver((entries) => {
    const entry = entries[0];
    const dpr = window.devicePixelRatio || 1;
    const exact = entry.devicePixelContentBoxSize?.[0];

    if (exact) {
        display.width = exact.inlineSize;
        display.height = exact.blockSize;
    } else {
        display.width = Math.round(entry.contentRect.width * dpr);
        display.height = Math.round(entry.contentRect.height * dpr);
    }

    updateBadge();
}).observe($("monitor"));

function updateBadge(): void {
    const frame = framePlacement();
    const scaleX = frame.width / surface.width;
    const scaleY = frame.height / surface.height;
    const modeName = scaling === "stretched" ? "stretched" : scaling === "blackbars" ? "black bars" : "no scaling";

    const lines = [surface.width + "x" + surface.height + " " + modeName + " on " + monitorWidth + "x" + monitorHeight];

    if (scaleX !== 1 || scaleY !== 1) {
        lines.push("Pixels scaled " + scaleX.toFixed(2) + "x" + (scaleX === scaleY ? "" : " by " + scaleY.toFixed(2) + "x"));
    }

    $("preview-badge").textContent = lines.join("\n");
}

const YES_NO: [boolean, string][] = [
    [true, "Yes"],
    [false, "No"],
];

const STYLE_OPTIONS: [number, string][] = [
    [Style.StaticCross, "Static Cross"],
    [Style.StaticCircle, "Static Circle"],
    [Style.StaticSquare, "Static Square"],
    [Style.DotOnly, "Dot Only"],
    [Style.StaticQuad, "Static Quadrant"],
    [Style.DynamicCross, "Dynamic Cross"],
    [Style.DynamicCircle, "Dynamic Circle"],
    [Style.DynamicCrossClassic, "Dynamic Cross (Classic)"],
    [Style.LegacyShotFeedback, "Dynamic Cross (Legacy)"],
    [Style.DynamicQuad, "Dynamic Quadrant"],
];

interface SettingsRow {
    control: Control;
    separator: HTMLElement;
    visible: (current: CrosshairSettings) => boolean;
}

const settingsRows: SettingsRow[] = [];

const always = () => true;

const forStyles = (...styles: number[]) => (current: CrosshairSettings) => styles.includes(current.style);

function addRow(container: HTMLElement, control: Control, visible: SettingsRow["visible"] = always): void {
    const line = separator();

    container.append(control.element, line);
    settingsRows.push({ control, separator: line, visible });
}

function edit<K extends keyof CrosshairSettings>(key: K) {
    return {
        get: () => settings[key],

        set: (value: CrosshairSettings[K]) => {
            settings[key] = value;
            source = cloneSettings(settings);
            hashLookup = null;
            hashDate = null;
            fromCsgo = false;
            onSettingsChanged();
        },
    };
}

type NumberKey = "thickness" | "length" | "gap" | "spreadLimit" | "splitDist" | "innerSplitAlpha" | "outerSplitAlpha" | "splitRatio" | "ironsightDotScale";

interface SliderRange {
    min: number;
    max: number;
    step?: number;
    precision?: number;
    hardMin?: number;
    hardMax?: number;
}

function numberSlider(title: string, key: NumberKey, range: SliderRange): Control {
    const binding = edit(key);

    return sliderRow({
        title,
        min: range.min,
        max: range.max,
        step: range.step ?? 1,
        precision: range.precision ?? 0,
        hardMin: range.hardMin,
        hardMax: range.hardMax,
        get: binding.get,
        set: binding.set,
    });
}

let search: Search | null = null;
let playerName = "";

function buildStyleSettings(): void {
    const container = $("style-settings");

    search = buildSearch(container, ASSET_BASE + "players.json", ASSET_BASE + "ui/search.svg", () => gameHeight, (next) => crosshairImage(false, rescaleToScreen(next, gameHeight)), (next, name, hash, csgo, date) => {
        playerName = name;
        replaceSettings(next, true, hash, csgo, date);
    });
    container.appendChild(sectionTitle("Style Settings"));

    addRow(container, dropdownRow("Style", STYLE_OPTIONS, () => settings.style, (value) => edit("style").set(value as Style)));
    addRow(container, colorRow("Color and Transparency", () => settings.color, (color) => edit("color").set(color)));

    addRow(
        container,

        dropdownRow(
            "Outline",
            [
                [Outline.Full, "Full Outline"],
                [Outline.Half, "Half Outline"],
                [Outline.None, "No Outline"],
            ],
            () => settings.outline,
            (value) => edit("outline").set(value as Outline),
        ),
    );

    addRow(container, colorRow("Outline Color and Transparency", () => settings.outlineColor, (color) => edit("outlineColor").set(color)), (current) => current.outline !== Outline.None);
    addRow(container, numberSlider("Thickness", "thickness", { min: 0, max: 32 }));
    addRow(container, dropdownRow("Center Dot", YES_NO, () => settings.dot, edit("dot").set), forStyles(0, 1, 2, 3, 4, 5, 7, 8, 9));
    addRow(container, numberSlider("Length", "length", { min: 0, max: 255 }), forStyles(0, 2, 4, 5, 7));
    addRow(container, numberSlider("Gap", "gap", { min: 0, max: 128, hardMin: -3840, hardMax: 3840 }), forStyles(0, 3, 4, 5, 7, 8, 9));
    addRow(container, numberSlider("Gap", "gap", { min: -10, max: 128, hardMin: -3840, hardMax: 3840 }), forStyles(2));
    addRow(container, numberSlider("Dynamic Spread Limit", "spreadLimit", { min: 0, max: 255 }), forStyles(0, 1, 7));
    addRow(container, numberSlider("Split Distance", "splitDist", { min: 0, max: 127 }), forStyles(2));
    addRow(container, numberSlider("Inner Split Alpha", "innerSplitAlpha", { min: 0, max: 1, step: 0.01, precision: 2 }), forStyles(2));
    addRow(container, numberSlider("Outer Split Alpha", "outerSplitAlpha", { min: 0.3, max: 1, step: 0.01, precision: 2 }), forStyles(2));
    addRow(container, numberSlider("Split Size Ratio", "splitRatio", { min: 0, max: 1, step: 0.01, precision: 2 }), forStyles(2));
    addRow(container, numberSlider("Quadrant Size", "splitRatio", { min: 0, max: 1, step: 0.01, precision: 2 }), forStyles(9));
    addRow(container, dropdownRow("T Style", YES_NO, () => settings.tStyle, edit("tStyle").set), forStyles(0, 2, 4, 5, 7));
    addRow(container, dropdownRow("Use crosshair color for scope dot", YES_NO, () => settings.ironsightUseColor, edit("ironsightUseColor").set));
    addRow(container, numberSlider("Scope dot scale", "ironsightDotScale", { min: 0.1, max: 2, step: 0.01, precision: 2, hardMax: 2.65 }));
    addRow(container, dropdownRow("Follow Recoil", YES_NO, () => settings.recoil, edit("recoil").set));
}

function refreshStyleSettings(): void {
    for (const row of settingsRows) {
        const visible = row.visible(settings);

        row.control.element.classList.toggle("hidden", !visible);
        row.separator.classList.toggle("hidden", !visible);
        row.control.refresh();
    }
}

function onSettingsChanged(): void {
    refreshStyleSettings();
    updateBadge();
    updateRescaleInfo();
    save();
}

function replaceSettings(next: CrosshairSettings, applyHeight = false, lookup: string | null = null, csgo = false, date: string | null = null): void {
    source = cloneSettings(next);
    hashLookup = lookup;
    hashDate = lookup ? date : null;
    fromCsgo = csgo;

    if (applyHeight) {
        applyCodeHeight(source.screenHeight);
    }

    settings = rescaleToScreen(source, gameHeight);
    onSettingsChanged();
}

function applyCodeHeight(height: number): void {
    if (heightLocked || height <= 0 || height === gameHeight) {
        return;
    }

    customHeight = !presetHeights.has(height);

    if (!customHeight) {
        aspect = PRESET_ASPECT[height] ?? (height === monitorHeight ? monitorAspect() : "16:9");
    }

    refreshCustomRow();
    setHeight(height);
}

const presetHeights = new Set([...HEIGHTS.map(([height]) => height), detectedHeight]);

let customHeight = !presetHeights.has(gameHeight);
let customRow: HTMLElement | null = null;
let rescaleInfo: HTMLElement | null = null;

function setHeight(height: number): void {
    gameHeight = Math.min(4320, Math.max(240, Math.trunc(height) || 1080));
    settings = rescaleToScreen(source, gameHeight);
    applyGameSize();
    refreshStyleSettings();
    previewControls.forEach((control) => control.refresh());
    updateBadge();
    updateRescaleInfo();
    save();
}

const previewControls: Control[] = [];

function heightOptions(): [number, string][] {
    const options = HEIGHTS.map(([height, label]): [number, string] => [height, label]);

    if (!options.some(([height]) => height === detectedHeight)) {
        options.push([detectedHeight, detectedHeight + "p"]);
    }

    for (const option of options) {
        if (option[0] === detectedHeight) {
            option[1] += " - this screen";
        }
    }

    options.sort(([left], [right]) => left - right);
    options.push([CUSTOM, "Custom"]);

    return options;
}

function heightEntryRow(): Control {
    const row = element("div", "row");
    const entry = element("input", "value-entry value-entry--wide");

    entry.inputMode = "numeric";
    row.append(element("span", "row__title", "Custom Screen Height"), entry);

    entry.addEventListener("change", () => setHeight(Number(entry.value)));

    entry.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            entry.blur();
        }
    });

    const refresh = () => {
        entry.value = String(gameHeight);
    };

    refresh();

    return { element: row, refresh };
}

function refreshCustomRow(): void {
    customRow?.classList.toggle("hidden", !customHeight);
    customRow?.nextElementSibling?.classList.toggle("hidden", !customHeight);
}

function buildPreviewSettings(): void {
    const container = $("preview-settings");
    const customControl = heightEntryRow();

    container.appendChild(sectionTitle("Preview"));

    const heightControl = dropdownRow("Screen Height", heightOptions(), () => (customHeight ? CUSTOM : gameHeight), (value) => {
        customHeight = value === CUSTOM;

        if (!customHeight) {
            aspect = PRESET_ASPECT[value] ?? (value === monitorHeight ? monitorAspect() : "16:9");
            setHeight(value);
        }

        customControl.refresh();
        refreshCustomRow();
    });

    const lockButton = document.createElement("button");

    const refreshLock = () => {
        lockButton.classList.toggle("height-lock--locked", heightLocked);
        lockButton.title = heightLocked ? "Screen height is locked" : "Lock the screen height so loaded codes wont change it";
    };

    lockButton.type = "button";
    lockButton.className = "height-lock";

    lockButton.addEventListener("click", () => {
        heightLocked = !heightLocked;
        refreshLock();
        save();
    });

    refreshLock();
    heightControl.element.insertBefore(lockButton, heightControl.element.querySelector(".dropdown"));

    customRow = customControl.element;
    previewControls.push(heightControl, customControl);
    container.append(heightControl.element, separator(), customRow, separator());

    const aspectControl = dropdownRow("Aspect Ratio", ASPECTS.map(([key, , label]): [Aspect, string] => [key, label]), () => aspect, (value) => {
        aspect = value;
        applyGameSize();
        updateBadge();
        save();
    });

    const scalingControl = dropdownRow("Scaling Mode", SCALINGS, () => scaling, (value) => {
        scaling = value;
        updateBadge();
        save();
    });

    previewControls.push(aspectControl, scalingControl);
    container.append(aspectControl.element, separator(), scalingControl.element, separator());

    const infoRow = element("div", "row");

    rescaleInfo = element("div", "row__info");
    infoRow.appendChild(rescaleInfo);
    $("web-info").appendChild(infoRow);
    refreshCustomRow();
    updateRescaleInfo();
}

function updateRescaleInfo(): void {
    if (!rescaleInfo) {
        return;
    }

    const notes = [];

    if (fromCsgo) {
        notes.push("Converted from a CSGO code.");
    }

    if (source.screenHeight !== gameHeight) {
        notes.push("Original code saved at " + source.screenHeight + "p, scaled " + (gameHeight / source.screenHeight).toFixed(2) + "x for " + gameHeight + "p.");
    }

    rescaleInfo.textContent = notes.join(" ");
}

function buildWeaponSettings(): void {
    const container = $("weapon-settings");
    const controls: Control[] = [];

    const add = (control: Control) => {
        controls.push(control);
        container.append(control.element, separator());
    };

    container.appendChild(sectionTitle("Weapon"));

    add(
        dropdownRow(
            "Weapon",
            WEAPONS.map((weapon): [string, string] => [weapon.id, weaponLabel(weapon)]),
            () => weaponSim.weapon.id,

            (value) => {
                weaponSim.weapon = WEAPONS.find((weapon) => weapon.id === value) ?? weaponSim.weapon;
                weaponSim.reset();
                moveSpeed = Math.min(moveSpeed, weaponSim.weapon.maxSpeed[0]);
                controls.forEach((control) => control.refresh());
                save();
            },
        ),
    );

    add(dropdownRow("Crouch", YES_NO, () => crouch, (value) => (crouch = value)));
    add(dropdownRow("In Air", YES_NO, () => airborne, (value) => (airborne = value)));

    add(
        sliderRow({
            title: "Speed",
            min: 0,
            max: 260,
            step: 1,
            precision: 0,
            get: () => moveSpeed,
            set: (value) => (moveSpeed = Math.min(value, weaponSim.weapon.maxSpeed[0])),
        }),
    );
}

$("bkg-prev").addEventListener("click", () => cycleMap(-1));
$("bkg-next").addEventListener("click", () => cycleMap(1));

function cycleMap(delta: number): void {
    mapIndex = (MAPS.length + mapIndex + delta) % MAPS.length;
    surface.backgroundDirty = true;
    updateBackdrop();
    save();
}

$("fullscreen").addEventListener("click", () => {
    if (document.fullscreenElement) {
        document.exitFullscreen();
    } else {
        monitorColumn.requestFullscreen?.();
    }
});

const animateButton = $("animate");

function showIdleAnimation(): void {
    animateButton.querySelector(".tickbox")!.classList.toggle("tickbox--selected", idleAnimation);
}

animateButton.addEventListener("click", () => {
    idleAnimation = !idleAnimation;
    showIdleAnimation();
    save();
});

showIdleAnimation();

$("undo").addEventListener("click", () => replaceSettings(undoSnapshot, true));
$("reset").addEventListener("click", () => replaceSettings(defaultSettings()));
$("randomize").addEventListener("click", () => replaceSettings(randomSettings(source.recoil)));
$("save").addEventListener("click", openSavePopup);

const codeEntry = $("code") as HTMLInputElement;
const copyLabel = $("copy").querySelector("span")!;

let copyTimer = 0;

function showCode(): void {
    if (document.activeElement === codeEntry) {
        return;
    }

    codeEntry.value = encodeShareCode(settings);
    codeEntry.classList.remove("code-field__entry--invalid");
}

function loadCode(): void {
    const result = decodeShareCode(codeEntry.value, gameHeight);

    if (!result.ok) {
        codeEntry.classList.add("code-field__entry--invalid");

        return;
    }

    codeEntry.blur();
    replaceSettings(result.settings, true, null, result.csgo);
}

codeEntry.addEventListener("focus", () => codeEntry.select());

codeEntry.addEventListener("input", () => {
    const text = codeEntry.value.trim();

    codeEntry.classList.toggle("code-field__entry--invalid", text !== "" && !decodeShareCode(text).ok);
});

codeEntry.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        loadCode();
    } else if (event.key === "Escape") {
        codeEntry.blur();
        showCode();
    }
});

$("load").addEventListener("click", loadCode);

const refreshSaved = buildSaved(codeEntry.parentElement!, {
    currentCode: () => encodeShareCode(source),
    csgoHeight: () => gameHeight,
    thumbnail: (next) => crosshairImage(false, rescaleToScreen(next, gameHeight)),
    onLoad: (next, csgo) => replaceSettings(next, true, null, csgo),
});

$("copy").addEventListener("click", () => {
    codeEntry.blur();
    showCode();
    navigator.clipboard?.writeText(codeEntry.value);
    copyLabel.textContent = "Copied";
    clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => (copyLabel.textContent = "Copy"), 1200);
});

function crosshairImage(native: boolean, target = settings): HTMLCanvasElement | null {
    if (!lastFrame) {
        return null;
    }

    const frame: FrameState = { ...lastFrame, centerX: undefined, centerY: undefined };
    const prims = buildCrosshair(target, frame);
    const bounds = unionBounds(prims, surface.width, surface.height);

    if (!bounds) {
        return null;
    }

    const image = surface.rasterizer.renderTransparent(prims, bounds);

    return native ? scaleToNative(image, bounds) : imageCanvas(image);
}

function imageCanvas(image: ImageData): HTMLCanvasElement {
    const canvas = document.createElement("canvas");

    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")!.putImageData(image, 0, 0);

    return canvas;
}

function scaleToNative(image: ImageData, bounds: Bounds): HTMLCanvasElement {
    const placement = framePlacement();
    const scaleX = placement.width / surface.width;
    const scaleY = placement.height / surface.height;
    const left = Math.floor(placement.x + (bounds.x0 - 1) * scaleX);
    const top = Math.floor(placement.y + (bounds.y0 - 1) * scaleY);
    const right = Math.ceil(placement.x + (bounds.x1 + 2) * scaleX);
    const bottom = Math.ceil(placement.y + (bounds.y1 + 2) * scaleY);

    const padded = document.createElement("canvas");

    padded.width = image.width + 2;
    padded.height = image.height + 2;
    padded.getContext("2d")!.putImageData(image, 1, 1);

    const scaled = document.createElement("canvas");
    const ctx = scaled.getContext("2d")!;

    scaled.width = right - left;
    scaled.height = bottom - top;
    ctx.imageSmoothingEnabled = scaleX !== 1 || scaleY !== 1;
    ctx.imageSmoothingQuality = "low";

    ctx.drawImage(
        padded,
        placement.x + (bounds.x0 - 1) * scaleX - left,
        placement.y + (bounds.y0 - 1) * scaleY - top,
        padded.width * scaleX,
        padded.height * scaleY,
    );

    return scaled;
}

const GIF_FPS = 50;

async function crosshairGif(native: boolean, progress: (fraction: number) => void): Promise<Blob | null> {
    const centerX = Math.floor(surface.width / 2);
    const centerY = Math.floor(surface.height / 2);
    const target = settings;
    const frames: Prim[][] = [];

    let bounds: Bounds | null = null;

    for (const demo of demoFrames(weaponSim.weapon, GIF_FPS, crouch, airborne)) {
        const recoil = recoilOffset(demo.sim);

        const frame: FrameState = {
            ...simState(demo.sim, demo.time, demo.speed),
            centerX: Math.round(centerX + recoil.x),
            centerY: Math.round(centerY + recoil.y),
        };

        const prims = buildCrosshair(target, frame);
        const frameBounds = unionBounds(prims, surface.width, surface.height);

        frames.push(prims);

        if (frameBounds) {
            bounds = !bounds
                ? frameBounds
                : {
                    x0: Math.min(bounds.x0, frameBounds.x0),
                    y0: Math.min(bounds.y0, frameBounds.y0),
                    x1: Math.max(bounds.x1, frameBounds.x1),
                    y1: Math.max(bounds.y1, frameBounds.y1),
                };
        }
    }

    if (!bounds) {
        return null;
    }

    const rendered: Uint8ClampedArray[] = [];

    let width = 0;
    let height = 0;
    let previousKey = "";
    let previousRgba: Uint8ClampedArray | null = null;

    for (let i = 0; i < frames.length; i++) {
        const key = JSON.stringify(frames[i]);

        //only raster new frames
        if (key !== previousKey || !previousRgba) {
            const image = surface.rasterizer.renderTransparent(frames[i], bounds);
            const canvas = native ? scaleToNative(image, bounds) : imageCanvas(image);

            width = canvas.width;
            height = canvas.height;
            previousRgba = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
            previousKey = key;
        }

        rendered.push(previousRgba);

        if (i % 10 === 0) {
            progress(i / frames.length);
            await new Promise((resolve) => setTimeout(resolve));
        }
    }

    return encodeGif(
        width,
        height,
        rendered.map((rgba) => ({ rgba, delay: 100 / GIF_FPS })),
    );
}

function downloadBlob(blob: Blob, name: string): void {
    const link = document.createElement("a");

    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function downloadCanvas(canvas: HTMLCanvasElement, name: string): void {
    canvas.toBlob((blob) => {
        if (blob) {
            downloadBlob(blob, name);
        }
    }, "image/png");
}

function tickBox(label: string): { root: HTMLElement; checked: () => boolean } {
    const root = element("button", "tickbox-row");
    const box = element("span", "tickbox");

    root.append(box, element("span", "tickbox-row__label", label));
    root.addEventListener("click", () => box.classList.toggle("tickbox--selected"));

    return { root, checked: () => box.classList.contains("tickbox--selected") };
}

function openSavePopup(): void {
    const animated = tickBox("Animated GIF");
    const status = element("div", "popup__message");

    const entry = element("div", "popup__entry");

    let busy = false;

    entry.appendChild(animated.root);

    const save = async (native: boolean) => {
        if (busy) {
            return;
        }

        const name = encodeShareCode(source) + (native ? "-native" : "");

        if (!animated.checked()) {
            const canvas = crosshairImage(native);

            if (canvas) {
                downloadCanvas(canvas, name + ".png");
            }

            close();

            return;
        }

        busy = true;
        status.textContent = "Rendering 0%";

        const blob = await crosshairGif(native, (fraction) => {
            status.textContent = "Rendering " + Math.round(fraction * 100) + "%";
        });

        if (blob) {
            downloadBlob(blob, name + ".gif");
        }

        close();
    };

    const close = openPopup(
        "Save to File",
        [entry, status],
        [
            { text: "1:1 Pixels", onClick: () => save(false) },
            { text: "Scaled to Native", onClick: () => save(true) },
            { text: "Cancel", onClick: () => close() },
        ],
    );
}

const RETURN_SPEED = 18;

let pointerX: number | null = null;
let pointerY: number | null = null;
let crosshairX = 0;
let crosshairY = 0;
let crosshairPlaced = false;

display.addEventListener("pointermove", (event) => {
    const rect = display.getBoundingClientRect();
    const frame = framePlacement();

    const displayX = ((event.clientX - rect.left) / rect.width) * display.width;
    const displayY = ((event.clientY - rect.top) / rect.height) * display.height;
    const frameX = (displayX - displayOffsetX() - frame.x) * (surface.width / frame.width);
    const frameY = (displayY - displayOffsetY() - frame.y) * (surface.height / frame.height);

    pointerX = Math.min(surface.width - 1, Math.max(0, Math.floor(frameX)));
    pointerY = Math.min(surface.height - 1, Math.max(0, Math.floor(frameY)));
});

display.addEventListener("pointerleave", () => {
    pointerX = null;
    pointerY = null;
});

function updateCrosshairPosition(dt: number): void {
    const centerX = Math.floor(surface.width / 2);
    const centerY = Math.floor(surface.height / 2);

    if (pointerX !== null && pointerY !== null) {
        crosshairX = pointerX;
        crosshairY = pointerY;
    } else if (!crosshairPlaced) {
        crosshairX = centerX;
        crosshairY = centerY;
    } else {
        const blend = 1 - Math.exp(-dt * RETURN_SPEED);

        crosshairX += (centerX - crosshairX) * blend;
        crosshairY += (centerY - crosshairY) * blend;

        if (Math.abs(centerX - crosshairX) < 0.5 && Math.abs(centerY - crosshairY) < 0.5) {
            crosshairX = centerX;
            crosshairY = centerY;
        }
    }

    crosshairPlaced = true;
}

monitorColumn.addEventListener("pointerdown", (event) => {
    if (event.button === 0 && event.target === display) {
        firingHeld = true;
    }
});

window.addEventListener("pointerup", () => {
    firingHeld = false;
});

window.addEventListener("keydown", (event) => {
    if (event.code === "Space" && !(event.target instanceof HTMLInputElement)) {
        firingHeld = true;
        event.preventDefault();
    }
});

window.addEventListener("keyup", (event) => {
    if (event.code === "Space") {
        firingHeld = false;
    }
});

const magnifier = $<HTMLCanvasElement>("magnifier");
const magnifierCtx = magnifier.getContext("2d")!;

function drawMagnifierGrid(): void {
    const size = magnifier.width;
    const zoom = size / MAGNIFIER_SOURCE;

    magnifierCtx.clearRect(0, 0, size, size);
    magnifierCtx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    magnifierCtx.lineWidth = 1;
    magnifierCtx.beginPath();

    for (let i = 0; i <= MAGNIFIER_SOURCE; i++) {
        magnifierCtx.moveTo(i * zoom + 0.5, 0);
        magnifierCtx.lineTo(i * zoom + 0.5, size);
        magnifierCtx.moveTo(0, i * zoom + 0.5);
        magnifierCtx.lineTo(size, i * zoom + 0.5);
    }

    magnifierCtx.stroke();
}

drawMagnifierGrid();

function drawMagnifier(): void {
    const frame = framePlacement();

    const crosshairCenterX = lastFrame?.centerX ?? Math.round(crosshairX);
    const crosshairCenterY = lastFrame?.centerY ?? Math.round(crosshairY);
    const centerX = displayOffsetX() + frame.x + (crosshairCenterX + 0.5) * (frame.width / surface.width);
    const centerY = displayOffsetY() + frame.y + (crosshairCenterY + 0.5) * (frame.height / surface.height);
    const sourceX = Math.floor(centerX) - MAGNIFIER_SOURCE / 2;
    const sourceY = Math.floor(centerY) - MAGNIFIER_SOURCE / 2;

    const displayRect = display.getBoundingClientRect();
    const magnifierRect = magnifier.getBoundingClientRect();
    const scaleX = display.width / displayRect.width;
    const scaleY = display.height / displayRect.height;

    surface.rasterizer.magnify(sourceX, sourceY, MAGNIFIER_SOURCE, {
        x: Math.round((magnifierRect.left - displayRect.left) * scaleX),
        y: Math.round((magnifierRect.top - displayRect.top) * scaleY),
        width: Math.round(magnifierRect.width * scaleX),
        height: Math.round(magnifierRect.height * scaleY),
    });
}

//cl_crosshair_recoil, the 90 fov is horizontal on 4:3 so half the screen height spans tan 0.75
function recoilOffset(sim: WeaponSim): { x: number; y: number } {
    if (!settings.recoil) {
        return { x: 0, y: 0 };
    }

    const pixelsPerTan = surface.height / 2 / 0.75;
    const toRadians = Math.PI / 180;

    return {
        x: -Math.tan(sim.recoilYaw * toRadians) * pixelsPerTan,
        y: Math.tan(sim.recoilPitch * toRadians) * pixelsPerTan,
    };
}

function simState(sim: WeaponSim, time: number, speed: number): FrameState {
    return {
        width: surface.width,
        height: gameHeight,
        fov: 90,
        inaccuracy: sim.inaccuracy,
        accuracyPenalty: sim.penalty,
        spread: sim.spread,
        preview: false,
        dynamicPreview: false,
        time,
        shotFeedback: sim.shotFeedback,
        onGround: !airborne,
        ducking: crouch,
        speed,
    };
}

const DEMO_PAUSE = 3000;
let demoClock = 0;
let demoRunning = false;
let demoPausedUntil = 0;
let adjusting = false;

const demoLabel = $("demo-label");

function pauseDemo(): void {
    demoPausedUntil = performance.now() + DEMO_PAUSE;
}

for (const panel of [$("menu-column"), $("web-panel"), $("overlay-root")]) {
    panel.addEventListener("pointerdown", () => {
        adjusting = true;
        pauseDemo();
    });

    panel.addEventListener("input", pauseDemo);
    panel.addEventListener("wheel", pauseDemo, { passive: true });
    panel.addEventListener("keydown", pauseDemo);
}

window.addEventListener("pointerup", () => {
    if (adjusting) {
        adjusting = false;
        pauseDemo();
    }
});

function frameState(now: number, dt: number): FrameState {
    const demo = idleAnimation && pointerX === null && !firingHeld && !adjusting && now >= demoPausedUntil;

    if (demo !== demoRunning) {
        demoRunning = demo;
        demoClock = 0;
    }

    let input = { speed: moveSpeed, firing: firingHeld, label: "" };

    if (demo) {
        input = demoInput(weaponSim.weapon, demoClock);
        demoClock += dt;
    }

    if (demoLabel.textContent !== input.label) {
        demoLabel.textContent = input.label;
        demoLabel.hidden = input.label === "";
    }

    weaponSim.advance(dt, { crouch, speed: input.speed, airborne, firing: input.firing }, now / 1000);

    const recoil = recoilOffset(weaponSim);

    return {
        ...simState(weaponSim, now / 1000, input.speed),
        centerX: Math.round(crosshairX + recoil.x),
        centerY: Math.round(crosshairY + recoil.y),
    };
}

let lastTime = performance.now();

let lastFrame: FrameState | null = null;

function render(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));

    lastTime = now;

    if (display.width > 1 && display.height > 1) {
        updateCrosshairPosition(dt);
        lastFrame = frameState(now, dt);

        if (savedThumbnailsDirty) {
            savedThumbnailsDirty = false;
            refreshSaved();
        }

        surface.draw(buildCrosshair(settings, lastFrame));
        present();
        drawMagnifier();
    }

    requestAnimationFrame(render);
}

applyGameSize();
buildStyleSettings();
buildPreviewSettings();
buildWeaponSettings();
refreshStyleSettings();
updateBackdrop();
applyLayout();
save();

async function applyHash(text: string, date: string | null): Promise<void> {
    const decoded = decodeShareCode(text, gameHeight);

    if (decoded.ok) {
        replaceSettings(decoded.settings, true, null, decoded.csgo);
    } else if (!(await search?.lookup(text, date))) {
        hashLookup = null;
        hashDate = null;
        save();
    }
}

if (hashLookup) {
    applyHash(hashLookup, hashDate);
}

window.addEventListener("hashchange", () => {
    const { text, date } = readHash();

    if (text && (text !== (hashLookup ?? encodeShareCode(source)) || date !== hashDate)) {
        applyHash(text, date);
    }
});

requestAnimationFrame(render);
