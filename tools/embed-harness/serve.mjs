// 埋め込み検証ハーネスの静的サーバー（依存なし）。
//
// 使い方: node tools/embed-harness/serve.mjs 3001
//
// `/handoff-contract.js` は docs/handoff-contract.ts（接続先へ配る写しそのもの）を
// 読み込み時に型除去して返す。生成物をコミットすると写しが3つになってずれるため、
// ファイルには落とさない。
//
// このディレクトリは apps/web の外にあり、ビルド・デプロイには含まれない。

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const port = Number(process.argv[2] ?? 3001);

const server = createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;

  try {
    if (path === "/handoff-contract.js") {
      const source = await readFile(join(repoRoot, "docs", "handoff-contract.ts"), "utf8");
      res.writeHead(200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(stripTypeScriptTypes(source, { mode: "strip" }));
      return;
    }

    if (path === "/" || path === "/index.html") {
      const html = await readFile(join(here, "index.html"), "utf8");
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(html);
      return;
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(String(error));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`embed harness: http://localhost:${port}`);
});
