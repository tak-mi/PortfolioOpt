import React, { useState, useEffect, useMemo } from 'react';
import { ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { multiply, dot } from 'mathjs';

// --- 定数定義: 銘柄名マッピングとグルーピング ---
const ASSET_INFO = {
  "Stock_JP":     { name: "日本株 (MAXIS TOPIX)", ticker: "1348" },
  "Stock_Global": { name: "全世界株 (MAXIS オルカン)", ticker: "2559" },
  "Stock_US":     { name: "米国株 (MAXIS S&P500)", ticker: "2558" },
  
  "Bond_JP":      { name: "国内債券 (2510)", ticker: "2510" },
  "Bond_Global":  { name: "先進国債券 (MAXIS ヘッジ無)", ticker: "2512" },
  "Bond_US":      { name: "米国債券 (iShares ヘッジ無)", ticker: "1655" }, 
  
  "Gold":         { name: "金 (純金信託)", ticker: "1540" },
  "Silver":       { name: "銀 (純銀信託)", ticker: "1542" },
  "Copper":       { name: "銅 (WisdomTree)", ticker: "1693" },
  "Platinum":     { name: "プラチナ (純プラチナ信託)", ticker: "1541" },
  "Palladium":    { name: "パラジウム (純パラジウム信託)", ticker: "1543" },
  "BTC_JPY":      { name: "ビットコイン", ticker: "BTC" }
};

const ASSET_GROUPS = {
  stocks: {
    title: "株式",
    color: "#3b82f6", // Blue
    ids: ["Stock_JP", "Stock_Global", "Stock_US"]
  },
  bonds: {
    title: "債券",
    color: "#22c55e", // Green
    ids: ["Bond_JP", "Bond_Global", "Bond_US"]
  },
  metals: {
    title: "貴金属",
    color: "#cbd5e1", // Gray
    ids: ["Gold", "Silver", "Copper", "Platinum", "Palladium"]
  },
  crypto: {
    title: "暗号資産",
    color: "#f7931a", // bitcoin Orange
    ids: ["BTC_JPY"]
  }
};

const App = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  
  // データ保持
  const [marketData, setMarketData] = useState({
    assets: [],
    covarianceMatrix: [],
    tickersOrder: []
  });

  // ユーザー操作 State
  const [userWeights, setUserWeights] = useState({});
  const [enabledAssets, setEnabledAssets] = useState(new Set());
  const [targetReturn, setTargetReturn] = useState(5.0);

  // --- 1. データ取得と初期設定 ---
  useEffect(() => {
    fetch(process.env.PUBLIC_URL + '/data.json')
      .then(res => {
        if (!res.ok) throw new Error("データの読み込みに失敗しました");
        return res.json();
      })
      .then(data => {
        setMarketData({
          assets: data.assets,
          covarianceMatrix: data.covariance_matrix,
          tickersOrder: data.tickers_order
        });
        
        // 初期ターゲット資産 (GPIF風の4資産)
        const targetAssets = ["Stock_JP", "Stock_Global", "Bond_JP", "Bond_Global"];
        
        // 1. 指定した4つだけを「有効(チェック済み)」にする
        const initialEnabled = new Set(targetAssets);
        setEnabledAssets(initialEnabled);
        
        // 2. 指定した4つに「25%ずつ」配分し、他は0にする
        const initialWeights = {};
        data.assets.forEach(a => {
          if (targetAssets.includes(a.name)) {
            initialWeights[a.name] = 25.0;
          } else {
            initialWeights[a.name] = 0;
          }
        });
        setUserWeights(initialWeights);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setError(err.message);
        setLoading(false);
      });
  }, []);

  // --- 2. 計算ロジック ---
  const calculatePortfolioStats = (weightsDict) => {
    if (!marketData.assets.length) return { return: 0, risk: 0 };

    const weightsVector = marketData.tickersOrder.map(name => (weightsDict[name] || 0) / 100);
    const returnsVector = marketData.tickersOrder.map(name => {
      const asset = marketData.assets.find(a => a.name === name);
      return asset ? asset.return : 0;
    });

    const pReturn = dot(weightsVector, returnsVector);

    try {
      const wT_Sigma = multiply(weightsVector, marketData.covarianceMatrix);
      const variance = dot(wT_Sigma, weightsVector);
      return { 
        return: pReturn * 100, 
        risk: Math.sqrt(variance) * 100 
      };
    } catch (e) {
      console.error(e);
      return { return: 0, risk: 0 };
    }
  };

  const currentPortfolio = useMemo(() => {
    return calculatePortfolioStats(userWeights);
  }, [userWeights, marketData]);

  // --- 3. 効率的フロンティア & シミュレーション ---
  const simulationPoints = useMemo(() => {
    if (loading || !marketData.assets.length) return [];
    const points = [];
    const activeTickers = marketData.tickersOrder.filter(name => enabledAssets.has(name));
    if (activeTickers.length === 0) return [];

    // 1. 各資産単独（100%）
    activeTickers.forEach(name => {
      let singleWeights = {};
      activeTickers.forEach(t => {
        singleWeights[t] = (t === name) ? 100 : 0;
      });
      const stats = calculatePortfolioStats(singleWeights);
      points.push({ ...stats, weights: singleWeights });
    });

    // 2. ランダムシミュレーション (描画用)
    for (let i = 0; i < 200; i++) {
      let randomWeights = {};
      let wList = Array.from({ length: activeTickers.length }, () => Math.random());
      const total = wList.reduce((a, b) => a + b, 0);
      activeTickers.forEach((name, idx) => {
        randomWeights[name] = (wList[idx] / total) * 100;
      });
      const stats = calculatePortfolioStats(randomWeights);
      points.push({ ...stats, weights: randomWeights });
    }
    return points;
  }, [marketData, enabledAssets, loading]);

// --- 4. 最適化ソルバー ---
  const solveOptimalPortfolio = (targetReturnPercent) => {
    const activeTickers = marketData.tickersOrder.filter(name => enabledAssets.has(name));
    if (activeTickers.length === 0) return null;
    
    const numAssets = activeTickers.length;
    let candidates = [];

    // 4資産以下なら全探索 (Grid Search)
    if (numAssets <= 4) {
      
      if (numAssets === 1) {
        // 1資産
        const w = {};
        w[activeTickers[0]] = 100;
        candidates.push(w);

      } else if (numAssets === 2) {
        // 2資産ループ
        for (let i = 0; i <= 100; i++) {
          const w = {};
          w[activeTickers[0]] = i;
          w[activeTickers[1]] = 100 - i;
          candidates.push(w);
        }

      } else if (numAssets === 3) {
        // 3資産ループ
        for (let i = 0; i <= 100; i++) {
          for (let j = 0; j <= 100 - i; j++) {
            const w = {};
            w[activeTickers[0]] = i;
            w[activeTickers[1]] = j;
            w[activeTickers[2]] = 100 - i - j;
            candidates.push(w);
          }
        }

      } else if (numAssets === 4) {
        // 4資産ループ
        for (let i = 0; i <= 100; i++) {
          for (let j = 0; j <= 100 - i; j++) {
            for (let k = 0; k <= 100 - i - j; k++) {
              const w = {};
              w[activeTickers[0]] = i;
              w[activeTickers[1]] = j;
              w[activeTickers[2]] = k;
              w[activeTickers[3]] = 100 - i - j - k;
              candidates.push(w);
            }
          }
        }
      }
      
    } else {
      // ★ 5資産以上ならモンテカルロ探索
      // 1. 完全ランダム
      for (let i = 0; i < 20000; i++) {
        let weights = {};
        let total = 0;
        activeTickers.forEach(name => {
          const val = Math.random();
          weights[name] = val;
          total += val;
        });
        activeTickers.forEach(name => weights[name] = (weights[name] / total) * 100);
        candidates.push(weights);
      }
      // 2. 一点集中
      activeTickers.forEach(focusTicker => {
        for (let i = 0; i < 2000; i++) {
          let weights = {};
          let total = 0;
          activeTickers.forEach(name => {
            const val = (name === focusTicker) ? 50 + Math.random() * 50 : Math.random() * 10;
            weights[name] = val;
            total += val;
          });
          activeTickers.forEach(name => weights[name] = (weights[name] / total) * 100);
          candidates.push(weights);
        }
      });
      // 3. 2資産ブレンド
      for (let i = 0; i < numAssets; i++) {
        for (let j = i + 1; j < numAssets; j++) {
          const nameA = activeTickers[i];
          const nameB = activeTickers[j];
          for (let k = 0; k < 500; k++) {
            let weights = {};
            activeTickers.forEach(t => weights[t] = 0);
            const ratio = Math.random();
            weights[nameA] = ratio * 100;
            weights[nameB] = (1 - ratio) * 100;
            candidates.push(weights);
          }
        }
      }
    }

    // --- 共通: ベストな解を選定 ---
    let bestWeights = null;
    let minRisk = Infinity;
    const threshold = targetReturnPercent - 0.2;

    candidates.forEach(weights => {
      const stats = calculatePortfolioStats(weights);
      if (stats.return >= threshold) {
        if (stats.risk < minRisk) {
          minRisk = stats.risk;
          bestWeights = weights;
        }
      }
    });

    if (!bestWeights) {
      let maxRet = -Infinity;
      candidates.forEach(weights => {
        const stats = calculatePortfolioStats(weights);
        if (stats.return > maxRet) {
          maxRet = stats.return;
          bestWeights = weights;
        }
      });
    }

    return bestWeights;
  };

  const handleOptimize = () => {
    const activeAssets = marketData.assets.filter(a => enabledAssets.has(a.name));
    if (activeAssets.length === 0) return;

    const maxPossibleReturn = Math.max(...activeAssets.map(a => a.return)) * 100;
    
    let target = targetReturn;
    if (targetReturn > maxPossibleReturn) {
      if (targetReturn > maxPossibleReturn + 0.5) {
        alert(`目標リターンが高すぎます。\n現在の選択資産での最大リターンは ${maxPossibleReturn.toFixed(2)}% です。`);
        return;
      }
      target = maxPossibleReturn;
    }

    const bestWeights = solveOptimalPortfolio(target);
    
    if (bestWeights) {
      // 0.1%未満は0にする
      Object.keys(bestWeights).forEach(key => {
        if (bestWeights[key] < 0.1) bestWeights[key] = 0;
      });
      // 合計補正
      const total = Object.values(bestWeights).reduce((a, b) => a + b, 0);
      if (Math.abs(total - 100) > 1) {
         Object.keys(bestWeights).forEach(key => {
           bestWeights[key] = (bestWeights[key] / total) * 100;
         });
      }
      
      setUserWeights(prev => {
        const next = { ...prev };
        marketData.tickersOrder.forEach(name => next[name] = 0);
        Object.assign(next, bestWeights);
        return next;
      });
    } else {
      alert("計算に失敗しました。");
    }
  };

  // --- UI操作ハンドラ ---
  const handleWeightChange = (name, val) => {
    const value = parseFloat(val);
    if (isNaN(value) || value < 0) return;
    setUserWeights(prev => ({ ...prev, [name]: value }));
  };

  const toggleAsset = (name, isChecked) => {
    const newEnabled = new Set(enabledAssets);
    if (isChecked) {
      newEnabled.add(name);
      setUserWeights(prev => ({ ...prev, [name]: 10 })); 
    } else {
      newEnabled.delete(name);
      setUserWeights(prev => ({ ...prev, [name]: 0 }));
    }
    setEnabledAssets(newEnabled);
  };

  // セクション一括切り替え
  const toggleGroup = (groupIds, isChecked) => {
    const newEnabled = new Set(enabledAssets);
    groupIds.forEach(id => {
      if (isChecked) {
        newEnabled.add(id);
        if ((userWeights[id] || 0) === 0) {

        }
      } else {
        newEnabled.delete(id);
      }
    });
    
    // OFFにしたもののウェイトを0にする
    const newWeights = { ...userWeights };
    groupIds.forEach(id => {
      if (!isChecked) newWeights[id] = 0;
      else if (isChecked && !newWeights[id]) newWeights[id] = 5;
    });
    
    setEnabledAssets(newEnabled);
    setUserWeights(newWeights);
  };

  const normalizeWeights = () => {
    const total = Object.entries(userWeights)
      .filter(([name]) => enabledAssets.has(name))
      .reduce((sum, [_, val]) => sum + val, 0);
      
    if (total === 0) return;

    const newWeights = {};
    Object.keys(userWeights).forEach(name => {
      if (enabledAssets.has(name)) {
        newWeights[name] = (userWeights[name] / total) * 100;
      } else {
        newWeights[name] = 0;
      }
    });
    setUserWeights(newWeights);
  };

  if (loading) return <div style={styles.loading}>Loading Market Data...</div>;
  if (error) return <div style={styles.error}>Error: {error}</div>;

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <h1 style={styles.title}>MPT Asset Allocation Visualizer</h1>
        <p style={styles.subtitle}>現代ポートフォリオ理論に基づく資産配分・効率的フロンティア分析ツール</p>
      </header>

      {/* 統計情報 (ポートフォリオ全体) */}
      <div style={styles.statsGrid}>
        <StatBox label="期待リターン (年率)" value={currentPortfolio.return} color="#60a5fa" />
        <StatBox label="リスク (標準偏差)" value={currentPortfolio.risk} color="#f59e0b" />
        <StatBox label="シャープレシオ" value={currentPortfolio.return / currentPortfolio.risk} color="#34d399" />
      </div>

      <div style={styles.mainGrid}>
        {/* 左: コントロールパネル */}
        <div style={styles.controlPanel}>
          
          <div style={styles.optimizeSection}>
            <h3 style={styles.sectionTitle}>目標リターンから最適化</h3>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input 
                type="number" 
                value={targetReturn}
                onChange={(e) => setTargetReturn(parseFloat(e.target.value))}
                style={styles.numberInput}
              />
              <span style={{fontSize: '0.9rem'}}>% を目指す</span>
            </div>
            <button onClick={handleOptimize} style={styles.optimizeButton}>
              最小リスク配分を計算
            </button>
          </div>

          <div style={styles.divider} />

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ margin: 0 }}>資産構成</h3>
            <button onClick={normalizeWeights} style={styles.normalizeButton}>
              合計100%に調整
            </button>
          </div>

          <div style={styles.assetsContainer}>
            {Object.entries(ASSET_GROUPS).map(([key, group]) => {
              // グループ内の全アセットがONかどうかチェック
              const allChecked = group.ids.every(id => enabledAssets.has(id));
              
              return (
                <div key={key} style={{ marginBottom: '1.5rem' }}>
                  {/* セクションヘッダー */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', borderBottom: `1px solid ${group.color}40`, paddingBottom: '0.25rem' }}>
                    <input 
                      type="checkbox"
                      checked={allChecked}
                      onChange={(e) => toggleGroup(group.ids, e.target.checked)}
                      style={{ accentColor: group.color, cursor: 'pointer' }}
                    />
                    <h4 style={{ color: group.color, margin: 0 }}>
                      {group.title}
                    </h4>
                  </div>
                  
                  {group.ids.map(assetId => {
                    const asset = marketData.assets.find(a => a.name === assetId);
                    if (!asset) return null;
                    const isEnabled = enabledAssets.has(assetId);
                    const displayName = ASSET_INFO[assetId]?.name || assetId;

                    return (
                      <div key={assetId} style={styles.assetRow}>
                        
                        {/* 1. 名前エリア (固定幅) */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                          <input 
                            type="checkbox" 
                            checked={isEnabled} 
                            onChange={(e) => toggleAsset(assetId, e.target.checked)}
                            style={{ cursor: 'pointer', flexShrink: 0 }}
                          />
                          <span style={{ 
                            opacity: isEnabled ? 1 : 0.5, 
                            fontSize: '0.85rem',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis'
                          }} title={displayName}>
                            {displayName}
                          </span>
                        </div>

                        {/* 2. スライダー (可変幅) */}
                        <input
                          type="range" min="0" max="100" step="1"
                          disabled={!isEnabled}
                          value={userWeights[assetId] || 0}
                          onChange={(e) => handleWeightChange(assetId, e.target.value)}
                          style={{ 
                            width: '100%', 
                            accentColor: group.color, 
                            opacity: isEnabled ? 1 : 0.3,
                            cursor: isEnabled ? 'pointer' : 'not-allowed'
                          }}
                        />

                        {/* 3. 数値入力 (固定幅) */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', justifyContent: 'flex-end' }}>
                          <input 
                            type="number"
                            disabled={!isEnabled}
                            value={Math.round(userWeights[assetId] || 0)}
                            onChange={(e) => handleWeightChange(assetId, e.target.value)}
                            style={{ ...styles.smallNumberInput, opacity: isEnabled ? 1 : 0.3 }}
                          />
                          <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        {/* 右: チャート */}
        <div style={styles.chartPanel}>
          <h3 style={styles.sectionTitle}>効率的フロンティア</h3>
          <ResponsiveContainer width="100%" height={500}>
            <ScatterChart margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis 
                type="number" dataKey="risk" name="Risk" stroke="#94a3b8" 
                label={{ value: 'リスク (標準偏差 %)', position: 'bottom', fill: '#94a3b8', offset: 0 }} 
              />
              <YAxis 
                type="number" dataKey="return" name="Return" stroke="#94a3b8" 
                label={{ value: '期待リターン (%)', angle: -90, position: 'left', fill: '#94a3b8' }} 
              />
              <Tooltip 
                contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '8px' }}
                formatter={(val) => val.toFixed(2) + '%'}
              />
              <Legend verticalAlign="top" height={36}/>
              <Scatter name="シミュレーション" data={simulationPoints} fill="#6366f1" fillOpacity={0.2} shape="circle" />
              <Scatter name="現在の配分" data={[currentPortfolio]} fill="#fbbf24" shape="star" legendType="star" size={300} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* --- 個別資産の統計カードエリア --- */}
      <h2 style={{ marginTop: '3rem', marginBottom: '1.5rem', textAlign: 'center', borderTop: '1px solid #334155', paddingTop: '2rem' }}>個別銘柄の統計データ (過去5年)</h2>
      <div style={styles.assetStatsGrid}>
        {Object.entries(ASSET_GROUPS).map(([groupKey, group]) => (
          group.ids.map(assetId => {
            const asset = marketData.assets.find(a => a.name === assetId);
            if (!asset) return null;
            const info = ASSET_INFO[assetId] || { name: assetId, ticker: assetId };
            const risk = asset.risk * 100;
            const ret = asset.return * 100;
            const sharp = ret / risk;

            return (
              <div key={assetId} style={{ ...styles.assetCard, borderTop: `3px solid ${group.color}` }}>
                <div style={styles.assetCardHeader}>
                  <span style={{ fontWeight: 'bold' }}>{info.name}</span>
                  <span style={{ fontSize: '0.75rem', color: '#64748b' }}>{info.ticker}</span>
                </div>
                <div style={styles.assetCardRow}>
                  <span>リターン</span>
                  <span style={{ color: ret >= 0 ? '#34d399' : '#f87171' }}>{ret.toFixed(2)}%</span>
                </div>
                <div style={styles.assetCardRow}>
                  <span>リスク</span>
                  <span>{risk.toFixed(2)}%</span>
                </div>
                <div style={styles.assetCardRow}>
                  <span>シャープレシオ</span>
                  <span style={{ fontWeight: 'bold' }}>{sharp.toFixed(2)}</span>
                </div>
              </div>
            );
          })
        ))}
      </div>
        {/* 免責事項フッター */}
        <footer style={styles.footer}>
            <div style={{ maxWidth: '800px', margin: '0 auto' }}>
            <h4 style={styles.footerTitle}>⚠️ 免責事項・ご利用上の注意</h4>
            
            <div style={styles.footerSection}>
                <p style={styles.footerStrong}>【個人の趣味による実験的なツールです】</p>
                <p>
                本シミュレーターは、開発者が個人の趣味およびプログラミング学習の一環として作成したものであり、
                金融機関が提供するプロフェッショナルな投資ツールではありません。
                計算ロジックにはバグや誤りが含まれる可能性があり、その正確性や完全性を一切保証しません。
                </p>
            </div>

            <div style={styles.footerSection}>
                <p style={styles.footerStrong}>【2020年〜2025年のデータ特有のバイアスについて】</p>
                <p>
                本ツールで使用しているデータは、<span style={{color: '#f87171'}}>2020年から2025年までの直近5年間</span>に限られています。
                将来の運用成果を約束するものではありません。
                </p>
            </div>

            <p>
                本ツールの利用によって生じたいかなる損害（金銭的損失、データの消失、精神的苦痛など）についても、開発者は一切の責任を負いません。
                最終的な投資判断は、必ずご自身の責任において行ってください。
            </p>

            <p style={{ marginTop: '2rem', fontSize: '0.7rem', opacity: 0.4 }}>
                Data Source: Yahoo Finance API (2020-2025)
            </p>
            </div>
        </footer>
    </div>
  );
};

// --- スタイル定義 ---
const styles = {
  container: {
    minHeight: '100vh',
    background: '#0f172a',
    color: '#f1f5f9',
    fontFamily: '"Helvetica Neue", Arial, sans-serif',
    padding: '2rem',
  },
  header: {
    textAlign: 'center',
    marginBottom: '3rem',
  },
  title: {
    fontSize: '2.5rem',
    fontFamily: 'serif',
    marginBottom: '0.5rem',
  },
  subtitle: {
    color: '#94a3b8',
    fontSize: '1rem',
  },
  loading: {
    color: 'white',
    padding: '2rem',
    textAlign: 'center',
  },
  error: {
    color: '#ef4444',
    padding: '2rem',
    textAlign: 'center',
  },
  statsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: '1rem',
    marginBottom: '2rem',
    maxWidth: '1200px',
    margin: '0 auto 2rem auto',
  },
  mainGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))',
    gap: '2rem',
    maxWidth: '1400px',
    margin: '0 auto',
  },
  controlPanel: {
    background: '#1e293b',
    padding: '1.5rem',
    borderRadius: '1rem',
    border: '1px solid #334155',
  },
  chartPanel: {
    background: '#1e293b',
    padding: '1.5rem',
    borderRadius: '1rem',
    border: '1px solid #334155',
    minHeight: '500px',
  },
  sectionTitle: {
    marginTop: 0,
    marginBottom: '1rem',
    fontSize: '1.1rem',
    borderLeft: '4px solid #6366f1',
    paddingLeft: '0.75rem',
  },
  assetsContainer: {
    maxHeight: '600px',
    overflowY: 'auto',
    paddingRight: '0.5rem',
  },
  assetRow: {
    display: 'grid',
    gridTemplateColumns: '220px 1fr 70px', 
    gap: '1rem',
    alignItems: 'center',
    marginBottom: '0.5rem',
    background: 'rgba(255,255,255,0.03)',
    padding: '0.5rem 1rem', 
    borderRadius: '0.5rem',
  },
  optimizeSection: {
    background: 'rgba(99, 102, 241, 0.1)',
    padding: '1rem',
    borderRadius: '0.5rem',
    marginBottom: '1.5rem',
    border: '1px solid rgba(99, 102, 241, 0.3)',
  },
  numberInput: {
    background: '#0f172a',
    border: '1px solid #475569',
    color: 'white',
    padding: '0.5rem',
    borderRadius: '0.25rem',
    width: '80px',
    fontSize: '1rem',
  },
  smallNumberInput: {
    background: '#0f172a',
    border: '1px solid #475569',
    color: 'white',
    padding: '0.25rem',
    borderRadius: '0.25rem',
    width: '50px',
    textAlign: 'right',
  },
  optimizeButton: {
    marginTop: '0.75rem',
    width: '100%',
    padding: '0.6rem',
    background: '#6366f1',
    color: 'white',
    border: 'none',
    borderRadius: '0.25rem',
    cursor: 'pointer',
    fontWeight: 'bold',
  },
  normalizeButton: {
    background: '#334155',
    color: '#e2e8f0',
    border: 'none',
    padding: '0.4rem 0.8rem',
    borderRadius: '0.25rem',
    cursor: 'pointer',
    fontSize: '0.8rem',
  },
  divider: {
    height: '1px',
    background: '#334155',
    margin: '1.5rem 0',
  },
  // --- 個別資産カード用スタイル ---
  assetStatsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
    gap: '1rem',
    maxWidth: '1400px',
    margin: '0 auto',
    paddingBottom: '3rem',
  },
  assetCard: {
    background: '#1e293b',
    borderRadius: '0.5rem',
    padding: '1rem',
    border: '1px solid #334155',
    fontSize: '0.9rem',
  },
  assetCardHeader: {
    display: 'flex',
    flexDirection: 'column',
    marginBottom: '0.75rem',
    borderBottom: '1px solid #334155',
    paddingBottom: '0.5rem',
  },
  assetCardRow: {
    display: 'flex',
    justifyContent: 'space-between',
    marginBottom: '0.25rem',
    color: '#cbd5e1',
  },
// --- フッター ---
  footer: {
    marginTop: '5rem',
    marginLeft: '-2rem',
    marginRight: '-2rem',
    marginBottom: '-2rem',
    
    padding: '3rem 2rem',
    background: '#1e293b',
    borderTop: '1px solid #334155',
    color: '#94a3b8',
    fontSize: '0.8rem',
    lineHeight: '1.7',
  },
  footerContainer: {
    maxWidth: '1200px',
    margin: '0 auto',
  },
  footerTitle: {
    textAlign: 'center',
    color: '#ef4444',
    fontSize: '1rem',
    marginBottom: '2rem',
    borderBottom: '1px solid #ef4444',
    display: 'inline-block',
    paddingBottom: '0.5rem',
    width: '100%',
  },
  footerGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))',
    gap: '2rem',
    marginBottom: '2rem',
    textAlign: 'left',
  },
  footerSection: {
    marginBottom: '1rem',
  },
  footerStrong: {
    color: '#e2e8f0',
    fontWeight: 'bold',
    marginBottom: '0.5rem',
    display: 'block',
  },
  footerBottom: {
    textAlign: 'center',
    borderTop: '1px solid #334155',
    paddingTop: '2rem',
    opacity: 0.8,
  },
};

const StatBox = ({ label, value, color }) => (
  <div style={{ background: '#1e293b', padding: '1.5rem', borderRadius: '0.5rem', borderTop: `4px solid ${color}`, boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}>
    <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginBottom: '0.5rem' }}>{label}</div>
    <div style={{ fontSize: '1.8rem', fontWeight: 'bold', color: color }}>
      {isNaN(value) ? '-' : value.toFixed(2)}
      <span style={{ fontSize: '1rem', marginLeft: '0.25rem', color: '#64748b' }}>{label.includes('レシオ') ? '' : '%'}</span>
    </div>
  </div>
);

export default App;