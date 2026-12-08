import { minify as minifyHtml } from "html-minifier-terser";
import JavaScriptObfuscator from "javascript-obfuscator";
import { type Plugin, defineConfig } from "vite";

const leetifyProxy = {
    "/leetify/steam": {
        target: "https://steamcommunity.com",
        changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/leetify\/steam(\/id\/[^/?]+).*$/, "$1/?xml=1"),
    },

    "/leetify": {
        target: "https://api.cs-prod.leetify.com",
        changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/leetify/, ""),
    },
};

function obfuscate(): Plugin {
    return {
        name: "obfuscate",
        apply: "build",
        enforce: "post",

        renderChunk(code) {
            const result = JavaScriptObfuscator.obfuscate(code, {
                compact: true,
                target: "browser",
                identifierNamesGenerator: "hexadecimal",
                renameGlobals: false,
                stringArray: true,
                stringArrayEncoding: ["base64"],
                stringArrayThreshold: 1,
                stringArrayRotate: true,
                stringArrayShuffle: true,
                splitStrings: true,
                splitStringsChunkLength: 8,
                transformObjectKeys: false,
                numbersToExpressions: false,
                controlFlowFlattening: false,
                deadCodeInjection: false,
                selfDefending: false,
                debugProtection: false,
                sourceMap: false,
            });

            return { code: result.getObfuscatedCode(), map: null };
        },

        transformIndexHtml: {
            order: "post",

            handler: (html) =>
                minifyHtml(html, {
                    collapseWhitespace: true,
                    removeComments: true,
                    removeRedundantAttributes: true,
                    removeScriptTypeAttributes: true,
                    removeStyleLinkTypeAttributes: true,
                    useShortDoctype: true,
                    minifyCSS: true,
                    minifyJS: true,
                }),
        },
    };
}

export default defineConfig({
    base: "./",
    plugins: [obfuscate()],

    build: {
        outDir: "dist",
        assetsInlineLimit: 0,
        target: "es2022",
        minify: "esbuild",
        cssMinify: "esbuild",
        sourcemap: false,
    },

    server: { proxy: leetifyProxy },
    preview: { proxy: leetifyProxy },
});
