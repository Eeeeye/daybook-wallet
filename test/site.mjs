import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function testSite(url) {
  if (url)
    return { url: url.endsWith("/") ? url : url + "/", close: async () => {} };
  const root = fileURLToPath(new URL("../docs/", import.meta.url));
  const server = http.createServer(async (req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    const file = path.resolve(
      root,
      "." + pathname + (pathname.endsWith("/") ? "index.html" : ""),
    );
    if (!file.startsWith(root)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await fs.readFile(file);
      const types = {
        ".js": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".json": "application/json",
        ".mp4": "video/mp4",
        ".vtt": "text/vtt",
        ".jpg": "image/jpeg",
      };
      res.setHeader(
        "Content-Type",
        types[path.extname(file)] || "application/octet-stream",
      );
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return {
    url: "http://127.0.0.1:" + server.address().port + "/",
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
