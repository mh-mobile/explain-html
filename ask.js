// The question layer serve.mjs adds to each page it serves: ? to pick a part of the page and ask about it, and a button
// to send the page to ArtiTail. Kept in a shadow root, so the page's styles and this one's don't touch.
(() => {
  // Not in a frame: the page around it has its own
  if (top !== window) return;
  const token = document.currentScript?.dataset.token ?? "";
  // 403: the server was started again, with another key and token: only its new URL opens the page
  const failed = (r) => new Error(r.status === 403 ? "サーバーが起動し直された。エージェントが出す新しい URL を開いてください" : r.status === 409 ? "前の答えを書いている途中です。少し待ってから聞いてください" : `サーバーの答え ${r.status}`);
  const post = (path, body) => fetch(`/__explain/${path}`, { method: "POST", headers: { "content-type": "application/json", "x-explain-token": token }, body: JSON.stringify(body) });

  const host = document.createElement("div");
  // color-scheme here: all: initial would undo it on :host
  host.style.cssText = "all: initial; color-scheme: light dark; position: fixed; z-index: 2147483647; right: 0; bottom: 0;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
<style>
  * { box-sizing: border-box; font: 14px/1.6 -apple-system, "Hiragino Sans", sans-serif; }
  .bar { position: fixed; right: 16px; bottom: 16px; display: flex; gap: 8px; }
  button { border: 0; border-radius: 999px; padding: 8px 14px; cursor: pointer; background: #1f2937; color: #f9fafb; box-shadow: 0 2px 8px #0005; }
  button.on { background: #2563eb; }
  button:disabled { opacity: .5; cursor: default; }
  .panel { position: fixed; right: 16px; bottom: 64px; width: min(440px, calc(100vw - 32px)); max-height: min(70vh, 640px); overflow: hidden;
    background: Canvas; color: CanvasText; border: 1px solid #8886; border-radius: 12px; padding: 14px; box-shadow: 0 8px 24px #0006; display: none; }
  /* Only the log scrolls: the question box and 閉じる stay in sight */
  .panel.open { display: flex; flex-direction: column; }
  .panel > :not(.log) { flex-shrink: 0; } /* else a long log squeezes them */
  .log { overflow: auto; min-height: 0; flex: 1; margin: 8px -14px -14px; padding: 0 14px 14px; border-top: 1px solid #8884; }
  .what { opacity: .7; font-size: 12px; margin-bottom: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  textarea { width: 100%; min-height: 64px; resize: vertical; border-radius: 8px; padding: 8px; border: 1px solid #8888; background: Field; color: FieldText; font-size: 16px; } /* iOS zooms in below 16px */
  button.close { background: none; color: inherit; border: 1px solid #8888; box-shadow: none; }
  .row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }
  .turn { margin-top: 12px; padding: 10px 12px; border: 1px solid #8886; border-radius: 10px; }
  .head { display: flex; gap: 8px; align-items: center; }
  .turn .where { flex: 1; font-size: 12px; opacity: .6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  button.forget { flex: none; padding: 0 8px; font-size: 12px; background: none; color: inherit; opacity: .6; box-shadow: none; border: 1px solid #8886; }
  .q { font-weight: 600; margin-top: 4px; padding: 6px 10px; border-radius: 8px; background: #2563eb26; white-space: pre-wrap; }
  .a { white-space: pre-wrap; margin-top: 8px; }
  .tool { font-size: 12px; opacity: .55; }
  .note { font-size: 12px; opacity: .7; }
  a { color: #3b82f6; word-break: break-all; }
</style>
<div class="panel" part="panel">
  <div class="what"></div>
  <textarea aria-label="質問" placeholder="ここについて質問（⌘↩ で送る、esc で閉じる）"></textarea>
  <div class="row"><button class="close">閉じる</button><button class="go">聞く</button></div>
  <div class="log" aria-live="polite"></div>
</div>
<div class="panel done">
  <div class="what">読み終えたら、ここで閉じる。書いたことは、元の会話のエージェントに届く（なくてもよい）</div>
  <textarea class="back" aria-label="元の作業に伝えること" placeholder="元の作業に伝えたいこと（分かったこと、直してほしい所など）"></textarea>
  <div class="row"><button class="close">やめる</button><button class="finish">メインに送って閉じる</button></div>
</div>
<div class="bar"><button class="pick" aria-pressed="false" title="押してから、聞きたい所をクリック">? 質問</button><button class="talk" title="これまでの問答を開く・閉じる" hidden></button><button class="send" title="ArtiTail へ送る">ArtiTail へ</button><button class="end" title="読み終えて、元の会話に戻る">終える</button></div>`;
  // On <html>: a transformed body would move fixed things, and a page may rewrite body.innerHTML
  document.documentElement.append(host);
  const $ = (s) => root.querySelector(s);
  const panel = $(".panel");
  const text = $("textarea");
  const log = $(".log");
  const done = $(".done");

  // A CSS path the agent can find again: an id where there is one, else tag:nth-of-type up to it or to body.
  // Up to body, it starts at body: p:nth-of-type(1) alone would find the first p anywhere.
  const pathOf = (el) => {
    const parts = [];
    let e = el;
    for (; e && e !== document.body && e.nodeType === 1; e = e.parentElement) {
      if (e.id) { parts.unshift(`#${CSS.escape(e.id)}`); return parts.join(" > "); }
      const same = [...(e.parentElement?.children ?? [])].filter((c) => c.tagName === e.tagName);
      parts.unshift(same.length > 1 ? `${e.tagName.toLowerCase()}:nth-of-type(${same.indexOf(e) + 1})` : e.tagName.toLowerCase());
    }
    return (e === document.body ? ["body", ...parts] : parts).join(" > "); // <html> itself (below a short body): html
  };

  // Sets one inline style; what it returns puts it back as it was (no style attribute if there was none), so none of
  // this goes into the HTML sent with a question.
  const setStyle = (el, prop, v) => {
    const was = [el.style[prop], el.hasAttribute("style")];
    el.style[prop] = v;
    return () => { el.style[prop] = was[0]; if (!was[1] && !el.getAttribute("style")) el.removeAttribute("style"); };
  };
  let picking = false;
  let unhover = null;
  let uncursor = null;
  let chosen = null; // { selector, text, html }
  const setPicking = (on) => {
    picking = on;
    $(".pick").classList.toggle("on", on);
    $(".pick").setAttribute("aria-pressed", on);
    unhover?.();
    uncursor?.();
    unhover = null;
    // iOS sends clicks on plain text only where the cursor is a pointer
    uncursor = on ? setStyle(document.documentElement, "cursor", "pointer") : null;
  };
  $(".pick").onclick = () => setPicking(!picking);
  addEventListener("mouseover", (e) => {
    if (!picking || e.target === host) return;
    unhover?.();
    unhover = setStyle(e.target, "outline", "2px solid #2563eb");
  }, true);
  addEventListener("click", (e) => {
    if (!picking || e.composedPath().includes(host)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.target;
    setPicking(false);
    chosen = { selector: pathOf(el), text: (el.innerText ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 300), html: el.outerHTML.slice(0, 6000) };
    post("here", { page: location.pathname, ...chosen });
    $(".what").textContent = `選んだ所：${chosen.text || chosen.selector}`;
    done.classList.remove("open");
    panel.classList.add("open");
    text.focus();
  }, true);

  // A question and its answer (or a send) as one box, the newest on top.
  const div = (className, textContent = "") => Object.assign(document.createElement("div"), { className, textContent });
  const turn = (...parts) => { const t = div("turn"); t.append(...parts); return t; };
  // The questions kept (sends aren't questions); the button stays while the log has anything to show
  const count = () => Object.assign($(".talk"), { hidden: !log.children.length, textContent: `問答（${log.querySelectorAll(".turn[data-at]").length}）` });
  const add = (t) => {
    log.prepend(t);
    log.scrollTop = 0; // the new one is on top: show it
    count();
  };
  // Once kept in qa.jsonl (under the time it was asked), a question can be forgotten: here and in the file.
  const keptAt = (t, at) => {
    if (!at) return;
    t.dataset.at = at;
    const b = Object.assign(document.createElement("button"), { className: "forget", textContent: "消す", title: "この問答を消す" });
    b.onclick = async () => {
      if (!confirm("この問答を消しますか？\nqa.jsonl からも消えます（ArtiTail に送った版には残ります）。")) return;
      const r = await post("forget", { at }).catch(() => null);
      if (!r?.ok) return alert(r ? failed(r).message : "サーバーが止まっていないか確かめてください");
      t.remove();
      count();
    };
    t.querySelector(".head").append(b);
    count();
  };
  // What the agent read, a line each （Read x）: dimmed, apart from the answer
  // What the agent read, a line each （Read x）: dimmed, apart from the answer. Only its tools: a line of the answer
  // may well be in brackets too.
  const TOOL = /^（(Read|Grep|Glob) .*）$/;
  const answer = (ad, s) => ad.replaceChildren(...s.split("\n").flatMap((l, i) => [i ? "\n" : "", TOOL.test(l) ? Object.assign(document.createElement("span"), { className: "tool", textContent: l }) : l]));
  const asked = (where, q) => {
    const head = div("head");
    head.append(div("where", `選んだ所：${where}`));
    return turn(head, div("q", q));
  };
  // The questions asked on this page before (kept in qa.jsonl), oldest first so the newest ends on top. The last
  // place asked about is picked again: 問答 then asks about it.
  post("qa", { page: location.pathname }).then((r) => (r.ok ? r.json() : [])).then((qa) => {
    for (const e of qa) {
      const t = asked(e.text || e.selector, e.q);
      t.append(div("a"));
      answer(t.lastChild, e.a);
      add(t);
      keptAt(t, e.at);
    }
    const last = qa.at(-1);
    if (last && !chosen) {
      let html = "";
      try { html = document.querySelector(last.selector)?.outerHTML.slice(0, 6000) ?? ""; } catch {}
      chosen = { selector: last.selector, text: last.text, html };
      $(".what").textContent = `選んだ所：${last.text || last.selector}`;
    }
  }).catch(() => {});
  let asking = null;
  // 消す only if the server kept it: asked, not read from the answer's words (an answer may say 失敗しました itself)
  // The entry kept, null if none, undefined if the server couldn't say.
  const keptHere = (page, at) => (at ? post("qa", { page }).then((x) => (x.ok ? x.json() : Promise.reject())).then((qa) => qa.find((e) => e.at === at) ?? null).catch(() => undefined) : null);
  const ask = async () => {
    const q = text.value.trim();
    if (!chosen) { $(".what").textContent = "先に「? 質問」で選ぶ"; return; }
    if (!q) return;
    asking?.abort();
    asking = new AbortController();
    text.value = "";
    const ad = div("a", "…");
    const t = asked(chosen.text || chosen.selector, q);
    t.append(ad);
    add(t);
    let s = "";
    let keptAs = null; // the time the server keeps it under
    const page = location.pathname; // once: the page may change its path while it answers
    try {
      const r = await fetch("/__explain/ask", { method: "POST", signal: asking.signal, headers: { "content-type": "application/json", "x-explain-token": token }, body: JSON.stringify({ page, ...chosen, q }) });
      if (!r.ok) throw failed(r);
      keptAs = r.headers.get("x-explain-at");
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        s += dec.decode(value, { stream: true });
        answer(ad, s);
      }
      if (await keptHere(page, keptAs)) keptAt(t, keptAs);
    } catch (e) {
      // Asked again: stopped, and kept only if it had ended at the server before that (then all of it, with 消す)
      if (e.name === "AbortError") {
        const kept = await keptHere(page, keptAs);
        if (kept) { answer(ad, kept.a); keptAt(t, keptAs); }
        else answer(ad, `${s}\n（止めました。${kept === null ? "残していません" : "残したかは、開き直すと分かります"}）`);
      }
      else ad.textContent = `聞けませんでした：${e.name === "TypeError" ? "サーバーが止まっていないか確かめてください" : e.message}`;
    }
  };
  $(".go").onclick = ask;
  root.querySelectorAll(".close").forEach((b) => (b.onclick = () => b.closest(".panel").classList.remove("open")));
  // Back to the panel without picking again: it asks about what was picked last.
  $(".talk").onclick = () => { done.classList.remove("open"); panel.classList.toggle("open"); };
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ask(); }
  });
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    if (picking) setPicking(false);
    else root.querySelectorAll(".panel").forEach((p) => p.classList.remove("open"));
  }, true);

  // In the log, not in .what: one line there would cut the URL or the error short
  $(".send").onclick = async () => {
    if (!confirm("このページと、ここでの問答を ArtiTail に送りますか？\n前に送っていれば、同じ成果物の新しい版になります。")) return;
    done.classList.remove("open");
    panel.classList.add("open");
    const said = div("a", "ArtiTail に送っています…");
    add(turn(said));
    // The button says it too: the panel may have been scrolled away from the top
    const button = Object.assign($(".send"), { disabled: true, textContent: "送っています…" });
    try {
      const r = await post("send", {});
      const v = await r.json().catch(() => ({}));
      if (!r.ok) throw v.error ? new Error(v.error) : failed(r);
      const link = Object.assign(document.createElement("a"), { href: v.view, target: "_blank", rel: "noopener", textContent: v.view });
      said.replaceChildren(`ArtiTail に送りました（v${v.version}）：`, link);
    } catch (e) {
      said.textContent = `送れませんでした：${e.name === "TypeError" ? "サーバーが止まっていないか確かめてください" : e.message}`;
    }
    Object.assign(button, { disabled: false, textContent: "ArtiTail へ" });
    log.scrollTop = 0;
  };

  // Done reading: what to tell the conversation goes to return.md, and the server stops. The agent that started it
  // hears it end and reads that, with qa.jsonl.
  $(".end").onclick = () => { panel.classList.remove("open"); done.classList.toggle("open"); $(".back").focus(); };
  $(".finish").onclick = async () => {
    const said = done.querySelector(".what");
    try {
      const r = await post("finish", { text: $(".back").value });
      const v = r.ok ? {} : await r.json().catch(() => ({}));
      if (!r.ok) throw v.error ? new Error(v.error) : failed(r);
      // Only the message is left: nothing here works any more
      done.replaceChildren(div("a", "閉じました。元の会話に戻ってください（エージェントがまとめに入ります）。\nこのタブは閉じてかまいません。"));
      root.querySelectorAll("button").forEach((b) => (b.disabled = true));
    } catch (e) {
      said.textContent = `閉じられませんでした：${e.name === "TypeError" ? "サーバーが止まっていないか確かめてください" : e.message}`;
    }
  };
})();
