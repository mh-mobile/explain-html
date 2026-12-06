# explain-html

[English](README.md) | 日本語

理解したいこと（PR、issue、ツールなど）を、インタラクティブな HTML の解説ページにする Claude Code のスキルです。ページは題材に合わせて自由に作ります（一歩ずつ進める図、辿れるコード、試せる操作など）。ページの好きな所を選んで質問できます。

エージェントに `/explain-html <理解したいこと>` と頼むと、次の順に進みます。

1. 何を判断するために読むのかを尋ねる。
2. 題材を調べる。動かして確かめられることは動かし、確かめた内容を記録に残す。
3. ページを書く。
4. 見られる環境では、スマホの幅と暗い画面でも確かめる。
5. ブラウザー（T3 Code ならプレビュー欄）に開く。

ページの「終える」を押すと、エージェントが問答を読んで、分かったことを元の作業に返します。

![問答のパネルを開いた解説ページ](docs/screenshot.png)

> スキルとページの操作は日本語です。[explain-video](https://github.com/mh-mobile/explain-video) の HTML 版です。

## できること

- **好きな所を質問する。** 「? 質問」を押し、ページの聞きたい所をクリックして、質問を書きます。答えるのは `claude -p` です。選んだ所、ページ、題材の記録を読んで答えます。答えは書かれるそばから表示され、その場所に結び付いて残ります。
- **あとで開き直す。** 「問答」で、これまでの問答を一覧できます。問答は `qa.jsonl` に残り、ページを開き直しても出ます。「消す」で 1 件ずつ消せます。
- **ArtiTail に送る（任意）。** [ArtiTail](https://github.com/mh-mobile/artitail) は、自分の Tailscale のネットワークに立てる成果物のビューアーです。URL を設定してあれば、「ArtiTail へ」で、ページ、記録、問答を送ります。2 回目からは同じ成果物の新しい版になります。
- **ページから終える。** 「終える」を押し、元の作業に伝えることを書くと、ページのサーバーが止まります。エージェントはそこから続けます。

作ったものは、手元の `~/.explain-html/<日付>-<題材>/` に残ります。要らなくなったら、フォルダーごと消してください。

### 外に出るもの

- 質問すると `claude -p` が動きます。質問、選んだ所、題材のフォルダーで読んだもの（ページ、`reader.md`、`checks.json`、`repos/` に clone したコード）が、ふつうの Claude Code と同じく Anthropic に送られます。答える側は読むことしかできません（`--restricted`、Read・Grep・Glob、題材のフォルダーだけ）。
- 「ArtiTail へ」は、ページ、`assets/`、`reader.md`、`checks.json`、問答を、設定した ArtiTail の URL に送ります。URL がなければ何も送りません。これらのファイルに秘密を書かないでください。答えは `claude -p` が `repos/` で読んだコードを引くことがあります。そのコードに秘密があれば、送る前に答えを見てください。

ページは `serve.mjs` が配信し、手元（127.0.0.1）でだけ受け付けます。開けるのは、エージェントが表示する URL からだけです。この URL には、起動のたびに作られる鍵（`?k=...`）が付いていて、ブラウザーが cookie に覚えます。サーバーが起動し直したら、新しく表示された URL を開いてください（開いているタブを読み込み直すだけでは開けません）。質問するには、さらに、ページだけが持つトークンが要ります。`Host` が違う要求は断ります。ページは、ほかのサイトから読み込めず、`fetch` で送ることもできません（リンクでの移動は止めません）。答えは 5 分で止まります。

## 要るもの

- macOS。Linux は試していません（`open` の代わりに `xdg-open` を使います）。
- [Claude Code](https://claude.com/claude-code)（2.1 で試しました。質問には `claude` が答えます。Claude の利用枠を使います）
- Node.js 18 以上（22 で試しました）
- ArtiTail に送るには、その URL（`ARTITAIL_URL` か `~/.diagwalk/artitail-url`。diagwalk と同じ。空の `ARTITAIL_URL` は URL なし）と curl

## 入れ方

```sh
git clone https://github.com/mh-mobile/explain-html.git ~/explain-html
mkdir -p ~/.claude/skills && ln -s ~/explain-html ~/.claude/skills/explain-html
```

新しい Claude Code のセッションで、`/explain-html` に続けて題材を打ちます。

消すときは、リンク、`~/explain-html`、`~/.explain-html/`（作ったページも入っています）、`~/.cache/explain-html/` を消します。

Codex でも使えるはずです（codex-cli 0.167 で、スキルを見つけて読めることは確かめました。最後まで通しては試していません）。`~/.agents/skills` にリンクし、`$explain-html` で呼びます。作業の場所の外への書き込みやネットへの接続では、Codex が許可を求めます。

## ファイル

- `SKILL.md`：エージェントが従う手順
- `serve.mjs`：題材のフォルダーを配信し、質問に答える。`node serve.mjs --self-test` で自己テストを流せます。
- `ask.js`：サーバーがページに差し込む、質問のパネル
- `artitail.mjs`：ファイルをまとめて 1 つの成果物として ArtiTail に送る（explain-video と同じファイル）

## 謝辞

場所に結び付けて質問し、本筋に戻るという考え方は、[understand-mode](https://github.com/fkubota/understand-mode) と [diagwalk](https://github.com/mh-mobile/diagwalk) から借りました。コードは写していません。

## ライセンス

MIT または Apache-2.0 のどちらかを選べます。
