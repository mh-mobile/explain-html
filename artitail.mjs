// Sends files to ArtiTail (the owner's artifact viewer, on their tailnet) as one artifact, as a new version of what was
// sent before. Copied from explain-video's steps.mjs (the same sender, other files): when a third explain-* tool comes,
// this file moves into a module they share.
// Sent with curl as diagwalk's P does. Where to: ARTITAIL_URL, else diagwalk's ~/.diagwalk/artitail-url.
// As in diagwalk (where_to), an ARTITAIL_URL set but empty means no URL: the file is read only when it isn't set.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const artitailUrl = () => {
  let u = process.env.ARTITAIL_URL;
  if (u === undefined) try { u = readFileSync(join(homedir(), ".diagwalk", "artitail-url"), "utf8").split("\n")[0]; } catch {}
  u = u?.trim().replace(/\/+$/, "");
  return u && /^https?:\/\/\S+$/.test(u) ? u : null;
};

// -q first: no ~/.curlrc. No proxy: the files go only to ArtiTail. Text with --form-string: -F reads a file for a value
// starting with @ or <. files: [path, name in the artifact].
export const curlArgs = (url, { title, project, id, description, tags }, files) => [
  "-q", "-sS", "--noproxy", "*", "--proto", "=http,https", "--connect-timeout", "5", "--max-time", "600", "-w", "\n%{http_code}",
  "--form-string", `title=${title}`, "--form-string", `description=${description}`, "--form-string", `tags=${tags}`,
  "--form-string", `project=${project}`, ...(id ? ["--form-string", `id=${id}`] : []),
  ...files.flatMap(([path, name]) => ["-F", `file=@${path};filename=${name}`]),
  `${url}/api/artifacts`,
];

// What ArtiTail stored: its id (12 lowercase hex digits), version and viewer URL.
export function artitailReply(code, body) {
  if (code < 200 || code >= 300) throw new Error(`ArtiTail が受け付けない（${code}）：${body.trim().slice(0, 200)}`);
  let v = null;
  try { v = JSON.parse(body); } catch {}
  const [id, version, view] = [v?.artifact?.id, v?.artifact?.version, v?.view_url];
  if (!/^[0-9a-f]{12}$/.test(id ?? "") || !Number.isInteger(version) || typeof view !== "string") throw new Error("ArtiTail の答えが読めない");
  return { id, version, view };
}

// memoFile keeps the id, project and title: the next send is a new version of the same artifact.
export async function send({ memoFile, files, title, defaultTitle, project, description, tags }) {
  const url = artitailUrl();
  if (!url) throw new Error("ArtiTail の URL がない。ARTITAIL_URL に入れるか、~/.diagwalk/artitail-url に書く");
  let memo = {};
  try { if (existsSync(memoFile)) memo = Object(JSON.parse(readFileSync(memoFile, "utf8"))); } catch (e) { throw new Error(`${memoFile} が読めない：${e.message}`); }
  const meta = { title: title || memo.title || defaultTitle, project: project ?? memo.project ?? "", description, tags };
  // curl's -F ends a path at ; and takes , and " as its own
  const odd = files.find(([path, name]) => /[;,"]/.test(path + name));
  if (odd) throw new Error(`送れない名前のファイル：${odd[0]}`);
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
        else fail(new Error(`ArtiTail に届かない（Tailscale はつながっている？）：${err.trim()}`));
      });
    });
  const known = /^[0-9a-f]{12}$/.test(memo.id ?? "") ? memo.id : null;
  let [code, body] = await post(known);
  // Deleted in ArtiTail: a new artifact. Only ArtiTail's own "not found" (a wrong URL's 404 says something else)
  if (known && code === 404 && body.trim() === "not found") [code, body] = await post(null);
  const r = artitailReply(code, body);
  writeFileSync(memoFile, JSON.stringify({ id: r.id, title: meta.title, project: meta.project, view: r.view }, null, 2) + "\n");
  return r;
}
