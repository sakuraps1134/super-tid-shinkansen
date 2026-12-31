// ============================================================
// 設定
// Cloudflare Workers プロキシのURL
// URLパラメータ ?api=https://... でも上書きできます。
// ============================================================
window.APP_CONFIG = {
  proxyBase: "https://shinkansen-location-api.sakuraps1134.workers.dev",
  refreshIntervalSec: 30,
};
