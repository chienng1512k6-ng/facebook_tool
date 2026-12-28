const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const directory = path.resolve(process.argv[2] || "dist/updater-lab/B");
const installer = "Facebook-Tools-Setup-1.0.2-x64.exe";
const allowed = new Set(["latest.yml", installer, installer + ".blockmap"]);
for (const filename of allowed) {
  if (!fs.statSync(path.join(directory, filename)).isFile()) throw new Error("Thiếu tệp: " + filename);
}
const server = http.createServer((req, res) => {
  const filename = new URL(req.url, "http://127.0.0.1").pathname.slice(1);
  if (!allowed.has(filename) || !["GET", "HEAD"].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  const file = path.join(directory, filename);
  const headers = {
    "Content-Length": fs.statSync(file).size,
    "Content-Type": filename === "latest.yml" ? "text/yaml; charset=utf-8" : "application/octet-stream",
    "Cache-Control": "no-store",
  };
  console.log(req.method + " " + filename);
  res.writeHead(200, headers);
  if (req.method === "HEAD") res.end();
  else {
    const body = fs.createReadStream(file);
    body.on("error", () => res.destroy());
    res.on("close", () => body.destroy());
    body.pipe(res);
  }
});
server.listen(43127, "127.0.0.1", () => console.log("Nguồn thử: http://127.0.0.1:43127/"));
