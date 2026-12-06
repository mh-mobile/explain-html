#!/usr/bin/env node
// Serves an explain-html topic folder to read in a browser, with a question layer added to its pages:
// pick a part of the page and ask; another `claude -p` answers from that part, the page's file and the topic's records.
// usage: node serve.mjs <topic-folder> [port]          → prints the URL (port 0 or none: any free one)
//        node serve.mjs --send <topic-folder> [project] [title]   → sends it to ArtiTail, says where it is
//        node serve.mjs --self-test
// Where the reader stands goes to ~/.cache/explain-html/<folder>/state.json, for the agent to read ("ここ").
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { send } from "./artitail.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// How to answer: diagwalk's rule (answer in the first sentence, short sentences, prose), as in explain-video.
const HOW =
  "最初の 1 文で、問いに直接答える。「どこ」「どれ」「はい・いいえ」の問いは、その 1 文で終える。" +
  "聞かれていないことは足さない。「なぜ」「どう動く」は 3〜5 文まで。詳しくと頼まれたら長くてよい。" +
  "1 文に 1 つのことを、60 字くらいまでで書く。箇条書きにせず、文で書く。";

// The file a URL path names inside the topic folder, or null: nothing outside it, nothing hidden, and not repos/
// (the code that was read for the topic: the answering agent reads it, the page doesn't).
export function safePath(root, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split(/[?#]/)[0]); } catch { return null; }
  const parts = p.split("/").filter(Boolean);
  if (parts.some((s) => s === ".." || s.startsWith(".") || s.includes("\\")) || parts[0] === "repos") return null;
  const file = join(root, ...parts);
  return file === root || file.startsWith(root + sep) ? file : null;
}

// The question layer goes into every HTML page served (never into what is sent to ArtiTail).
export const inject = (html, token) => {
  const tag = `<script src="/__explain/ask.js" data-token="${token}"></script>`;
  const at = html.toLowerCase().lastIndexOf("</body>");
  return at < 0 ? html + tag : html.slice(0, at) + tag + html.slice(at);
};

// What goes to ArtiTail: the pages and assets/, with what tells its "Ask AI" what was checked, and the questions asked.
// A list, not "everything but repos/": nothing else left in the folder goes out by accident.
export function sendList(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".html")).sort((a, b) => (a === "index.html" ? -1 : b === "index.html" ? 1 : a.localeCompare(b))).map((f) => [join(dir, f), f]);
  const walk = (d) => readdirSync(d, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  if (existsSync(join(dir, "assets"))) files.push(...walk(join(dir, "assets")).map((f) => [f, relative(dir, f)]));
  for (const f of ["reader.md", "checks.json"]) if (existsSync(join(dir, f))) files.push([join(dir, f), f]);
  return files;
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".mp4": "video/mp4", ".woff2": "font/woff2", ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8" };

const readQa = (dir) => (existsSync(join(dir, "qa.jsonl")) ? readFileSync(join(dir, "qa.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

async function sendTopic(dir, { project, title } = {}) {
  const files = sendList(dir);
  const qa = readQa(dir);
  const qaMd = join(tmpdir(), `explain-html-qa-${process.pid}.md`);
  if (qa.length) {
    writeFileSync(qaMd, `# 読みながらの問答\n\n${qa.map((e) => `## ${e.page}：${e.text ? `「${e.text.slice(0, 40)}」` : e.selector}\n\n**Q:** ${e.q}\n\n${e.a}\n`).join("\n")}`);
    files.push([qaMd, "qa.md"]);
  }
  try {
    return await send({
      memoFile: join(dir, ".artitail.json"), files, project, title, defaultTitle: basename(dir),
      description: "/explain-html の解説ページ。reader.md は読み手、checks.json は確かめたこと、qa.md は読みながらの問答。",
      tags: "explain-html,html",
    });
  } finally {
    rmSync(qaMd, { force: true });
  }
}

function serve(dir, port) {
  // Asking runs claude, sending goes out: only the layer this server put in its pages may ask for them.
  // Another site can't add the header without asking first (CORS), and this server never says yes.
  const token = randomBytes(16).toString("hex");
  const state = join(homedir(), ".cache", "explain-html", basename(dir));
  mkdirSync(state, { recursive: true });
  const body = (req) => new Promise((ok) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { try { ok(JSON.parse(b)); } catch { ok({}); } }); });
  const where = (w) => writeFileSync(join(state, "state.json"), JSON.stringify({ folder: dir, ...w, at: new Date().toISOString() }, null, 2));
  let sending = false;

  const server = createServer(async (req, res) => {
    const path = req.url.split(/[?#]/)[0];
    if (path === "/__explain/ask.js") {
      res.writeHead(200, { "content-type": TYPES[".js"], "cache-control": "no-store" });
      return res.end(readFileSync(join(here, "ask.js")));
    }
    if (path.startsWith("/__explain/")) {
      if (req.method !== "POST" || req.headers["x-explain-token"] !== token) { res.writeHead(403); return res.end("forbidden"); }
      const b = await body(req);
      const page = typeof b.page === "string" && safePath(dir, b.page) ? b.page : "/index.html";
      const at = { page, selector: String(b.selector ?? "").slice(0, 500), text: String(b.text ?? "").slice(0, 500), html: String(b.html ?? "").slice(0, 6000) };
      if (path === "/__explain/here") { where(at); res.writeHead(204); return res.end(); }
      if (path === "/__explain/send") {
        if (sending) { res.writeHead(409); return res.end(JSON.stringify({ error: "送っている途中です" })); }
        sending = true;
        try {
          const r = await sendTopic(dir);
          res.writeHead(200, { "content-type": TYPES[".json"] });
          return res.end(JSON.stringify(r));
        } catch (e) {
          res.writeHead(502, { "content-type": TYPES[".json"] });
          return res.end(JSON.stringify({ error: e.message }));
        } finally {
          sending = false;
        }
      }
      if (path === "/__explain/ask" && typeof b.q === "string" && b.q.trim()) return ask(res, { ...at, q: b.q.trim().slice(0, 2000) });
      res.writeHead(404);
      return res.end();
    }
    const file = safePath(dir, path.endsWith("/") ? path + "index.html" : path);
    if (!file || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end("not found"); }
    const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    res.end(type.startsWith("text/html") ? inject(readFileSync(file, "utf8"), token) : readFileSync(file));
  });

  // The answer streams back as plain text; what the agent reads shows as （Read …）.
  const ask = (res, at) => {
    where(at);
    const pageFile = safePath(dir, at.page);
    const earlier = readQa(dir).filter((e) => e.page === at.page && e.selector === at.selector).slice(-3);
    const prompt = [
      "解説ページ（HTML）を読んでいる人から、ページの一部について質問が来ました。",
      `ページ：${pageFile}（Read で読めます）`,
      `選んだ部分（CSS セレクター ${at.selector}）：\n\`\`\`html\n${at.html}\n\`\`\``,
      `題材のフォルダー ${dir} も読めます。読み手（reader.md）、確かめたこと（checks.json）、調べたコード（repos/）があります。「確かめたか」と聞かれたら、まず checks.json を探す。`,
      "ページに書かれていることの根拠を聞かれたら、ページの中のコメントや出典、repos/ のコードを示す。どこにもないことは、推測だと断る。",
      ...earlier.map((e) => `前の質問：${e.q}\n前の答え：${e.a}`),
      `質問：${at.q}`,
    ].join("\n\n");
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    const child = spawn(process.env.EXPLAIN_CLAUDE ?? "claude", [
      "-p", "--model", process.env.EXPLAIN_MODEL ?? "sonnet", "--effort", "low", "--append-system-prompt", HOW,
      "--tools", "Read,Grep,Glob", "--disallowedTools", "mcp__*", "--permission-mode", "dontAsk", "--add-dir", dir,
      "--settings", '{"disableAllHooks": true}', "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
      "--output-format", "stream-json", "--include-partial-messages", "--verbose",
    ], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(prompt);
    let answer = "";
    let buf = "";
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    child.stdout.on("data", (d) => {
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0; ) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let v;
        try { v = JSON.parse(line); } catch { continue; }
        if (v.type === "stream_event" && v.event?.delta?.type === "text_delta") {
          answer += v.event.delta.text;
          res.write(v.event.delta.text);
        } else if (v.type === "assistant") {
          for (const c of v.message?.content ?? []) if (c.type === "tool_use") res.write(`（${c.name} ${basename(c.input?.file_path ?? c.input?.pattern ?? "")}）\n`);
        } else if (v.type === "result" && v.is_error) res.write(`\n失敗しました：${v.result ?? ""}`);
      }
    });
    // The reader closed the page or asked again: stop the agent.
    res.on("close", () => { if (child.exitCode === null) child.kill(); });
    child.on("close", (code) => {
      if (code && !answer) res.write(`\n失敗しました（${code}）：${err.trim()}`);
      if (answer) appendFileSync(join(dir, "qa.jsonl"), JSON.stringify({ page: at.page, selector: at.selector, text: at.text, q: at.q, a: answer.trim(), at: new Date().toISOString() }) + "\n");
      res.end();
    });
  };

  server.listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}/`));
}

function demo() {
  const root = "/t/topic";
  const cases = [["/index.html", "/t/topic/index.html"], ["/assets/a.png", "/t/topic/assets/a.png"], ["/../etc/passwd", null], ["/%2e%2e/x", null], ["/repos/diagwalk/src/main.rs", null], ["/.artitail.json", null], ["/a/..%2f..%2fx", null], ["/%E0%A4%A", null]];
  for (const [p, want] of cases) if (safePath(root, p) !== want) throw new Error(`safePath ${p}: ${safePath(root, p)}`);
  if (inject("<html><body>x</body></html>", "T") !== '<html><body>x<script src="/__explain/ask.js" data-token="T"></script></body></html>') throw new Error("inject");
  if (!inject("<p>x", "T").endsWith('data-token="T"></script>')) throw new Error("inject without body");
  const d = join(tmpdir(), `explain-html-test-${process.pid}`);
  mkdirSync(join(d, "assets", "img"), { recursive: true });
  mkdirSync(join(d, "repos"), { recursive: true });
  for (const f of ["a.html", "index.html", "assets/img/x.png", "assets/.hidden", "reader.md", "checks.json", "notes.log", "repos/r.rs", "qa.jsonl"]) writeFileSync(join(d, f), "x");
  const names = sendList(d).map(([, n]) => n);
  rmSync(d, { recursive: true });
  if (JSON.stringify(names) !== JSON.stringify(["index.html", "a.html", "assets/img/x.png", "reader.md", "checks.json"])) throw new Error(`sendList: ${names}`);
  console.log("ok");
}

if (process.argv[2] === "--self-test") demo();
else if (process.argv[2] === "--send") {
  const [dir, project, title] = process.argv.slice(3);
  if (!dir) throw new Error("usage: node serve.mjs --send <topic-folder> [project] [title]");
  sendTopic(resolve(dir), { project, title }).then((r) => console.log(`ArtiTail に送りました（v${r.version}）：${r.view}`), (e) => { console.error(e.message); process.exit(1); });
} else if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, port] = process.argv.slice(2);
  if (!dir || !existsSync(join(dir, "index.html"))) throw new Error("usage: node serve.mjs <topic-folder with index.html> [port]");
  serve(realpathSync(resolve(dir)), Number(port ?? 0));
}
