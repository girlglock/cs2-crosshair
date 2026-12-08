//  "CS" + 44 base57 digits, 32 byte big boy endi
//
//  byte  0      checksum, sum of 1 tp 31
//  byte  1      version (should always be 1 but you never know)
//  byte  2-3    u16 le  cl_crosshair_screen_height.. for some reason min is 240?
//  byte  4      bits 0-4 style (max 9), bit 5 recoil, bit 6 dot, bit 7 t style
//  byte  5-8    color r g b a
//  byte  9-12   outline color r g b a
//  byte  13     bits 0-5 thickness (max 32, bits 6-7 outline mode (max 2)
//  byte  14-15  s16 le  gap -3840 to 3840
//  byte  16     length
//  byte  17     dynamic spread limit
//  byte  18-21  u32 le  bits 0-6 split dist, 7-13 inner split alpha * 100, 14-20 (outer split alpha - 0.3) * 100, 21-27 split ratio * 100, bit 28 ads uses crosshair color
//  byte  22     (ads dot scale - 0.1) * 100
//  byte  23-31  unused for now?
//
// for "CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx" codes only accept v3.. older will be bonverted

import { type CrosshairSettings, Outline, Style, defaultSettings, roundf } from "./settings.ts";

const ALPHABET = "ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789";
const BASE = 57n;
const CODE_DIGITS = 44;
const CODE_BYTES = 32;
const LEGACY_DIGITS = 25;
const LEGACY_BYTES = 18;

export type DecodeResult =
    | { ok: true; settings: CrosshairSettings; bytes: Uint8Array; legacy: boolean; csgo: boolean }
    | { ok: false; error: string };

function digitsToBytes(digits: string, byteCount: number): Uint8Array | null {
    let value = 0n;

    for (let i = digits.length - 1; i >= 0; i--) {
        const idx = ALPHABET.indexOf(digits[i]);

        if (idx < 0) {
            return null;
        }

        value = value * BASE + BigInt(idx);
    }

    if (value >> BigInt(byteCount * 8) !== 0n) {
        return null;
    }

    const bytes = new Uint8Array(byteCount);

    for (let i = byteCount - 1; i >= 0; i--) {
        bytes[i] = Number(value & 0xffn);
        value >>= 8n;
    }

    return bytes;
}

function bytesToDigits(bytes: Uint8Array, digitCount: number): string {
    let value = 0n;

    for (const byte of bytes) {
        value = (value << 8n) | BigInt(byte);
    }

    let out = "";

    for (let i = 0; i < digitCount; i++) {
        out += ALPHABET[Number(value % BASE)];
        value /= BASE;
    }

    return out;
}

function checksum(bytes: Uint8Array): number {
    let sum = 0;

    for (let i = 1; i < bytes.length; i++) {
        sum += bytes[i];
    }

    return sum & 0xff;
}

function readU16(bytes: Uint8Array, offset: number): number {
    return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function writeU16(bytes: Uint8Array, offset: number, value: number): void {
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >> 8) & 0xff;
}

function writeU32(bytes: Uint8Array, offset: number, value: number): void {
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >>> 8) & 0xff;
    bytes[offset + 2] = (value >>> 16) & 0xff;
    bytes[offset + 3] = (value >>> 24) & 0xff;
}

const clampInt = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.trunc(value)));

export function settingsToBytes(settings: CrosshairSettings): Uint8Array {
    const bytes = new Uint8Array(CODE_BYTES);

    bytes[1] = 1;
    writeU16(bytes, 2, clampInt(settings.screenHeight, 0, 0xffff));

    bytes[4] =
        clampInt(settings.style, 0, 9) |
        ((settings.recoil ? 1 : 0) << 5) |
        ((settings.dot ? 1 : 0) << 6) |
        ((settings.tStyle ? 1 : 0) << 7);

    bytes[5] = settings.color.r & 0xff;
    bytes[6] = settings.color.g & 0xff;
    bytes[7] = settings.color.b & 0xff;
    bytes[8] = settings.color.a & 0xff;
    bytes[9] = settings.outlineColor.r & 0xff;
    bytes[10] = settings.outlineColor.g & 0xff;
    bytes[11] = settings.outlineColor.b & 0xff;
    bytes[12] = settings.outlineColor.a & 0xff;
    bytes[13] = clampInt(settings.thickness, 0, 32) | (clampInt(settings.outline, 0, 2) << 6);
    writeU16(bytes, 14, clampInt(settings.gap, -0xf00, 0xf00) & 0xffff);
    bytes[16] = clampInt(settings.length, 0, 255);
    bytes[17] = clampInt(settings.spreadLimit, 0, 255);

    const inner = roundf(Math.min(1, Math.max(0, settings.innerSplitAlpha)) / 0.01);
    const outer = roundf((Math.min(1, Math.max(0.3, settings.outerSplitAlpha)) - 0.3) / 0.01);
    const ratio = roundf(Math.min(1, Math.max(0, settings.splitRatio)) / 0.01);

    const packed =
        (clampInt(settings.splitDist, 0, 127) & 0x7f) |
        ((inner & 0x7f) << 7) |
        ((outer & 0x7f) << 14) |
        ((ratio & 0x7f) << 21) |
        ((settings.ironsightUseColor ? 1 : 0) << 28);

    writeU32(bytes, 18, packed >>> 0);
    bytes[22] = roundf((Math.min(2, Math.max(0.1, settings.ironsightDotScale)) - 0.1) / 0.01) & 0xff;
    bytes[0] = checksum(bytes);

    return bytes;
}

