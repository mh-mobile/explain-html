// Sends files to ArtiTail (the owner's artifact viewer, on their tailnet) as one artifact, as a new version of what was
// sent before. The same file is in explain-video and explain-html: change both (skills are installed by cloning one
// repo, so there is no package to share it from). Sent with curl as diagwalk's P does.
// Where to: ARTITAIL_URL, else diagwalk's ~/.diagwalk/artitail-url. As in diagwalk (where_to), an ARTITAIL_URL set but
// empty means no URL: the file is read only when it isn't set.
import { spawn } from "node:child_process";
import { closeSync, constants, lstatSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

// http(s), a host and maybe a path: a query, #fragment or user:pass@ would go into every URL made from it.
export const checkUrl = (u) => {
  let x;
  try { x = new URL(u); } catch { return null; }
  if (!/^https?:$/.test(x.protocol) || x.search || x.hash || x.username || x.password || /[?#\s]/.test(u)) return null;
  return `${x.origin}${x.pathname}`.replace(/\/+$/, "");
};

export const artitailUrl = () => {
  let u = process.env.ARTITAIL_URL;
  if (u === undefined) try { u = readFileSync(join(homedir(), ".diagwalk", "artitail-url"), "utf8").split("\n")[0]; } catch {}
  return u?.trim() ? checkUrl(u.trim()) : null;
};

// -q first: no ~/.curlrc. -g: [ ] and { } in the URL are not ranges to post to several times. No proxy: the files go
// only to ArtiTail. Text with --form-string: -F reads a file for a value starting with @ or <. files: [path, name in
// the artifact]; the first is what the viewer opens.
export const curlArgs = (url, { title, project, id, description, tags }, files) => [
  "-q", "-g", "-sS", "--noproxy", "*", "--proto", "=http,https", "--connect-timeout", "5", "--max-time", "600", "-w", "\n%{http_code}",
  "--form-string", `title=${title}`, "--form-string", `description=${description}`, "--form-string", `tags=${tags}`,
  "--form-string", `project=${project}`, ...(id ? ["--form-string", `id=${id}`] : []),
  ...files.flatMap(([path, name]) => ["-F", `file=@${path};filename=${name}`]),
  `${url}/api/artifacts`,
];

// Another program's text in an error: printed in a terminal, so no control characters (an escape sequence there can
// retitle it or write the clipboard).
const plain = (s) => String(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");

// What ArtiTail stored: its id (12 lowercase hex digits), version and viewer URL (http(s) on ArtiTail's own origin: it
// becomes a link and is printed in a terminal). origin: where it was sent.
export function artitailReply(code, body, origin) {
  if (code < 200 || code >= 300) throw new Error(`ArtiTail が受け付けない（${code}）：${plain(body.trim().slice(0, 200))}`);
  let v = null;
  try { v = JSON.parse(body); } catch {}
  const [id, version, view] = [v?.artifact?.id, v?.artifact?.version, v?.view_url];
  if (!/^[0-9a-f]{12}$/.test(id ?? "") || !Number.isInteger(version) || !/^https?:\/\/[^\s\x00-\x1f\x7f-\x9f]+$/.test(view ?? "")) throw new Error("ArtiTail の答えが読めない");
  if (origin && new URL(view).origin !== origin) throw new Error("ArtiTail の答えの URL が、送った先と違うサイトを指している");
  return { id, version, view };
}

// memoFile keeps the id, project and title: the next send is a new version of the same artifact.
export async function send({ memoFile, files, title, defaultTitle, project, description, tags }) {
  const url = artitailUrl();
  if (!url) throw new Error(process.env.ARTITAIL_URL?.trim() === "" ? "ARTITAIL_URL が空になっている（空は URL なし。~/.diagwalk/artitail-url を使うなら、ARTITAIL_URL を消す）" : "ArtiTail の URL がない（または http(s)://ホスト/パス の形でない）。ARTITAIL_URL に入れるか、~/.diagwalk/artitail-url に書く");
  // The memo is read and written as itself: a link there (in a folder from someone else) could point at any file.
  const kind = lstatSync(memoFile, { throwIfNoEntry: false });
  if (kind && !kind.isFile()) throw new Error(`${plain(memoFile)} がふつうのファイルでない（リンクなど）`);
  let memo = {};
  try { if (kind) memo = Object(JSON.parse(readFileSync(memoFile, "utf8"))); } catch (e) { throw new Error(`${plain(memoFile)} が読めない：${plain(e.message)}`); } // the parse error quotes the file
  const meta = { title: title || memo.title || defaultTitle, project: project ?? memo.project ?? "", description, tags };
  // curl's -F ends a path at ; and takes , and " as its own
  const odd = files.find(([path, name]) => /[;,"]/.test(path + name));
  if (odd) throw new Error(`送れない名前のファイル：${plain(odd[0])}`);
  const post = (id) =>
    new Promise((ok, fail) => {
      const p = spawn("curl", curlArgs(url, { ...meta, id }, files), { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      p.stdout.setEncoding("utf8");
      p.stderr.setEncoding("utf8");
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      p.on("error", fail);
      p.on("close", () => {
        const i = out.lastIndexOf("\n");
        const code = Number(out.slice(i + 1));
        if (code) ok([code, out.slice(0, i)]);
        else fail(new Error(`ArtiTail に届かない（Tailscale はつながっている？）：${plain(err.trim())}`));
      });
    });
  const known = /^[0-9a-f]{12}$/.test(memo.id ?? "") ? memo.id : null;
  let [code, body] = await post(known);
  // Deleted in ArtiTail: a new artifact. Only ArtiTail's own "not found" (a wrong URL's 404 says something else)
  if (known && code === 404 && body.trim() === "not found") [code, body] = await post(null);
  const r = artitailReply(code, body, new URL(url).origin);
  const fd = openSync(memoFile, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
  try { writeSync(fd, JSON.stringify({ id: r.id, title: meta.title, project: meta.project, view: r.view }, null, 2) + "\n"); } finally { closeSync(fd); }
  return r;
}

// Run by serve.mjs's and steps.mjs's --self-test.
export async function demo() {
  const bad = (f, x, what) => { try { f(x); } catch { return; } throw new Error(`${what} took ${x}`); };
  if (checkUrl("https://h.example:8080/a/") !== "https://h.example:8080/a" || checkUrl("http://h") !== "http://h") throw new Error("checkUrl: good");
  for (const u of ["http://h/?x=1", "http://h/?", "http://h/#a", "http://h#", "http://u:p@h", "http://u@h/", "http://h/a b", "file:///etc", "javascript:alert(1)", "h.example"]) if (checkUrl(u) !== null) throw new Error(`checkUrl took ${u}`);
  const a = curlArgs("https://a.example", { title: "T", project: "p", id: "0123456789ab", description: "d", tags: "t" }, [["/v/x.mp4", "x.mp4"], ["/v/x.src/A.tsx", "src/A.tsx"]]);
  if (a[0] !== "-q" || !a.includes("-g") || a.at(-1) !== "https://a.example/api/artifacts" || !a.includes("id=0123456789ab") || a.indexOf("file=@/v/x.mp4;filename=x.mp4") > a.indexOf("file=@/v/x.src/A.tsx;filename=src/A.tsx")) throw new Error(`curlArgs: ${a}`);
  if (curlArgs("u", { title: "T", project: "" }, []).some((x) => x.startsWith("id="))) throw new Error("curlArgs: id");
  const r = artitailReply(201, '{"artifact":{"id":"0123456789ab","version":2},"view_url":"https://a/v"}');
  if (r.id !== "0123456789ab" || r.version !== 2 || r.view !== "https://a/v") throw new Error(`artitailReply: ${JSON.stringify(r)}`);
  for (const body of ['{"artifact":{"id":"0123456789ab","version":2},"view_url":"javascript:alert(1)"}', '{"artifact":{"id":"0123456789ab","version":2},"view_url":"https://a/\\u001b]0;x"}', '{"artifact":{"id":"x","version":2},"view_url":"https://a/v"}', "nope"])
    bad((b) => artitailReply(201, b), body, "artitailReply");
  bad((b) => artitailReply(500, b), "{}", "artitailReply 500");
  bad((o) => artitailReply(201, '{"artifact":{"id":"0123456789ab","version":2},"view_url":"https://evil.example/a"}', o), "https://a", "artitailReply other origin");
  if (artitailReply(201, '{"artifact":{"id":"0123456789ab","version":2},"view_url":"https://a/v"}', "https://a").view !== "https://a/v") throw new Error("artitailReply same origin");
  try { artitailReply(500, "\x1b]52;c;eA==\x07x"); } catch (e) { if (/[\x00-\x1f]/.test(e.message)) throw new Error(`artitailReply printed ${JSON.stringify(e.message)}`); }
  const env = { HOME: process.env.HOME, ARTITAIL_URL: process.env.ARTITAIL_URL };
  try {
    process.env.HOME = "/nonexistent-explain-test";
    for (const [v, want] of [["http://h.example/", "http://h.example"], ["", null], ["  ", null], ["http://u:p@h", null]]) {
      process.env.ARTITAIL_URL = v;
      if (artitailUrl() !== want) throw new Error(`artitailUrl ${JSON.stringify(v)}: ${artitailUrl()}`);
    }
    // What the folder holds comes back in errors without control characters; both fail before curl runs.
    process.env.ARTITAIL_URL = "http://h.example";
    const dir = mkdtempSync(join(tmpdir(), "artitail-test-"));
    try {
      writeFileSync(join(dir, "m.json"), "\x1b]0;x\x07{");
      for (const [memoFile, files] of [[join(dir, "m.json"), []], [join(dir, "none.json"), [["/a\x1b]0;x\x07;b", "b"]]]]) {
        const e = await send({ memoFile, files, description: "", tags: "" }).then(() => null, (e) => e);
        if (!e || /[\x00-\x1f]/.test(e.message)) throw new Error(`send printed ${JSON.stringify(e?.message)}`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } finally {
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
