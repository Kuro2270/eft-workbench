/* YouTube とのやり取り（ログイン・API）。役割はこれだけ。
   ショートへの案内コメント（yt-comment.mjs）で使う。
   環境変数：YT_CLIENT_ID, YT_CLIENT_SECRET … Google Cloud の OAuth クライアント（種類は「デスクトップ アプリ」）
             YT_REFRESH_TOKEN             … Rat of Tarkov のチャンネルが出した許可（コメントを書く権限 youtube.force-ssl つき）
             YT_BASE, YT_TOKEN_URL        … 確認用（作り物のサーバーに向ける）
   鍵や許可は、ここでは画面にもログにも出さない（このリポジトリは公開なので、実行のログも誰でも見られる） */
const BASE = process.env.YT_BASE || "https://www.googleapis.com/youtube/v3";
const TOKEN_URL = process.env.YT_TOKEN_URL || "https://oauth2.googleapis.com/token";

/* ログインして、API を呼ぶための道具を返す。鍵が無ければ null */
export async function login(){
  const ID = process.env.YT_CLIENT_ID, SECRET = process.env.YT_CLIENT_SECRET, REFRESH = process.env.YT_REFRESH_TOKEN;
  if(!ID || !SECRET || !REFRESH) return null;
  const r = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: ID, client_secret: SECRET, refresh_token: REFRESH, grant_type: "refresh_token" }) });
  const j = await r.json().catch(() => ({}));
  if(!r.ok || !j.access_token) throw new Error(`YouTube のログインに失敗 HTTP ${r.status}: ${j.error || ""} ${j.error_description || ""}`.trim());
  const token = j.access_token;

  /* API を呼ぶ。失敗したときは、YouTube が返した理由（reason）を付けて投げる */
  async function api(path, init = {}){
    const res = await fetch(`${BASE}/${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => ({}));
    if(!res.ok){
      const e = (body.error && body.error.errors && body.error.errors[0]) || {};
      const err = new Error(`${path.split("?")[0]} HTTP ${res.status}: ${e.reason || ""} ${(body.error && body.error.message) || ""}`.trim());
      err.status = res.status; err.reason = e.reason || "";
      throw err;
    }
    return body;
  }
  /* 自分のチャンネルの id */
  async function channelId(){
    const d = await api("channels?part=id&mine=true");
    return (d.items && d.items[0] && d.items[0].id) || "";
  }
  /* 動画のコメント（返信でない、いちばん上のもの）を新しい順に。[{ author（チャンネルの id）, text }]。多い動画は、新しい 300 件まで */
  async function comments(videoId){
    const out = []; let page = "";
    for(let i = 0; i < 3; i++){
      const d = await api(`commentThreads?part=snippet&videoId=${encodeURIComponent(videoId)}&maxResults=100&order=time&textFormat=plainText${page ? "&pageToken=" + encodeURIComponent(page) : ""}`);
      for(const it of d.items || []){
        const s = (it.snippet && it.snippet.topLevelComment && it.snippet.topLevelComment.snippet) || {};
        out.push({ author: (s.authorChannelId && s.authorChannelId.value) || "", text: s.textOriginal || s.textDisplay || "" });
      }
      if(!d.nextPageToken) break;
      page = d.nextPageToken;
    }
    return out;
  }
  /* 動画にコメントを付ける（返信でない、いちばん上のコメント） */
  const comment = (videoId, text) => api("commentThreads?part=snippet", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } } }) });

  return { api, channelId, comments, comment };
}
