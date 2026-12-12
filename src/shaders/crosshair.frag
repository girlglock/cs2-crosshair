#version 300 es

//csgo_crosshair.vfx shader
precision highp float;
precision highp int;

const float HALF_PI = 1.5707963705062866;
const float PI = 3.1415927410125732;
const float QUARTER_PI = 0.7853981852531433;
const float TWO_OVER_PI = 0.6366197466850281;

struct Prim {
    vec4 geometry;
    vec4 meta;
    vec4 fill;
    vec4 outline;
};

uniform int primCount;
uniform bool transparent;
uniform ivec2 origin;
uniform sampler2D background;
uniform highp sampler2D prims;

out vec4 color;

//hlsl
float smoothstepHlsl(float edge0, float edge1, float x) {
    float t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);

    return t * t * (3.0 - 2.0 * t);
}

vec2 coverage(Prim prim, float px, float py) {
    int type = int(prim.meta.x);
    float extLow = prim.meta.z;
    float extHigh = prim.meta.w;

    if (type == TYPE_RING || type == TYPE_QUAD_RING) {
        float dx = px - prim.geometry.x;
        float dy = py - prim.geometry.y;
        float radius = prim.geometry.z;
        float inner = radius - prim.geometry.w;
        float dist = sqrt(dx * dx + dy * dy);

        float angle = dx == 0.0 && dy == 0.0 ? PI : atan(dx, -dy);

        float side = max(smoothstepHlsl(0.0, HALF_PI, angle), smoothstepHlsl(-HALF_PI, -PI, angle));
        float lerpLow = extLow + (extHigh - extLow) * side;
        float lerpHigh = extHigh + (extLow - extHigh) * side;
        float outlineOuter = radius + lerpLow;
        float outlineInner = inner - lerpHigh;

        float outline = smoothstepHlsl(outlineOuter + 0.5, outlineOuter - 0.5, dist) * smoothstepHlsl(outlineInner - 0.5, outlineInner + 0.5, dist);
        float fill = smoothstepHlsl(radius + 0.5, radius - 0.5, dist) * smoothstepHlsl(inner - 0.5, inner + 0.5, dist);

        if (type == TYPE_QUAD_RING) {
            float fromDiagonal = abs(angle - floor(angle * TWO_OVER_PI) * HALF_PI - QUARTER_PI);
            float clampedRadius = max(dist, 1.0);
            float halfAngle = 0.5 * prim.meta.y;
            float halfPixel = 0.5 / clampedRadius;

            outline *= smoothstepHlsl(halfAngle + (lerpLow + 0.5) / clampedRadius, halfAngle + (lerpLow - 0.5) / clampedRadius, fromDiagonal);
            fill *= smoothstepHlsl(halfAngle + halfPixel, halfAngle - halfPixel, fromDiagonal);
        }

        return vec2(outline, fill);
    }

    vec4 rect = prim.geometry;

    bool insideOutline = px >= rect.x - extLow && py >= rect.y - extLow && px <= rect.z + extHigh && py <= rect.w + extHigh;
    bool insideFill = px >= rect.x && py >= rect.y && px <= rect.z && py <= rect.w;

    return vec2(insideOutline ? 1.0 : 0.0, insideFill ? 1.0 : 0.0);
}

vec3 linearToSrgb(vec3 value) {
    value = clamp(value, 0.0, 1.0);

    return mix(1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055, value * 12.92, lessThanEqual(value, vec3(0.0031308)));
}

void main() {
    ivec2 pixel = origin + ivec2(gl_FragCoord.xy);
    float px = float(pixel.x);
    float py = float(pixel.y);

    vec4 fill = vec4(0.0);
    vec4 outline = vec4(0.0);

    for (int i = 0; i < MAX_PRIMS; i++) {
        if (i >= primCount) {
            break;
        }

        Prim prim = Prim(
            texelFetch(prims, ivec2(0, i), 0),
            texelFetch(prims, ivec2(1, i), 0),
            texelFetch(prims, ivec2(2, i), 0),
            texelFetch(prims, ivec2(3, i), 0)
        );

        vec2 cover = coverage(prim, px, py);
        float fillAlpha = cover.y * prim.fill.a;

        if (fillAlpha >= fill.a) {
            fill = vec4(prim.fill.rgb, fillAlpha);
        }

        float outlineAlpha = cover.x * prim.outline.a;

        if (outlineAlpha >= outline.a) {
            outline = vec4(prim.outline.rgb, outlineAlpha);
        }
    }

    // premulted linear rgb and alpha
    float outlineWeight = (1.0 - fill.a) * outline.a;
    vec3 rgb = outline.rgb * outlineWeight * (1.0 - fill.a) + fill.rgb * fill.a;
    float alpha = outlineWeight + (1.0 - outlineWeight) * fill.a;

    if (transparent) {
        color = alpha <= 0.0 ? vec4(0.0) : vec4(linearToSrgb(rgb / alpha), min(1.0, alpha));

        return;
    }

    vec3 behind = texelFetch(background, pixel, 0).rgb;

    color = vec4(linearToSrgb(rgb + behind * (1.0 - alpha)), 1.0);
}
