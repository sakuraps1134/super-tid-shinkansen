// ============================================================
// Cloudflare Workers 用 CORS プロキシ
//
// JR東海の新幹線運行情報JSONを取得し、CORSヘッダを付けて返します。
// 許可するファイル:
//   /train_location_info.json
//   /train_info_{種別コード}_{号数}.json
//
// デプロイ方法は README.md を参照してください。
// ============================================================

const UPSTREAM_BASE =
  "https://traininfo.jr-central.co.jp/shinkansen/var/train_info";

// 許可するパス（それ以外は404）
const ALLOWED = [
  /^\/train_location_info\.json$/,
  /^\/train_info_\d+_\d+\.json$/,
];

// アクセスを許可するオリジン。
// 公開後は自分のGitHub Pagesのオリジンに絞ることを推奨します。
// 例: "https://your-name.github.io"
const ALLOW_ORIGIN = "*";

export default {
  async fetch(request) {
    const url = new URL(request.url);

    // プリフライト
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders() });
    }
    if (!ALLOWED.some((re) => re.test(url.pathname))) {
      return new Response("Not Found", { status: 404, headers: corsHeaders() });
    }

    const upstream = UPSTREAM_BASE + url.pathname;
    const res = await fetch(upstream, {
      headers: { "User-Agent": "shinkansen-location-site (personal use)" },
      // 上流への負荷軽減のため短時間キャッシュ
      cf: { cacheTtl: 15, cacheEverything: true },
    });

    const headers = new Headers(corsHeaders());
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("Cache-Control", "public, max-age=15");

    return new Response(res.body, { status: res.status, headers });
  },
};

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOW_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}
