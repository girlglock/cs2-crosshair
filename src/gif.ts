//stolen :evil:

export interface GifFrame {
    rgba: Uint8ClampedArray;
    delay: number;
}

const ALPHA_CUTOFF = 128;

class ByteWriter {
    private bytes: number[] = [];

    byte(value: number): void {
        this.bytes.push(value & 0xff);
    }

    word(value: number): void {
        this.byte(value);
        this.byte(value >> 8);
    }

    text(value: string): void {
        for (const char of value) {
            this.byte(char.charCodeAt(0));
        }
    }

    append(values: ArrayLike<number>): void {
        for (let i = 0; i < values.length; i++) {
            this.bytes.push(values[i]);
        }
    }

    toBlob(): Blob {
        return new Blob([new Uint8Array(this.bytes)], { type: "image/gif" });
    }
}

const colorKey = (rgba: Uint8ClampedArray, i: number, shift: number) => ((rgba[i] >> shift) << 16) | ((rgba[i + 1] >> shift) << 8) | (rgba[i + 2] >> shift);

function buildPalette(frames: GifFrame[]): { keys: Map<number, number>; colors: number[]; shift: number } {
    for (let shift = 0; shift < 8; shift++) {
        const keys = new Map<number, number>();
        const colors: number[] = [];

        for (const frame of frames) {
            const rgba = frame.rgba;

            for (let i = 0; i < rgba.length && colors.length <= 255; i += 4) {
                const key = colorKey(rgba, i, shift);

                if (rgba[i + 3] >= ALPHA_CUTOFF && !keys.has(key)) {
                    colors.push((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
                    keys.set(key, colors.length);
                }
            }
        }

        if (colors.length <= 255) {
            return { keys, colors, shift };
        }
    }

    return { keys: new Map(), colors: [], shift: 8 };
}

function indexFrame(rgba: Uint8ClampedArray, keys: Map<number, number>, shift: number): Uint8Array {
    const indices = new Uint8Array(rgba.length / 4);

    for (let i = 0, pixel = 0; i < rgba.length; i += 4, pixel++) {
        if (rgba[i + 3] >= ALPHA_CUTOFF) {
            indices[pixel] = keys.get(colorKey(rgba, i, shift)) ?? 0;
        }
    }

    return indices;
}

function lzw(indices: Uint8Array, minCodeSize: number): number[] {
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;
    const output: number[] = [];

    let codeSize = minCodeSize + 1;
    let nextCode = endCode + 1;
    let dictionary = new Map<number, number>();
    let bitBuffer = 0;
    let bitCount = 0;

    const emit = (code: number) => {
        bitBuffer |= code << bitCount;
        bitCount += codeSize;

        while (bitCount >= 8) {
            output.push(bitBuffer & 0xff);
            bitBuffer >>= 8;
            bitCount -= 8;
        }
    };

    emit(clearCode);

    let prefix = indices[0];

    for (let i = 1; i < indices.length; i++) {
        const value = indices[i];
        const key = (prefix << 8) | value;
        const existing = dictionary.get(key);

        if (existing !== undefined) {
            prefix = existing;
            continue;
        }

        emit(prefix);

        if (nextCode < 4096) {
            dictionary.set(key, nextCode);

            if (nextCode === 1 << codeSize && codeSize < 12) {
                codeSize++;
            }

            nextCode++;
        } else {
            emit(clearCode);
            dictionary = new Map();
            codeSize = minCodeSize + 1;
            nextCode = endCode + 1;
        }

        prefix = value;
    }

    emit(prefix);
    emit(endCode);

    if (bitCount > 0) {
        output.push(bitBuffer & 0xff);
    }

    return output;
}

const sameFrame = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.every((value, i) => value === b[i]);

export function encodeGif(width: number, height: number, frames: GifFrame[]): Blob {
    const merged: GifFrame[] = [];

    for (const frame of frames) {
        const previous = merged[merged.length - 1];

        if (previous && sameFrame(previous.rgba, frame.rgba)) {
            previous.delay += frame.delay;
        } else {
            merged.push({ rgba: frame.rgba, delay: frame.delay });
        }
    }

    const { keys, colors, shift } = buildPalette(merged);
    const tableBits = 8;
    const writer = new ByteWriter();

    writer.text("GIF89a");
    writer.word(width);
    writer.word(height);
    writer.byte(0x80 | (7 << 4) | (tableBits - 1));
    writer.byte(0);
    writer.byte(0);

    for (let i = 0; i < 1 << tableBits; i++) {
        const color = i === 0 ? 0 : colors[i - 1] ?? 0;

        writer.byte(color >> 16);
        writer.byte(color >> 8);
        writer.byte(color);
    }

    writer.byte(0x21);
    writer.byte(0xff);
    writer.byte(11);
    writer.text("NETSCAPE2.0");
    writer.byte(3);
    writer.byte(1);
    writer.word(0);
    writer.byte(0);

    for (const frame of merged) {
        writer.byte(0x21);
        writer.byte(0xf9);
        writer.byte(4);
        writer.byte((2 << 2) | 1);
        writer.word(Math.max(2, Math.round(frame.delay)));
        writer.byte(0);
        writer.byte(0);

        writer.byte(0x2c);
        writer.word(0);
        writer.word(0);
        writer.word(width);
        writer.word(height);
        writer.byte(0);

        const data = lzw(indexFrame(frame.rgba, keys, shift), tableBits);

        writer.byte(tableBits);

        for (let i = 0; i < data.length; i += 255) {
            const chunk = data.slice(i, i + 255);

            writer.byte(chunk.length);
            writer.append(chunk);
        }

        writer.byte(0);
    }

    writer.byte(0x3b);

    return writer.toBlob();
}
