import yfinance as yf
import pandas as pd
import numpy as np
import json
import os
from pypfopt import expected_returns, risk_models

# --- 設定 ---
TICKERS = {
    "Stock_JP": "1321.T",    # 日経225
    "Stock_Global": "ACWI",  # 全世界株
    "Stock_US": "VOO",       # S&P500
    "Bond_JP": "2510.T",     # 国内債
    "Bond_Global": "BNDX",   # 海外債(ヘッジ有)
    "Bond_US": "BND",        # 米国債
    "Gold": "GLD", "Silver": "SLV", "Copper": "CPER",
    "Platinum": "PPLT", "Palladium": "PALL",
    "BTC_JPY": "BTC-JPY"     # ビットコイン
}
USDJPY_TICKER = "JPY=X"

# JSONの出力先（Reactアプリが読み込めるpublicフォルダを指定）
# ローカル開発時は 'public/data.json'、本番環境に合わせて調整してください
OUTPUT_FILE = "public/data.json"

def main():
    print("データを取得中...")
    all_tickers = list(TICKERS.values()) + [USDJPY_TICKER]
    
    # データ取得（過去5年）
    raw_data = yf.download(all_tickers, period="5y")['Close']
    
    # 円建て変換ロジック
    prices_jpy = pd.DataFrame()
    fx = raw_data[USDJPY_TICKER]

    for name, ticker in TICKERS.items():
        # データが存在しない場合のガード
        if ticker not in raw_data.columns:
            continue
            
        if ticker.endswith(".T") or ticker == "BTC-JPY":
            prices_jpy[name] = raw_data[ticker]
        else:
            prices_jpy[name] = raw_data[ticker] * fx

    # 欠損値処理
    prices_jpy = prices_jpy.ffill().dropna()

    print("統計データを計算中...")
    # 年率換算の期待リターンと共分散行列を計算
    mu = expected_returns.mean_historical_return(prices_jpy)
    S = risk_models.sample_cov(prices_jpy)

    # --- JSON生成 ---
    # React側で使いやすい形式に整形
    assets_data = []
    asset_names = list(mu.index)
    
    for asset in asset_names:
        # アセットのタイプ判定（簡易的）
        asset_type = 'bond' if 'Bond' in asset else 'stock'
        if asset in ['Gold', 'Silver', 'Copper', 'Platinum', 'Palladium']:
            asset_type = 'commodity'
        elif 'BTC' in asset:
            asset_type = 'crypto'

        assets_data.append({
            "name": asset,
            "type": asset_type,
            "return": mu[asset],          # 年率リターン
            "risk": np.sqrt(S.loc[asset, asset]) # 年率リスク(標準偏差)
        })

    output = {
        "last_updated": pd.Timestamp.now().isoformat(),
        "assets": assets_data,
        "covariance_matrix": S.values.tolist(), # 2次元配列
        "tickers_order": asset_names # 行列の並び順
    }

    # 保存
    os.makedirs(os.path.dirname(OUTPUT_FILE), exist_ok=True)
    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, indent=2)
    
    print(f"完了: {OUTPUT_FILE} を生成しました。")

if __name__ == "__main__":
    main()