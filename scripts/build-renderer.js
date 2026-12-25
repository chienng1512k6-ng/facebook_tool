const esbuild = require("esbuild");
const path = require("node:path");
const renderer = path.join(__dirname, "..", "renderer");
esbuild
  .build({
    entryPoints: [path.join(renderer, "app.jsx")],
    outfile: path.join(renderer, "app.js"),
    bundle: true,
    format: "iife",
    target: "chrome110",
    logLevel: "info",
  })
  .catch(() => {
    process.exitCode = 1;
  });
