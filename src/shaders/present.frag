#version 300 es

precision highp float;

uniform sampler2D frame;
uniform vec2 viewportOrigin;
uniform vec2 viewportSize;

out vec4 color;

void main() {
    vec2 uv = (gl_FragCoord.xy - viewportOrigin) / viewportSize;
    color = texture(frame, vec2(uv.x, 1.0 - uv.y));
}