export function encodeShareCode(settings: CrosshairSettings): string {
    return "CS" + bytesToDigits(settingsToBytes(settings), CODE_DIGITS);
}

function clampBytes(bytes: Uint8Array): void {
    writeU16(bytes, 2, Math.max(0xf0, readU16(bytes, 2)));
    bytes[4] = (bytes[4] & 0xe0) | Math.min(9, bytes[4] & 0x1f);
    bytes[13] = Math.min(0x20, bytes[13] & 0x3f) | (Math.min(2, bytes[13] >> 6) << 6);

    let gap = readU16(bytes, 14);

    gap = gap >= 0x8000 ? gap - 0x10000 : gap;
    writeU16(bytes, 14, clampInt(gap, -0xf00, 0xf00) & 0xffff);

    const packed = readU32(bytes, 18);

    const clamped =
        Math.min(0x7f, packed & 0x7f) |
        (Math.min(100, (packed >>> 7) & 0x7f) << 7) |
        (Math.min(0x46, (packed >>> 14) & 0x7f) << 14) |
        (Math.min(100, (packed >>> 21) & 0x7f) << 21) |
        (packed & 0xf0000000);

    writeU32(bytes, 18, clamped >>> 0);
    bytes[22] = Math.min(0xbe, bytes[22]);
}

export function bytesToSettings(bytes: Uint8Array): CrosshairSettings {
    const packed = readU32(bytes, 18);

    let gap = readU16(bytes, 14);

    gap = gap >= 0x8000 ? gap - 0x10000 : gap;

    return {
        screenHeight: readU16(bytes, 2),
        style: (bytes[4] & 0x1f) as Style,
        recoil: ((bytes[4] >> 5) & 1) === 1,
        outline: (bytes[13] >> 6) as Outline,
        dot: ((bytes[4] >> 6) & 1) === 1,
        tStyle: (bytes[4] >> 7) === 1,
        gap,
        thickness: bytes[13] & 0x3f,
        length: bytes[16],
        spreadLimit: bytes[17],
        color: { r: bytes[5], g: bytes[6], b: bytes[7], a: bytes[8] },
        outlineColor: { r: bytes[9], g: bytes[10], b: bytes[11], a: bytes[12] },
        splitDist: packed & 0x7f,
        innerSplitAlpha: Math.fround(((packed >>> 7) & 0x7f) * Math.fround(0.01)),
        outerSplitAlpha: Math.fround(((packed >>> 14) & 0x7f) * Math.fround(0.01) + Math.fround(0.3)),
        splitRatio: Math.fround(((packed >>> 21) & 0x7f) * Math.fround(0.01)),
        ironsightUseColor: ((packed >>> 28) & 1) === 1,
        ironsightDotScale: Math.fround(bytes[22] * Math.fround(0.01) + Math.fround(0.1)),
    };
}

//converts a v3+ CSGO code into the current byte layout but the 2 missing fields come from defaults
function convertLegacy(old: Uint8Array, current: CrosshairSettings): Uint8Array {
    const bytes = new Uint8Array(CODE_BYTES);

    let packed = (old[10] | (old[11] << 8) | (old[12] << 16) | (old[13] << 24)) >>> 0;

    if (old[1] === 3) {
        packed = (((old[2] & 0x20) << 23) | (packed & 0xcfffffff)) >>> 0;
    }

    bytes[2] = old[14];
    bytes[3] = old[15];
    bytes[4] = ((old[2] & 0x10) * 2) | (old[2] & 0xcf);
    bytes[5] = old[3];
    bytes[6] = old[4];
    bytes[7] = old[5];
    bytes[8] = old[6];

    bytes[12] = old[6];

    writeU16(bytes, 14, old[7]);
    bytes[16] = old[8];
    bytes[17] = old[9];
    bytes[13] = ((packed >>> 23) & 0x1f) | ((packed >>> 28) << 6);

    let out = packed & 0x7f;

    out |= (roundf((((packed >>> 7) & 0x1f) * Math.fround(0.05)) / Math.fround(0.01)) & 0x7f) << 7;
    out |= (roundf((((packed >>> 12) & 0xf) * Math.fround(0.05)) / Math.fround(0.01)) & 0x7f) << 14;
    out |= (packed & 0x7f0000) << 5;
    out |= (current.ironsightUseColor ? 1 : 0) << 28;
    writeU32(bytes, 18, out >>> 0);

    const dotScale = Math.min(2, Math.max(0.1, current.ironsightDotScale));

    bytes[22] = roundf((dotScale - 0.1) / 0.01) & 0xff;
    bytes[1] = 1;
    bytes[0] = checksum(bytes);

    return bytes;
}

