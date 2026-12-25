/**
 * Pure browser refresh engine for GitHub Pages.
 * Official API, Anubis RPC and the monitor are all CORS-enabled, so no serverless
 * backend is required. The same build also works under the optional local Node server.
 */
import { median } from './calculator.mjs?v=20261226-holdings';

const OFFICIAL = 'https://awakehelix.io/api/v1';
const MONITOR = 'https://dixonwei.github.io/ailgns-monitor/data.json';
const RPC_LIST = ['https://rpc.anubispace.org', 'https://rpc2.anubispace.org', 'https://rpc3.anubispace.org'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
const ADDR = {
  oracle: '0x732e959fED889626686f9Fbe57233FE32b771963',
  power: '0x9E68F61E2615cc1D2C4a2D0026bFc1EBFdf68C1b',
  turbine: '0xE884A336550a4482Ca6A17A3F93aa30Ed4eD9BaD',
  ailgns: '0x256EdB652db43E721EC6A12B6b51b6967D3bb8cB',
  lgns: '0x4D1D808a081FdAc440703b3765FC61f8028C06B8',
  lpManager: '0x5DDC8a13eaBda89593BEB885aB8b2afda26a3587',
  dai: '0x83fd06f0846d9d90b3016bf670efe2e0b11cde14',
  protocolReserve: '0x27Cb55eE75E777fF972B74B6E68782D12Bd4ec46',
  ailgnsDaiPool: '0x0a1Cce65d995C6C5100e6F5bA3c388Ef34CEcaf0',
};
const SELECTOR = {
  ailgnsPriceUsd: '0xed450b30',
  powerRateBps: '0xbe7f8c68',
  feeBps: '0x24a9d853',
  sellFeeBps: '0x23cbe1f3',
  dynamicFeeBps: '0xfe023865',
  lpRetainBps: '0x52e4ed03',
  tokenPriceUsd: '0x71616bda',
  balanceOf: '0x70a08231',
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let rpcIndex = 0;

async function fetchJson(url, { timeout = 22000, retries = 2 } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*' },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      last = e;
      if (attempt < retries) await sleep(300 * (attempt + 1));
    }
  }
  throw last;
}

async function rpcOnce(url, method, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(18000),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || 'RPC error');
  return j.result;
}

async function rpc(method, params) {
  let last;
  for (let i = 0; i < RPC_LIST.length; i++) {
    const url = RPC_LIST[(rpcIndex + i) % RPC_LIST.length];
    try {
      return await rpcOnce(url, method, params);
    } catch (e) {
      last = e;
    }
  }
  rpcIndex = (rpcIndex + 1) % RPC_LIST.length;
  throw last;
}

async function readUint(address, data) {
  const raw = await rpc('eth_call', [{ to: address, data }, 'latest']);
  if (!raw || raw === '0x') throw new Error('Empty eth_call result');
  return BigInt(raw);
}

