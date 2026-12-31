// ============================================================
// 設定
// Cloudflare Workers にデプロイしたプロキシのURLを設定してください。
// 例: "https://shinkansen-proxy.example.workers.dev"
// 末尾のスラッシュは不要です。
//
// 空文字のままにすると、JR東海のAPIへ直接アクセスを試みます
// （CORSによりブラウザでは通常ブロックされます）。
//
// URLパラメータ ?api=https://... でも上書きできます。
// ============================================================
window.APP_CONFIG = {
  proxyBase: "https://shinkansen-location-api.sakuraps1134.workers.dev",
  refreshIntervalSec: 30,
};
