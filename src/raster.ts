
import { type Prim, PrimType } from "./builder.ts";
import { type Rgba } from "./settings.ts";
import fullscreenVertex from "./shaders/fullscreen.vert?raw";
import crosshairFragment from "./shaders/crosshair.frag?raw";
import presentFragment from "./shaders/present.frag?raw";
import magnifyFragment from "./shaders/magnify.frag?raw";

const MAX_PRIMS = 64;

const PRIM_FLOATS = 16;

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

function srgbToLinear(channel: number): number {
    const value = Math.min(1, Math.max(0, channel / 255));

    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function withDefines(source: string, defines: Record<string, number>): string {
    const lines = Object.entries(defines).map(([name, value]) => "#define " + name + " " + value);

    return source.replace("#version 300 es", "#version 300 es\n" + lines.join("\n"));
}

const CROSSHAIR_FRAGMENT = withDefines(crosshairFragment, {
    MAX_PRIMS,
    TYPE_RING: PrimType.Ring,
    TYPE_QUAD_RING: PrimType.QuadRing,
});

interface Target {
    texture: WebGLTexture;
    framebuffer: WebGLFramebuffer;
}

interface GlState {
    gl: WebGL2RenderingContext;
    crosshair: WebGLProgram;
    present: WebGLProgram;
    magnify: WebGLProgram;
    primTexture: WebGLTexture;
    background: WebGLTexture;
    frame: Target;
    export: Target;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type)!;

    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error("crosshair shader: " + gl.getShaderInfoLog(shader));
    }

    return shader;
}

function link(gl: WebGL2RenderingContext, fragment: string): WebGLProgram {
    const program = gl.createProgram()!;

    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, fullscreenVertex));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error("crosshair shader: " + gl.getProgramInfoLog(program));
    }

    return program;
}

function createTexture(gl: WebGL2RenderingContext): WebGLTexture {
    const texture = gl.createTexture()!;

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    return texture;
}

function createTarget(gl: WebGL2RenderingContext): Target {
    const texture = createTexture(gl);
    const framebuffer = gl.createFramebuffer()!;

    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    return { texture, framebuffer };
}

function createState(gl: WebGL2RenderingContext): GlState {
    const crosshair = link(gl, CROSSHAIR_FRAGMENT);
    const present = link(gl, presentFragment);
    const magnify = link(gl, magnifyFragment);

    const primTexture = createTexture(gl);

    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, PRIM_FLOATS / 4, MAX_PRIMS, 0, gl.RGBA, gl.FLOAT, null);

    return {
        gl,
        crosshair,
        present,
        magnify,
        primTexture,
        background: createTexture(gl),
        frame: createTarget(gl),
        export: createTarget(gl),
    };
}

function resizeTarget(gl: WebGL2RenderingContext, target: Target, width: number, height: number): void {
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
}

export interface Placement {
    x: number;
    y: number;
    width: number;
    height: number;
}

export class Rasterizer {
    width = 0;
    height = 0;

    private readonly display: HTMLCanvasElement;
    private state: GlState | null = null;
    private placement: Placement = { x: 0, y: 0, width: 0, height: 0 };
    private backgroundImage: OffscreenCanvas | null = null;
    private drawn: Bounds | null = null;
    private fullRedraw = true;
    private readonly primData = new Float32Array(MAX_PRIMS * PRIM_FLOATS);

    constructor(display: HTMLCanvasElement) {
        this.display = display;

        const gl = display.getContext("webgl2", {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: false,
        });

        if (!gl) {
            throw new Error("this browser has no webgl2, the crosshair preview needs it");
        }

        this.state = createState(gl);

        display.addEventListener("webglcontextlost", (event) => {
            event.preventDefault();
            this.state = null;
        });

        display.addEventListener("webglcontextrestored", () => {
            this.state = createState(gl);
            this.fullRedraw = true;

            if (this.backgroundImage) {
                this.setBackground(this.backgroundImage);
            }
        });
    }

    setBackground(image: OffscreenCanvas): void {
        this.backgroundImage = image;
        this.width = image.width;
        this.height = image.height;

        if (!this.state) {
            return;
        }

        const gl = this.state.gl;

        gl.bindTexture(gl.TEXTURE_2D, this.state.background);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
        resizeTarget(gl, this.state.frame, image.width, image.height);
        this.fullRedraw = true;
    }