const padAddress = (address) => address.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const num = (x, fallback) => {
  const n = Number(x);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

async function refreshCore(previous) {
  const [overview, pools, emission, gauge] = await Promise.all([
    fetchJson(`${OFFICIAL}/overview`, { retries: 3 }),
    fetchJson(`${OFFICIAL}/pools`, { retries: 3 }),
    fetchJson(`${OFFICIAL}/emission`, { retries: 3 }),
    fetchJson(`${OFFICIAL}/gauge`, { retries: 1 }).catch(() => null),
  ]);
  if (!Array.isArray(overview.series) || overview.series.length < 8) throw new Error('Overview price series is incomplete');
  if (!Array.isArray(pools.pools)) throw new Error('Pools payload is invalid');
  const r = await Promise.allSettled([
    rpc('eth_blockNumber', []),
    rpc('eth_getBlockByNumber', ['latest', false]),
    readUint(ADDR.oracle, SELECTOR.ailgnsPriceUsd),
    readUint(ADDR.oracle, SELECTOR.tokenPriceUsd + padAddress(ADDR.lgns)),
    readUint(ADDR.power, SELECTOR.powerRateBps),
    readUint(ADDR.turbine, SELECTOR.feeBps),
    readUint(ADDR.ailgns, SELECTOR.sellFeeBps),
    readUint(ADDR.ailgns, SELECTOR.dynamicFeeBps),
    readUint(ADDR.lpManager, SELECTOR.lpRetainBps),
    readUint(ADDR.dai, SELECTOR.balanceOf + padAddress(ADDR.protocolReserve)),
    readUint(ADDR.dai, SELECTOR.balanceOf + padAddress(ADDR.ailgnsDaiPool)),
  ]);
  const value = (i, fallback) => (r[i].status === 'fulfilled' ? r[i].value : null) ?? fallback;
  const blockObj = value(1, null);
  const blockNumber = value(0, null) ? Number(BigInt(value(0))) : previous.network.block;
  const blockTime = blockObj ? new Date(Number(BigInt(blockObj.timestamp)) * 1000).toISOString() : previous.network.blockTime;
  const oraclePrice = value(2, null) ? Number(value(2)) / 1e18 : previous.market.aiPriceUsd;
  const lgnsPrice = value(3, null) ? Number(value(3)) / 1e18 : previous.market.lgnsPriceUsd;
  const multiplier = value(4, null) ? Number(value(4)) / 10000 : previous.rules.powerMultiplier;
  const turbineFee = value(5, null) ? Number(value(5)) / 10000 : previous.rules.turbineFeeRate;
  const sellBase = value(6, null) ? Number(value(6)) / 10000 : previous.rules.sellFeeRate;
  const sellDynamic = value(7, null) ? Number(value(7)) / 10000 : (previous.rules.dynamicSellFeeRate || 0);
  const lpRetain = value(8, null) ? Number(value(8)) / 10000 : previous.rules.lpExitRetainRate;
  const daiBalance = (i) => {
    const raw = value(i, null);
    return raw == null ? null : Number(BigInt(raw) / 10000000000n) / 1e8;
  };
  const reserveDai = daiBalance(9) ?? previous.backing?.reserveDai ?? null;
  const poolDai = daiBalance(10) ?? previous.backing?.poolDai ?? null;

  const series = [...overview.series].sort((a, b) => a.day - b.day).slice(-8);
  const prices = series.map((x) => Number(x.price));
  const returns = [];
  for (let i = 1; i < prices.length; i++) returns.push(prices[i] / prices[i - 1] - 1);
  const trendDailyRate = returns.reduce((a, b) => a + b, 0) / returns.length;
  const lgp = pools.pools.find((x) => x.key === 'AILGNS_LGNS_PAIR');
  if (!lgp) throw new Error('AILGNS_LGNS_PAIR was not found in /pools');
  const apr = lgp.apr == null ? previous.lp.apr : num(lgp.apr, previous.lp.apr);
  const main = pools.pools.find((x) => x.key === 'AILGNS_DAI_PAIR');
  let dexFee = previous.rules.dexFeeRate;
  if (main && Number(main.volume24hUsd) > 0 && Number(main.fees24hUsd) > 0) {
    const observed = Number(main.fees24hUsd) / Number(main.volume24hUsd);
    if (observed > 0 && observed < 0.02) dexFee = observed;
  }
  const settledDynamic = [...(emission.recentDays || [])]
    .sort((a, b) => a.day - b.day)
    .reverse()
    .find((x) => x.growthApproved != null && x.networkApproved != null && x.consensusApproved != null);
  let dailyDynamic = previous.backing?.dailyDynamic ?? null;
  if (settledDynamic) {
    const growth = num(settledDynamic.growthApproved, 0);
    const network = num(settledDynamic.networkApproved, 0);
    const consensus = num(settledDynamic.consensusApproved, 0);
    const total = growth + network + consensus;
    let settlementDate = previous.backing?.dailyDynamic?.settlementDate ?? null;
    if (emission.clock?.genesis) {
      const d = new Date((Number(emission.clock.genesis) + settledDynamic.day * 86400 + 8 * 3600) * 1000);
      settlementDate = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
    }
    dailyDynamic = {
      day: settledDynamic.day,
      settlementDate,
      growth,
      network,
      consensus,
      total,
      shares: {
        growth: total > 0 ? growth / total : 0,
        network: total > 0 ? network / total : 0,
        consensus: total > 0 ? consensus / total : 0,
      },
      status: '链上已结算',
      source: '官方 /emission recentDays：growthApproved / networkApproved / consensusApproved',
    };
  }
  return {
    ...previous,
    fetchedAt: new Date().toISOString(),
    network: {
      ...previous.network,
      block: blockNumber,
      blockTime,
      currentDay: emission.clock?.currentDay ?? previous.network.currentDay,
      currentEpoch: emission.clock?.currentEpoch ?? previous.network.currentEpoch,
      lastSettledDay: emission.community?.lastSettledDay ?? emission.clock?.currentDay - 1 ?? previous.network.lastSettledDay,
    },
    market: {
      ...previous.market,
      aiPriceUsd: oraclePrice,
      aiPriceOracle: oraclePrice,
      aiPriceDailyClose: num(lgp.price, previous.market.aiPriceDailyClose),
      lgnsPriceUsd: lgnsPrice,
      trendDailyRate,
      oneYearTrendMultiple: Math.pow(1 + trendDailyRate, 365),
      trendWindow: {
        days: returns.length,
        fromDay: series[0].day,
        toDay: series[series.length - 1].day,
        fromPrice: prices[0],
        toPrice: prices[prices.length - 1],
        observations: series.map((x) => ({ day: x.day, price: Number(x.price) })),
        method: '7个连续日价格变动的算术平均，按日复利应用',
      },
    },
    rules: {
      ...previous.rules,
      powerMultiplier: multiplier,
      turbineFeeRate: turbineFee,
      sellFeeRate: sellBase + sellDynamic,
      dynamicSellFeeRate: sellDynamic,
      dexFeeRate: dexFee,
      lpExitRetainRate: lpRetain,
      communityTotal: num(emission.community?.total, previous.rules.communityTotal),
      communityDailyBudget: num(emission.community?.budgetToday, previous.rules.communityDailyBudget),
      factorBps: emission.factor?.factorBps ?? previous.rules.factorBps,
      riskLevel: emission.factor?.riskLevel ?? previous.rules.riskLevel,
      lastSettledDay: emission.community?.lastSettledDay ?? previous.rules.lastSettledDay,
      staticDistributedLastSettled: emission.recentDays?.length ? num(emission.recentDays.at(-1).communityStatic, null) : previous.rules.staticDistributedLastSettled,
      dynamicDistributedLastSettled: emission.recentDays?.length ? num(emission.recentDays.at(-1).communityDynamic, null) : previous.rules.dynamicDistributedLastSettled,
    },
    lp: {
      ...previous.lp,
      apr,
      aprPct: apr * 100,
      dailyRate: apr / 365,
      dailyRatePct: (apr / 365) * 100,
      tvlUsd: num(lgp.tvlUsd, previous.lp.tvlUsd),
      userLpUsd: num(lgp.userLpUsd, previous.lp.userLpUsd),
      volume24hUsd: num(lgp.volume24hUsd, 0),
      fees24hUsd: num(lgp.fees24hUsd, 0),
      price: num(lgp.price, previous.lp.price),
      weightBps: lgp.weightBps ?? previous.lp.weightBps,
      healthScore: lgp.healthScore ?? previous.lp.healthScore,
      status: lgp.status ?? previous.lp.status,
    },
    backing: {
      reserveDai,
      poolDai,
      reserveAddress: ADDR.protocolReserve,
      poolAddress: ADDR.ailgnsDaiPool,
      daiAddress: ADDR.dai,
      block: blockNumber,
      blockTime,
      dailyDynamic,
    },
    external: { gaugeFetched: Boolean(gauge) },
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return results;
}

async function refreshDynamic(previous, price, onProgress) {
  const [levelSummary, monitor] = await Promise.all([
    fetchJson(`${OFFICIAL}/level`, { retries: 3 }),
    fetchJson(MONITOR, { timeout: 30000, retries: 2 }),
  ]);
  const addrMap = new Map();
  for (const g of monitor.pLevels?.levels || []) {
    for (const row of g.list || []) {
      const addr = String(row.address).toLowerCase();
      if (!addrMap.has(addr)) addrMap.set(addr, g.level);
    }
  }
  const candidates = [...addrMap.keys()];
  if (!candidates.length) throw new Error('No P-level candidates found');
  const officialCount = new Map((levelSummary.distribution || []).map((x) => [x.level, x.members]));
  let done = 0, failed = 0;
  const rows = await mapLimit(candidates, 14, async (address) => {
    try {
      const [lv, comm] = await Promise.all([
        fetchJson(`${OFFICIAL}/level/${address}`, { timeout: 18000, retries: 1 }),
        fetchJson(`${OFFICIAL}/community/${address}`, { timeout: 18000, retries: 1 }),
      ]);
      done++;
      if (done % 25 === 0) onProgress?.(done, candidates.length);
      const hist = Array.isArray(comm.history) ? comm.history : [];
      if (!lv?.evaluated || !hist.length) { failed++; return null; }
      const sum = (key) => hist.reduce((s, x) => s + Number(x[key] || 0), 0);
      return {
        officialLevel: Number(lv.level), months: hist.length,
        minDay: Math.min(...hist.map((x) => x.day)), maxDay: Math.max(...hist.map((x) => x.day)),
        growth: sum('rewardGrowth'), network: sum('rewardNetwork'), consensus: sum('rewardConsensus'),
        total: sum('rewardGrowth') + sum('rewardNetwork') + sum('rewardConsensus'),
      };
    } catch (_) { failed++; return null; }
  });
  const valid = rows.filter(Boolean);
  const maxDay = valid.length ? Math.max(...valid.map((x) => x.maxDay)) : previous.dynamic.asOfDay;
  const levels = {};
  for (let i = 1; i <= 7; i++) {
    const own = valid.filter((x) => x.officialLevel === i);
    const full = own.filter((x) => x.months === 30 && x.minDay === maxDay - 29 && x.maxDay === maxDay);
    const med = (key) => (full.length ? median(full.map((x) => x[key])) : null);
    const totalMed = med('total');
    const consMed = med('consensus');
    levels[`P${i}`] = {
      officialMembers: officialCount.get(i) ?? 0, verifiedSample: own.length, fullSample: full.length,
      monthlyMedianAi: totalMed, consensusOnlyMedianAi: consMed,
      monthlyMedianUsd: totalMed == null ? null : totalMed * price,
      consensusOnlyMedianUsd: consMed == null ? null : consMed * price,
      meanAi: full.length ? full.reduce((s, x) => s + x.total, 0) / full.length : null,
      minAi: full.length ? Math.min(...full.map((x) => x.total)) : null,
      maxAi: full.length ? Math.max(...full.map((x) => x.total)) : null,
      componentsMedian: { growth: med('growth'), network: med('network'), consensus: consMed },
    };
  }
  if (!Object.values(levels).some((x) => x.fullSample > 0 && x.monthlyMedianAi != null)) throw new Error('没有可用的官方等级奖励记录');
  return {
    asOfDay: maxDay, currentDay: levelSummary.currentDay,
    officialCounts: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`P${i}`, officialCount.get(i) ?? 0])),
    window: { label: `过去30个已结算日（第${maxDay - 29}–${maxDay}日）`, days: 30, fromDay: maxDay - 29, toDay: maxDay },
    levels, candidates: candidates.length, completed: done, failed,
    monitorDailyPayRatioPct: Number(monitor.protocol?.dailyPayRatio),
    sampleNote: previous.dynamic.sampleNote, p0Note: previous.dynamic.p0Note,
    refreshedAt: new Date().toISOString(),
    generatedFrom: '浏览器直接调用官方 /level + /community API 逐钱包重算',
  };
}

export async function refreshSnapshot(previous, { onProgress } = {}) {
  const started = Date.now();
  const core = await refreshCore(previous);
  let dynamic;
  let dynamicStatus = 'ok';
  try {
    dynamic = await refreshDynamic(previous, core.market.aiPriceUsd, onProgress);
    const observed = Number(dynamic.monitorDailyPayRatioPct) / 100;
    if (Number.isFinite(observed) && observed > 0 && observed < 0.05 && Math.abs(observed - previous.rules.dailyPowerDecay) > 1e-5) {
      core.rules.dailyPowerDecay = observed;
      core.rules.decaySource = '监测站链上实测（更新值）';
    }
  } catch (e) {
    dynamic = { ...previous.dynamic, refreshedAt: new Date().toISOString(), refreshError: e.message };
    dynamicStatus = 'fallback';
  }
  return {
    ...core, dynamic,
    refreshInfo: {
      startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
      status: dynamicStatus, coreRefreshed: true, dynamicRefreshed: dynamicStatus === 'ok',
      dynamicCandidates: dynamic.candidates ?? null, dynamicCompleted: dynamic.completed ?? null, dynamicFailed: dynamic.failed ?? null,
      clientSide: true,
    },
  };
}
