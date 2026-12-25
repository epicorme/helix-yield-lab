/**
 * Pure projection engine for HELIX Yield Lab.
 * No browser or network dependencies: the same functions are exercised by tests.
 */

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function median(values) {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatUsd(value, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const sign = Number(value) < 0 ? '−' : '';
  return `${sign}$${formatNumber(Math.abs(Number(value)), digits)}`;
}

export function formatPct(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${formatNumber(Number(value) * 100, digits)}%`;
}

export function modelParams(snapshot) {
  const m = snapshot.rules.powerMultiplier;
  const c = snapshot.rules.dailyPowerDecay;
  const g = 1 - c;
  const sellTax = snapshot.rules.sellFeeRate;
  const dexFee = snapshot.rules.dexFeeRate;
  const q = (1 - sellTax) * (1 - dexFee);
  const lpFormationFactor = (2 * q) / (1 + q);
  return { m, c, g, sellTax, dexFee, q, lpFormationFactor };
}

/**
 * Static: one DAI→Power purchase at t=0; income is not reinvested.
 *
 * Flat: net reward value = gross DAI entitlement − 2.5% Turbine fee.
 * Trend: AiLGNS entitlement is held to year-end while both the reward-token
 * value and the cash fee are tracked separately. Price S_t=S0*(1+a)^t.
 */
export function projectStatic({ principal, mode = 'flat', snapshot, days = 365 }) {
  const { m, c, g } = modelParams(snapshot);
  const S0 = snapshot.market.aiPriceUsd;
  const a = mode === 'trend' ? snapshot.market.trendDailyRate : 0;
  const h = 1 + a;
  const P0 = principal * m;
  let P = P0;
  let heldGrossValue = 0;
  let fees = 0;
  let grossTokens = 0;
  const timeline = [];
  const checkpoints = new Set([30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 365]);
  for (let t = 1; t <= days; t++) {
    const S = S0 * Math.pow(h, t);
    const D = P * c;
    fees += D * snapshot.rules.turbineFeeRate;
    grossTokens += D / S;
    heldGrossValue = heldGrossValue * h + D;
    P = P * g;
    if (checkpoints.has(t) || t === days) {
      timeline.push({
        day: t,
        power: P,
        netRewardValue: heldGrossValue - fees,
        price: S,
        cumulativeGrossTokens: grossTokens,
      });
    }
  }
  const yearPrice = S0 * Math.pow(h, days);
  const grossRewardValueAtEnd = heldGrossValue;
  const turbineFees = fees;
  const netRewardValue = heldGrossValue - fees;
  const netProfit = netRewardValue - principal;
  const roi = netProfit / principal;
  const remainingPower = P;
  return {
    mode,
    principal,
    initialPower: P0,
    dailyRate: c,
    priceRate: a,
    endPrice: yearPrice,
    priceMultiple: yearPrice / S0,
    grossTokens,
    grossRewardValueAtEnd,
    turbineFees,
    netRewardValue,
    netProfit,
    roi,
    remainingPower,
    remainingPowerRatio: remainingPower / P0,
    totalBookEquity: netRewardValue + remainingPower,
    timeline,
  };
}

/**
 * Split-reinvestment projection.
 *
 * Every day:
 *   gross DAI reward = activePower × c
 *   Turbine fee       = gross × turbineFeeRate
 *   net reward        = gross − fee
 *   powerShare→       sell AiLGNS (sell tax + DEX fee), use cash to buy more Power
 *   1−powerShare→     swap roughly half of the remainder to LGNS, mint balanced LP
 *
 * Baseline: LP emission rewards accrue in AiLGNS and are not restaked.
 *
 * Trend mode assumptions (explicit in the UI):
 *   AiLGNS and LGNS rise at the same daily rate, so the LP pair ratio and
 *   liquidity are unaffected (no impermanent loss from relative price moves).
 *   The fetched LP APR is held constant. LP reward tokens are valued at year-end.
 */
export function projectReinvest({
  principal,
  mode = 'flat',
  powerSharePct = 50,
  snapshot,
  days = 365,
  lpDailyRate = null,
  compoundLp = false,
}) {
  const { m, c, g, q, lpFormationFactor } = modelParams(snapshot);
  const S0 = snapshot.market.aiPriceUsd;
  const a = mode === 'trend' ? snapshot.market.trendDailyRate : 0;
  const h = 1 + a;
  const r = lpDailyRate ?? snapshot.lp.dailyRate;
  const x = clamp(Number(powerSharePct), 0, 100) / 100;
  const P0 = principal * m;
  let P = P0;
  let L = 0; // staked LP principal, USD value at the current day's close
  let lpRewardTokens = 0;
  let miningGrossTokens = 0;
  let turbineFees = 0;
  let saleFees = 0;
  let lpFormationCosts = 0;
  let newPowerNominal = 0;
  let lpContributionsUsd = 0; // nominal USD at deposit dates
  let powerLegCash = 0;
  const timeline = [];
  const checkpoints = new Set([30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 365]);
  for (let t = 1; t <= days; t++) {
    const S = S0 * Math.pow(h, t);
    const gross = P * c;
    const fee = gross * snapshot.rules.turbineFeeRate;
    const net = gross - fee;
    const powerAlloc = net * x;
    const lpAlloc = net * (1 - x);
    // Sell the power-designated part: token sell tax and pool swap fee.
    const cash = powerAlloc * q;
    const addedPower = cash * m;
    // LP side: sell just enough AiLGNS into LGNS to balance the pair.
    const lpAdded = lpAlloc * lpFormationFactor;
    // Existing LP principal appreciates with both legs if prices trend upward.
    const lpGrown = L * h;
    // Gauge reward is paid in AiLGNS. Yield applies to opening LP USD value.
    const rewardUsdAtStart = r * L;
    const rewardTokensToday = rewardUsdAtStart / S;
    lpRewardTokens += rewardTokensToday;
    // Mining tokens are valued at that day's AiLGNS price.
    miningGrossTokens += gross / S;
    turbineFees += fee;
    saleFees += powerAlloc * (1 - q);
    lpFormationCosts += lpAlloc * (1 - lpFormationFactor);
    newPowerNominal += addedPower;
    lpContributionsUsd += lpAdded;
    powerLegCash += cash;
    // Complete the day. New Power and new LP stake enter from the next day.
    P = P * g + addedPower;
    L = lpGrown + lpAdded;
    if (compoundLp) {
      // Optional sensitivity: Gauge rewards are added to LP principal at
      // the day's price, without a second conversion haircut.
      L += rewardUsdAtStart;
    }
    if (checkpoints.has(t) || t === days) {
      const lpRewardValueNow = lpRewardTokens * S;
      timeline.push({
        day: t,
        power: P,
        lpPrincipal: L,
        lpRewardTokens,
        lpRewardValue: lpRewardValueNow,
        totalBook: P + L + lpRewardValueNow,
        miningGrossTokens,
        price: S,
      });
    }
  }
  const endPrice = S0 * Math.pow(h, days);
  const lpRewardValue = lpRewardTokens * endPrice;
  const lpPrincipal = L;
  // The model forms a balanced AiLGNS/LGNS LP at each contribution date.
  // Both legs share the same assumed daily price path, so at year-end each
  // leg still represents half of the LP principal's USD value.
  const endLgnsPrice = snapshot.market.lgnsPriceUsd * Math.pow(h, days);
  const lpPrincipalAi = L > 0 && endPrice > 0 ? (L / 2) / endPrice : 0;
  const lpPrincipalLgns = L > 0 && endLgnsPrice > 0 ? (L / 2) / endLgnsPrice : 0;
  const lpPrincipalAiValue = L > 0 && endPrice > 0 ? L / 2 : 0;
  const totalAiValue = lpRewardValue + lpPrincipalAiValue;
  const remainingPower = P;
  const totalBookEquity = remainingPower + lpPrincipal + lpRewardValue;
  const netOutputs = powerLegCash + lpPrincipal + lpRewardValue;
  const netProfit = totalBookEquity - principal;
  const roi = netProfit / principal;
  const grossRewardTokens = miningGrossTokens + lpRewardTokens;
  const grossRewardValue = miningGrossTokens * endPrice + lpRewardValue;
  const miningNetAssets = powerLegCash + lpContributionsUsd;
  return {
    mode,
    principal,
    powerSharePct: x * 100,
    lpSharePct: (1 - x) * 100,
    initialPower: P0,
    priceRate: a,
    endPrice,
    lpDailyRate: r,
    remainingPower,
    newPowerNominal,
    powerLegCash,
    lpContributionsUsd,
    lpPrincipal,
    endLgnsPrice,
    lpPrincipalAi,
    lpPrincipalLgns,
    lpPrincipalAiValue,
    totalAiHeld: lpRewardTokens + lpPrincipalAi,
    totalAiValue,
    powerDelta: remainingPower - P0,
    lpRewardTokens,
    lpRewardValue,
    miningGrossTokens,
    grossRewardTokens,
    grossRewardValue,
    turbineFees,
    saleFees,
    lpFormationCosts,
    totalFees:
      turbineFees +
      saleFees +
      lpFormationCosts,
    miningNetAssets,
    netOutputs,
    totalBookEquity,
    netProfit,
    roi,
    timeline,
  };
}

export function levelRows(snapshot, priceOverride = null) {
  const price = priceOverride ?? snapshot.market.aiPriceUsd;
  return [1, 2, 3, 4, 5, 6, 7].map((i) => {
    const key = `P${i}`;
    const x = snapshot.dynamic.levels[key] || {};
    return {
      key,
      members: x.officialMembers ?? 0,
      medianAi: x.monthlyMedianAi ?? null,
      medianUsd: x.monthlyMedianAi == null ? null : x.monthlyMedianAi * price,
      consensusMedianAi: x.consensusOnlyMedianAi ?? null,
      consensusMedianUsd:
        x.consensusOnlyMedianAi == null ? null : x.consensusOnlyMedianAi * price,
      sample: x.fullSample ?? 0,
      verifiedSample: x.verifiedSample ?? 0,
      active: (x.officialMembers ?? 0) > 0 && x.monthlyMedianAi != null,
    };
  });
}
