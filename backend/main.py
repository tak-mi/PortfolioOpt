import yfinance as yf
import pandas as pd
import numpy as np
import json
import os
from pypfopt import expected_returns, risk_models

# --- 設定 ---
TICKERS = {
    # --- 株式 (MAXIS) ---
    "Stock_JP": "1348.T",
    "Stock_Global": "2559.T",
    "Stock_US": "2558.T",
    
    # --- 債券 (ヘッジなしで統一) ---
    "Bond_JP": "2510.T",     # 国内債券
    "Bond_Global": "2512.T", # 先進国債券 (ヘッジなし)
    "Bond_US": "1655.T",     # ★変更: 米国債券 (iShares ヘッジなし)
                             # ※MAXISには「米国債ヘッジなし」の定番がないためiShares(1655)を使用
    
    # --- 貴金属 ---
    "Gold": "1540.T",
    "Silver": "1542.T",
    "Platinum": "1541.T",
    "Palladium": "1543.T",
    "Copper": "1693.T",
    
    "BTC_JPY": "BTC-JPY"
}
USDJPY_TICKER = "JPY=X"
OUTPUT_FILE = "public/data.json"

def main():
    print("データを取得中...")
    all_tickers = list(TICKERS.values()) + [USDJPY_TICKER]
    
    # 1. データ取得 (日次データ)
    # auto_adjust=True で配当調整済みのデータを取得
    raw_data = yf.download(all_tickers, period="5y", auto_adjust=True)['Close']
    
    # 2. 円建てへの変換
    prices_jpy = pd.DataFrame()
    fx = raw_data[USDJPY_TICKER]

    for name, ticker in TICKERS.items():
        if ticker not in raw_data.columns:
            continue
            
        # 日本株や円建て資産はそのままでOK
        if ticker.endswith(".T") or ticker == "BTC-JPY":
            prices_jpy[name] = raw_data[ticker]
        else:
            # ドル建て資産は円換算
            prices_jpy[name] = raw_data[ticker] * fx

    # 欠損値処理
    prices_jpy = prices_jpy.ffill().dropna()

    # ★★★ ここが修正ポイント ★★★
    print("データを月次リサンプリング中...")
    # 'ME' (Month End) で月末時点のデータだけを抜き出す
    monthly_prices = prices_jpy.resample('ME').last()

    print("統計データを計算中 (月次ベース)...")
    # 3. 統計計算
    # frequency=12 を指定して「これは月次データですよ（年12回）」と教える
    mu = expected_returns.mean_historical_return(monthly_prices, frequency=12)
    S = risk_models.sample_cov(monthly_prices, frequency=12)

    # --- JSON生成 (以下は変更なし) ---
    assets_data = []
    asset_names = list(mu.index)
    
    for asset in asset_names:
        asset_type = 'bond' if 'Bond' in asset else 'stock'
        if asset in ['Gold', 'Silver', 'Copper', 'Platinum', 'Palladium']:
            asset_type = 'commodity'
        elif 'BTC' in asset:
            asset_type = 'crypto'

        assets_data.append({
            "name": asset,
            "type": asset_type,
            "return": mu[asset],
            "risk": np.sqrt(S.loc[asset, asset])
        })

    output = {
        "last_updated": pd.Timestamp.now().isoformat(),
        "assets": assets_data,
        "covariance_matrix": S.values.tolist(),
        "tickers_order": asset_names
    }

    os.makedirs(os.path.dirname(OUTPUT_FILE), exist_ok=True)
    with open(OUTPUT_FILE, "w") as f:
        json.dump(output, f, indent=2)
    
    print(f"完了: {OUTPUT_FILE} を生成しました。")

if __name__ == "__main__":
    main()