#version 300 es

precision highp float;

uniform sampler2D frame;
uniform vec2 viewportOrigin;
uniform vec2 viewportSize;
uniform vec2 sourceOrigin;
uniform float sourceSize;
uniform vec2 placementOrigin;
uniform vec2 placementSize;

out vec4 color;

void main() {
    vec2 uv = (gl_FragCoord.xy - viewportOrigin) / viewportSize;
    vec2 pixel = floor(sourceOrigin + vec2(uv.x, 1.0 - uv.y) * sourceSize);
    vec2 frameUv = (pixel + 0.5 - placementOrigin) / placementSize;

    if (any(lessThan(frameUv, vec2(0.0))) || any(greaterThanEqual(frameUv, vec2(1.0)))) {
        color = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    color = texture(frame, frameUv);
}
