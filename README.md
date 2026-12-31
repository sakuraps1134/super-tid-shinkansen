# 東海道・山陽新幹線 列車走行位置サイト

東京〜博多の列車走行位置を縦型路線図で表示する、ビルド不要の静的サイトです。
GitHub Pages での公開を想定しています。

## 機能

- 東京〜博多を1画面に縦スクロール表示（スマホ優先、ライトモード）
- 駅ごとに青枠ボックス＋駅名プレート（オレンジライン、上り/下り表示）
- 駅ボックス内は番線ごとのセル表示で、どの番線にいるか一目で分かる
- 駅間は上り・下りの破線矢印の左右に列車を配置
- 列車は進行方向を向いた五角形アイコン＋愛称・号数・編成番号で表示
  （編成番号は個別列車APIから取得し、当日分をブラウザにキャッシュ）
  （のぞみ=黄、ひかり=赤、こだま=青、さくら=ピンク、みずほ=紫、つばめ=緑）
- 遅延列車には「+○分」バッジ表示
- フォントは Zen Maru Gothic（Google Fonts）
- 列車タップで詳細ポップアップ
  - 列車番号（4桁+A、例: 9399A）、号数は4桁の下3桁
  - 始発・終着と時刻、現在の位置、遅延、編成名
  - 前後の担当列車
  - 運転区間（回送区間を含む。鳥飼車両基地・博多総合車両基地・熊本総合車両所も表示）
  - 停車駅・到着発車時刻・通過駅・発車済/停車中/予定の状態
  - 運休区間がある場合は表示
- 30秒ごとの自動更新（スクロール位置は保持）＋手動更新ボタン
- スマホでも番線セルが枠内に収まり、横スクロールは発生しません

## ファイル構成

```
index.html      画面
css/style.css   スタイル
js/config.js    設定（プロキシURL・更新間隔）
js/app.js       本体ロジック
worker.js       Cloudflare Workers 用 CORS プロキシ
```

## セットアップ

APIはCORSヘッダを返さないため、GitHub Pagesから直接取得できません。
無料の Cloudflare Workers をプロキシとして挟みます。

### 1. Cloudflare Workers にプロキシをデプロイ

1. [Cloudflare](https://dash.cloudflare.com/) にログインし、
   「Workers & Pages」→「Create」→「Create Worker」で新規Workerを作成
2. エディタに `worker.js` の内容を貼り付けて「Deploy」
3. 発行されたURL（例: `https://xxxx.your-name.workers.dev`）を控える
4. （推奨）公開後は `worker.js` の `ALLOW_ORIGIN` を自分の
   GitHub Pages のオリジン（例: `https://your-name.github.io`）に
   変更して再デプロイ

### 2. プロキシURLを設定

`js/config.js` の `proxyBase` にWorkerのURLを設定します。

```js
window.APP_CONFIG = {
  proxyBase: "https://shinkansen-location-api.sakuraps1134.workers.dev",
  refreshIntervalSec: 30,
};
```

### 3. GitHub Pages で公開

1. このフォルダの中身をGitHubリポジトリに push
2. リポジトリの Settings → Pages → Branch を `main` / `(root)` に設定
3. 公開URLにアクセスして表示を確認

## ローカルでの確認

プロキシをデプロイ済みであれば、ローカルサーバーでも確認できます。

```bash
python3 -m http.server 8000
# http://localhost:8000 を開く
```

URLパラメータでプロキシURLを一時的に上書きもできます。

```
http://localhost:8000/?api=https://xxxx.your-name.workers.dev
```

## データについて

- 位置情報: `train_location_info.json`
  （`atStation` = 駅停車中、`betweenStation` = 駅間走行中。
  駅間の `station` は「最後に発車・通過した駅」として扱っています）
- 列車詳細: `train_info_{種別コード}_{号数}.json`
- 駅コード14 = 鳥飼車両基地、60 = 熊本総合車両所として表示します
- 意味が未確定の項目（`expectation`、`remark`、`sot` など）は表示していません

## 注意

- 本サイトは非公式です。データの利用にあたっては、提供元の利用条件を
  ご確認のうえ、自己責任でご利用ください。
- プロキシは上流へ15秒キャッシュを効かせ、負荷を抑えています。
  更新間隔を極端に短くしないでください。
