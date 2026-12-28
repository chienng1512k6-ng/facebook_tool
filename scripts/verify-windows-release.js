const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { gunzipSync } = require("node:zlib");
const { load } = require("js-yaml");
const { version } = require("../package.json");

const output = process.argv[2] || "dist/windows-x64-branded";
const name = `Facebook-Tools-Setup-${version}-x64.exe`;
const metadata = load(readFileSync(path.join(output, "latest.yml"), "utf8"));
const installer = readFileSync(path.join(output, name));
const sha512 = createHash("sha512").update(installer).digest("base64");

assert.equal(metadata.version, version);
assert.equal(metadata.path, name);
assert.equal(metadata.sha512, sha512);
assert.equal(metadata.files.length, 1);
assert.equal(metadata.files[0].url, name);
assert.equal(metadata.files[0].size, installer.length);
assert.equal(metadata.files[0].sha512, sha512);
const blockMap = JSON.parse(gunzipSync(readFileSync(path.join(output, name + ".blockmap"))));
assert.ok(blockMap.files.length > 0);
const scratch = mkdtempSync(path.join(tmpdir(), "ft-verify-blockmap-"));
try {
  const rebuilt = path.join(scratch, "installer.blockmap");
  execFileSync(require("app-builder-bin").appBuilderPath, [
    "blockmap", "--input", path.resolve(output, name), "--output", rebuilt,
  ]);
  assert.deepEqual(JSON.parse(gunzipSync(readFileSync(rebuilt))), blockMap);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
const feed = load(readFileSync(path.join(output, "win-unpacked/resources/app-update.yml"), "utf8"));
assert.equal(feed.provider, "github");
assert.equal(feed.owner, "chienng1512k6-ng");
assert.equal(feed.repo, "facebook_tool");
assert.equal(feed.channel, "latest");
console.log(`Đã đối chiếu metadata, kích thước, SHA-512 và blockmap: ${name}`);
