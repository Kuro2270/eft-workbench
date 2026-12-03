#!/usr/bin/env node
/*
 * ラットスポットのショート動画に、サイトのそのスポットのページへ案内するコメントを付ける。役割はこれだけ。
 *   動画を見て「場所をもっと詳しく知りたい」と思った人が、見取り図と行き方のあるページへ進めるようにする
 *   （2026年12月3日：サイトの訪問が30日で30件ほど。人が来ている入口はショートなので、そこからつなぐ）。
 *
 *   どの動画に付けるか：rat/data/spots.json の、ショートの URL（videos.short）が入っていて、サイトに載っているスポット
 *     （サイトに載るのは、台本 rat/data/scripts/<スポット>.json があるスポットだけ。site/rat.mjs と同じ決まり。載っていないスポットへは案内しない）。
 *     SPOT（スポットの id）を指定すればそれだけ。空なら全部。
 *   同じ動画に2回は付けない：その動画に、自分のチャンネルが書いた、サイトのアドレス入りのコメントがあれば飛ばす（FORCE=1 なら構わず付ける）。
 *   リンク先：英語のページと日本語のページの、そのスポットの位置（#rat-<id>）。開くと、そのスポットのマップに切り替わる（src/rat-ui.js の openRatHash）。
 *
 *   コメントの「固定」は、YouTube の API ではできない。付けたあと、YouTube Studio → コメント で手で固定する（実行結果のまとめに一覧を出す）。
 *
 *   node sns/yt-comment.mjs              … 付ける
 *   DRY_RUN=1 node sns/yt-comment.mjs    … 付ける内容を見るだけ（鍵が無くても動く）
 * 環境変数：YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN（youtube.mjs）、SPOT、FORCE、DRY_RUN
 */
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { login } from "./youtube.mjs";
import { summary, sleep } from "./bsky.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = process.env.DRY_RUN === "1", FORCE = process.env.FORCE === "1", ONLY = (process.env.SPOT || "").trim();
const SITE = "https://eft-workbench.com";
const SITE_HOST = "eft-workbench.com";               // 付けたコメントかどうかを見分ける目印
const WAIT_MS = Number(process.env.YT_WAIT_MS || 4000);   // コメントとコメントの間（続けざまに書かない）

const readJson = async f => JSON.parse(await readFile(join(ROOT, "rat", "data", f), "utf8"));
const ytId = url => (String(url || "").match(/(?:shorts\/|youtu\.be\/|[?&]v=|embed\/)([\w-]{11})/) || [])[1] || "";

/* コメントの文面。1行目に「押す理由」、その次の行にリンク（アドレスは行を分ける。かっこや句点が後ろに付くと、リンクに巻き込まれるため）。
   チャンネルは英語が主なので英語を先に、その下に日本語のページ */
export function buildComment(sp){
  return [
    "🗺️ Map and route for this spot",
    `${SITE}/rat.en#rat-${sp.id}`,
    "",
    "地図と行き方（日本語）",
    `${SITE}/rat#rat-${sp.id}`
  ].join("\n");
}

async function main(){
  const { spots } = await readJson("spots.json");
  const onSite = s => existsSync(join(ROOT, "rat", "data", "scripts", `${s.id}.json`));
  const list = spots.filter(s => ytId(s.videos && s.videos.short) && onSite(s) && (!ONLY || s.id === ONLY));
  if(ONLY && !list.length) throw new Error(`「${ONLY}」は spots.json に無いか、ショートの URL（videos.short）が入っていないか、サイトに載っていません`);
  const yt = await login();
  if(!yt && !DRY){ console.log("YouTube の鍵（YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN）が無いので、何もしません。"); return; }
  const me = yt ? await yt.channelId() : "";
  const done = [], skipped = [], failed = [];
  for(const sp of list){
    const id = ytId(sp.videos.short), url = `https://youtube.com/shorts/${id}`, text = buildComment(sp);
    try{
      if(yt && !FORCE){
        const has = (await yt.comments(id)).some(c => c.author === me && c.text.includes(SITE_HOST));
        if(has){ console.log(`${sp.id}: もう付いています（${url}）`); skipped.push({ sp, url }); continue; }
      }
      console.log(`${sp.id}: ${DRY ? "付ける内容" : "付けます"}（${url}）\n---\n${text}\n---`);
      if(!DRY){ await yt.comment(id, text); if(list.indexOf(sp) < list.length - 1) await sleep(WAIT_MS); }
      done.push({ sp, url, text });
    }catch(e){
      // 1本だめでも、ほかの動画は続ける。コメントが止められている動画などは、理由を出して飛ばす
      const why = e.reason === "commentsDisabled" ? "この動画はコメントが止められています"
        : e.status === 403 && /insufficient|scope/i.test(e.message) ? "許可にコメントを書く権限がありません（許可を取り直してください）" : e.message;
      console.error(`${sp.id}: 付けられませんでした（${why}）`);
      failed.push({ sp, url, why });
    }
  }
  const md = [`## ショートへの案内コメント${DRY ? "（内容を見るだけ）" : ""}`, ""];
  if(done.length){
    md.push(DRY ? `### 付ける予定（${done.length}本）` : `### 付けました（${done.length}本）。YouTube Studio → コメント で「固定」にしてください`, "");
    for(const d of done) md.push(`- ${d.sp.name_ja}：${d.url}`);
    md.push("", "```", done[0].text, "```", "");
  }
  if(skipped.length){ md.push(`### もう付いている（${skipped.length}本）`, ""); for(const d of skipped) md.push(`- ${d.sp.name_ja}：${d.url}`); md.push(""); }
  if(failed.length){ md.push(`### 付けられなかった（${failed.length}本）`, ""); for(const d of failed) md.push(`- ${d.sp.name_ja}：${d.url}（${d.why}）`); md.push(""); }
  if(!list.length) md.push("ショートの URL が入っているスポットがありません。");
  await summary(md.join("\n"));
  if(failed.length) process.exitCode = 1;
}

if(import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error("コメントに失敗しました:", e.message); process.exit(1); });
