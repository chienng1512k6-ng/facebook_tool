const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const assets = path.join(__dirname, "..", "renderer", "assets");
  const svg = await fs.readFile(path.join(assets, "facebook-tools.svg"), "utf8");
  const sizes = [16, 32, 48, 256];
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent('<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>' + svg);
    const images = [];
    for (const size of sizes) {
      await page.setViewportSize({ width: size, height: size });
      images.push(await page.screenshot({ omitBackground: true }));
    }
    const directory = Buffer.alloc(6 + sizes.length * 16);
    directory.writeUInt16LE(1, 2);
    directory.writeUInt16LE(sizes.length, 4);
    let offset = directory.length;
    for (const [index, size] of sizes.entries()) {
      const position = 6 + 16 * index;
      directory[position] = directory[position + 1] = size % 256;
      directory.writeUInt16LE(1, position + 4);
      directory.writeUInt16LE(32, position + 6);
      directory.writeUInt32LE(images[index].length, position + 8);
      directory.writeUInt32LE(offset, position + 12);
      offset += images[index].length;
    }
    await fs.writeFile(path.join(assets, "facebook-tools.ico"), Buffer.concat([directory, ...images]));
    await fs.writeFile(path.join(assets, "facebook-tools.png"), images.at(-1));
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
