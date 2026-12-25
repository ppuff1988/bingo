# 拼狗拼狗：賓果賓果開獎統計

台灣彩券賓果賓果（Bingo Bingo）開獎資料統計工具。無任何 npm 相依套件。

## 用 Docker 啟動

```bash
docker compose up -d --build
```

開啟 <http://localhost:8081>。要換對外的埠號：`BINGO_PORT=9000 docker compose up -d`。
開獎快取存放在 `bingo-cache` volume，重建容器不會遺失。

## 直接用 Node 啟動

需要 [Node.js](https://nodejs.org/) 26 以上（專案附 `.nvmrc`，可執行 `nvm install && nvm use`）。

```bash
npm start      # 啟動，預設 http://localhost:8081
npm run dev    # 檔案變更自動重啟
npm test       # 執行測試
```

| 環境變數 | 預設 | 說明 |
|------|------|------|
| `PORT` | `8081` | 監聽埠號 |
| `HOST` | `0.0.0.0` | 監聽位址 |

## 正式站：Cloudflare Pages

<https://bingo.sportify.tw> 是純靜態部署，發布目錄為 `public/`，不需要建置指令。
沒有 `server.js`，開獎資料由訪客的瀏覽器直接向台灣彩券公開 API 讀取。
`public/_headers` 與 `public/404.html` 由 Pages 使用。

## 功能

| 功能 | 說明 |
|------|------|
| 最新一期 | 20 個開獎號碼、超級獎號與下一期倒數 |
| 號碼盤 | 1–80 號開出次數熱度，點選即加入「我的號碼」 |
| 連帶號碼 | 我的號碼開出時，同期還常出現哪些號碼 |
| 冷熱排行 | 最常、最少、最久未開出的號碼 |
| 玩法試算與產號 | 設定星數、倍數、期數、組數，計算精確機率並產生不重複號碼組；自動偵測當日加碼獎金 |
| 參考選號 | 20 個候選號碼與 5 組三星組合 |
| 開獎分佈 | 期數 × 號碼矩陣，可全螢幕 |
| 對獎 | 列出指定期數區間內我的號碼每期中幾個 |

## 專案結構

```
server.js              靜態檔案與 /api/bingo 快取代理
public/                唯一對外公開的目錄
  js/schedule.js       開獎時程與快取規則（前後端共用）
  js/stats.js          統計函式
  js/play.js           獎金表、機率計算與產號
  js/data.js           資料載入與瀏覽器快取
  js/app.js            畫面
test/                  node:test 測試
```

## 快取規則

- 當天：該開的期數還沒到齊才向台灣彩券查詢，同一天最短間隔 30 秒。
- 過去日期：當天結束後取得的資料視為最終結果，永久保留。
- 台灣彩券無法連線時，回傳最後一次成功取得的資料。