//the game rejects csgo codes... poor attempt at converting
const CSGO_PRESET_COLORS: [number, number, number][] = [
    [250, 50, 50],
    [50, 250, 50],
    [250, 250, 50],
    [50, 50, 250],
    [50, 250, 250],
];
//panther CWeaponCSBase::DrawCrosshair
function convertCsgo(old: Uint8Array, screenHeight: number): CrosshairSettings {
    const signed = (byte: number) => (byte > 127 ? byte - 256 : byte);
    const yres = (value: number) => roundf((value * screenHeight) / 480);

    const gap = signed(old[2]) / 10;
    const outlineThickness = old[3] / 2;
    const style = (old[13] & 0xf) >> 1;
    const useAlpha = ((old[13] >> 6) & 1) === 1;
    const preset = old[10] & 7;
    const [r, g, b] = CSGO_PRESET_COLORS[preset] ?? [old[4], old[5], old[6]];
    const alpha = useAlpha ? old[7] : 200;

    const settings = defaultSettings();

    settings.screenHeight = screenHeight;
    settings.recoil = (old[8] >> 7) === 1;
    settings.dot = ((old[13] >> 4) & 1) === 1;
    settings.tStyle = ((old[13] >> 7) & 1) === 1;
    settings.thickness = Math.min(32, Math.max(1, yres(old[12] / 10)));
    settings.length = Math.min(255, Math.max(0, yres((old[14] | ((old[15] & 0x1f) << 8)) / 10)));
    settings.color = { r, g, b, a: alpha };
    settings.outlineColor = { r: 0, g: 0, b: 0, a: alpha };
    settings.splitDist = old[8] & 0x7f;
    settings.innerSplitAlpha = Math.min(1, (old[10] >> 4) / 10);
    settings.outerSplitAlpha = Math.min(1, Math.max(0.3, (old[11] & 0xf) / 10));
    settings.splitRatio = Math.min(1, (old[11] >> 4) / 10);

    if (!(old[10] & 8)) {
        settings.outline = Outline.None;
    } else {
        settings.outline = outlineThickness < 1 ? Outline.Half : Outline.Full;
    }

    const offset = Math.ceil(settings.thickness / 2);

    if (style === 2 || style === 3) {
        settings.style = Style.DynamicCrossClassic;
        settings.gap = Math.floor(gap) + offset;

        if (style === 3) {
            settings.splitDist = 127;
            settings.innerSplitAlpha = 1;
            settings.outerSplitAlpha = 1;
        }
    } else if (style === 4) {
        settings.style = Style.StaticCross;
        settings.gap = Math.trunc(4 + gap) + offset;
    } else {
        settings.style = Style.LegacyShotFeedback;
        settings.gap = roundf((4 * screenHeight) / 1200 + gap) + offset;
    }

    settings.gap = Math.min(3840, Math.max(-3840, settings.gap));

    return settings;
}

function decodeLegacy(code: string, csgoHeight: number): DecodeResult {
    const match = /^CSGO(-[A-Za-z0-9]{5}){5}$/.exec(code);

    if (!match) {
        return { ok: false, error: "malformed CSGO- code" };
    }

    const digits = code.slice(5).replace(/-/g, "");

    if (digits.length !== LEGACY_DIGITS) {
        return { ok: false, error: "malformed CSGO- code" };
    }

    const old = digitsToBytes(digits, LEGACY_BYTES);

    if (!old) {
        return { ok: false, error: "invalid char in code" };
    }

    if (checksum(old) !== old[0]) {
        return { ok: false, error: "checksum mismatch" };
    }

    if (old[1] <= 2) {
        const settings = convertCsgo(old, csgoHeight);

        return { ok: true, settings, bytes: settingsToBytes(settings), legacy: true, csgo: true };
    }

    const bytes = convertLegacy(old, defaultSettings());

    return { ok: true, settings: bytesToSettings(bytes), bytes, legacy: true, csgo: false };
}

export function decodeShareCode(input: string, csgoHeight = 1080): DecodeResult {
    const code = input.trim();

    if (code.startsWith("CSGO-")) {
        return decodeLegacy(code, csgoHeight);
    }

    if (code.length !== 2 + CODE_DIGITS || !code.startsWith("CS")) {
        return { ok: false, error: "needs CS followed by 44 chars" };
    }

    const bytes = digitsToBytes(code.slice(2), CODE_BYTES);

    if (!bytes) {
        return { ok: false, error: "invalid char or var out of range" };
    }

    if (bytes[1] !== 1) {
        return { ok: false, error: "unknown ver " + bytes[1] };
    }

    if (readU16(bytes, 2) === 0) {
        return { ok: false, error: "screen h is 0" };
    }

    if (checksum(bytes) !== bytes[0]) {
        return { ok: false, error: "checksum mismatch" };
    }

    clampBytes(bytes);

    return { ok: true, settings: bytesToSettings(bytes), bytes, legacy: false, csgo: false };
}