    private upload(state: GlState, prims: Prim[]): number {
        const count = Math.min(prims.length, MAX_PRIMS);

        const color = (rgba: Rgba, offset: number) => {
            this.primData[offset] = srgbToLinear(rgba.r);
            this.primData[offset + 1] = srgbToLinear(rgba.g);
            this.primData[offset + 2] = srgbToLinear(rgba.b);
            this.primData[offset + 3] = rgba.a / 255;
        };

        for (let i = 0; i < count; i++) {
            const prim = prims[i];
            const offset = i * PRIM_FLOATS;

            this.primData.set(prim.params, offset);
            this.primData[offset + 4] = prim.type;
            this.primData[offset + 5] = prim.angle;
            this.primData[offset + 6] = prim.outlineExt[0];
            this.primData[offset + 7] = prim.outlineExt[1];
            color(prim.fill, offset + 8);
            color(prim.outline, offset + 12);
        }

        const gl = state.gl;

        if (count > 0) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, state.primTexture);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PRIM_FLOATS / 4, count, gl.RGBA, gl.FLOAT, this.primData, 0);
        }

        return count;
    }

    private drawCrosshair(state: GlState, target: Target, prims: Prim[], transparent: boolean, bounds: Bounds): void {
        const gl = state.gl;
        const program = state.crosshair;
        const uniform = (name: string) => gl.getUniformLocation(program, name);

        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
        gl.viewport(0, 0, bounds.x1 - bounds.x0 + 1, bounds.y1 - bounds.y0 + 1);
        gl.useProgram(program);
        gl.uniform1i(uniform("primCount"), this.upload(state, prims));
        gl.uniform1i(uniform("transparent"), transparent ? 1 : 0);
        gl.uniform2i(uniform("origin"), bounds.x0, bounds.y0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, state.background);
        gl.uniform1i(uniform("background"), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, state.primTexture);
        gl.uniform1i(uniform("prims"), 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    render(prims: Prim[]): void {
        if (!this.state || this.width === 0) {
            return;
        }

        const full = { x0: 0, y0: 0, x1: this.width - 1, y1: this.height - 1 };
        const bounds = unionBounds(prims.slice(0, MAX_PRIMS), this.width, this.height);
        const previous = this.drawn;

        let dirty: Bounds | null = this.fullRedraw ? full : bounds;

        if (!this.fullRedraw && previous) {
            dirty = dirty ? {
                x0: Math.min(dirty.x0, previous.x0),
                y0: Math.min(dirty.y0, previous.y0),
                x1: Math.max(dirty.x1, previous.x1),
                y1: Math.max(dirty.y1, previous.y1),
            } : previous;
        }

        this.drawn = bounds;
        this.fullRedraw = false;

        if (!dirty) {
            return;
        }

        const gl = this.state.gl;

        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(dirty.x0, dirty.y0, dirty.x1 - dirty.x0 + 1, dirty.y1 - dirty.y0 + 1);
        this.drawCrosshair(this.state, this.state.frame, prims, false, full);
        gl.disable(gl.SCISSOR_TEST);
    }

    present(placement: Placement): void {
        this.placement = placement;

        if (!this.state) {
            return;
        }

        const state = this.state;
        const gl = state.gl;
        const program = state.present;
        const smooth = placement.width !== this.width || placement.height !== this.height;
        const viewportY = this.display.height - placement.y - placement.height;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.display.width, this.display.height);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        if (this.width === 0) {
            return;
        }

        //TODO: need to find a better filter that matches fsb scaling more closely
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, state.frame.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);

        gl.viewport(placement.x, viewportY, placement.width, placement.height);
        gl.useProgram(program);
        gl.uniform1i(gl.getUniformLocation(program, "frame"), 0);
        gl.uniform2f(gl.getUniformLocation(program, "viewportOrigin"), placement.x, viewportY);
        gl.uniform2f(gl.getUniformLocation(program, "viewportSize"), placement.width, placement.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    magnify(sourceX: number, sourceY: number, sourceSize: number, target: Placement): void {
        if (!this.state || this.width === 0 || target.width <= 0 || target.height <= 0) {
            return;
        }

        const state = this.state;
        const gl = state.gl;
        const program = state.magnify;
        const viewportY = this.display.height - target.y - target.height;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(target.x, viewportY, target.width, target.height);
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, state.frame.texture);
        gl.uniform1i(gl.getUniformLocation(program, "frame"), 0);
        gl.uniform2f(gl.getUniformLocation(program, "viewportOrigin"), target.x, viewportY);
        gl.uniform2f(gl.getUniformLocation(program, "viewportSize"), target.width, target.height);
        gl.uniform2f(gl.getUniformLocation(program, "sourceOrigin"), sourceX, sourceY);
        gl.uniform1f(gl.getUniformLocation(program, "sourceSize"), sourceSize);
        gl.uniform2f(gl.getUniformLocation(program, "placementOrigin"), this.placement.x, this.placement.y);
        gl.uniform2f(gl.getUniformLocation(program, "placementSize"), this.placement.width, this.placement.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    renderTransparent(prims: Prim[], bounds: Bounds): ImageData {
        const width = bounds.x1 - bounds.x0 + 1;
        const height = bounds.y1 - bounds.y0 + 1;
        const image = new ImageData(width, height);

        if (!this.state) {
            return image;
        }

        const state = this.state;
        const gl = state.gl;

        resizeTarget(gl, state.export, width, height);
        this.drawCrosshair(state, state.export, prims, true, bounds);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(image.data.buffer));
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        return image;
    }
}
