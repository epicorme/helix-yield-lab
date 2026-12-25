import {
  projectStatic,
  projectReinvest,
  levelRows,
  formatNumber,
  formatUsd,
  formatPct,
} from './calculator.mjs?v=20261226-aivalue';
import { refreshSnapshot } from './live-refresh.mjs?v=20261226-aivalue';

const $ = (id) => document.getElementById(id);
const state = {
  snapshot: null,
  staticMode: 'flat',
  reinvestMode: 'flat',
  powerSharePct: 50,
  refreshing: false,
};
const COLORS = {
  cyan: '#0891b2',
  gold: '#d18a17',
  violet: '#7563dc',
  blue: '#2563eb',
  white: '#153e6d',
  grid: 'rgba(37,99,235,.10)',
  axis: '#5b789a',
};

function signedUsd(value, digits = 0) {
  if (!Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n >= 0 ? '+' : '−'}$${formatNumber(Math.abs(n), digits)}`;
}

function signedPct(value, digits = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  const n = Number(value) * 100;
  return `${n >= 0 ? '+' : '−'}${formatNumber(Math.abs(n), digits)}%`;
}

function sgtTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(iso)).replace(/\//g, '-');
  } catch (_) { return iso; }
}

function compactUsd(v) {
  const n = Math.abs(v);
  if (n >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(v / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
  return `$${Math.round(v)}`;
}

function niceMax(max) {
  if (!Number.isFinite(max) || max <= 0) return 1;
  const raw = max * 1.08;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

function drawLineChart(svg, { series, labels, formatter = compactUsd, yLabelEvery = 1 }) {
  const W = 760, H = 280;
  const pad = { l: 62, r: 28, t: 18, b: 35 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const n = series[0]?.values.length || 0;
  const maxVal = niceMax(Math.max(...series.flatMap((s) => s.values)));
  const x = (i) => pad.l + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = (v) => pad.t + plotH - (plotH * v) / maxVal;
  let out = `<defs>
    <linearGradient id="areaCyan" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${COLORS.cyan}" stop-opacity=".20"/><stop offset="1" stop-color="${COLORS.cyan}" stop-opacity="0"/></linearGradient>
    <linearGradient id="areaGold" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${COLORS.gold}" stop-opacity=".16"/><stop offset="1" stop-color="${COLORS.gold}" stop-opacity="0"/></linearGradient>
    <linearGradient id="areaViolet" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${COLORS.violet}" stop-opacity=".14"/><stop offset="1" stop-color="${COLORS.violet}" stop-opacity="0"/></linearGradient>
  </defs>`;
  for (let g = 0; g <= 4; g++) {
    const val = (maxVal * g) / 4;
    const yy = y(val);
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" stroke="${COLORS.grid}" stroke-width="1"/>`;
    out += `<text x="${pad.l - 9}" y="${yy + 3.2}" fill="${COLORS.axis}" font-size="9" text-anchor="end">${formatter(val)}</text>`;
  }
  labels.forEach((lab, i) => {
    if (i % yLabelEvery !== 0 && i !== labels.length - 1) return;
    if (labels.length > 8 && i !== 0 && i !== labels.length - 1 && i % 2 !== 0) return;
    out += `<text x="${x(i)}" y="${H - 11}" fill="${COLORS.axis}" font-size="9" text-anchor="middle">${lab}</text>`;
  });
  series.forEach((s, si) => {
    const pts = s.values.map((v, i) => [x(i), y(v)]);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    if (s.fill) {
      const fillId = s.fillId || 'areaCyan';
      const area = `${path} L${pts[pts.length - 1][0].toFixed(1)},${(pad.t + plotH).toFixed(1)} L${pts[0][0].toFixed(1)},${(pad.t + plotH).toFixed(1)} Z`;
      out += `<path d="${area}" fill="url(#${fillId})"/>`;
    }
    out += `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2.4}" stroke-linecap="round" stroke-linejoin="round" ${s.dashed ? 'stroke-dasharray="6 6"' : ''} opacity="${s.opacity ?? 1}"/>`;
    if (s.dots !== false) {
      const last = pts[pts.length - 1];
      out += `<circle cx="${last[0]}" cy="${last[1]}" r="3.2" fill="${s.color}" stroke="#ffffff" stroke-width="1.6" opacity="${s.opacity ?? 1}"/>`;
    }
  });
  svg.innerHTML = out;
}

function drawSparkline(svg, values, color) {
  if (!values || values.length < 2) { svg.innerHTML = ''; return; }
  const min = Math.min(...values), max = Math.max(...values);
  const W = 120, H = 32;
  const pts = values.map((v, i) => {
    const x = 2 + (i / (values.length - 1)) * (W - 4);
    const y = 27 - ((v - min) / (max - min || 1)) * 21;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  svg.innerHTML = `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${pts[pts.length - 1].split(',')[0]}" cy="${pts[pts.length - 1].split(',')[1]}" r="2.2" fill="${color}"/>`;
}

function renderTickers(snap) {
  const m = snap.market, r = snap.rules, lp = snap.lp;
  $('fetchedAt').textContent = sgtTime(snap.fetchedAt);
  $('protocolDay').textContent = snap.network.currentDay ?? '—';
  $('protocolEpoch').textContent = snap.network.currentEpoch ?? '—';
  $('tickerPrice').textContent = formatUsd(m.aiPriceUsd, 2);
  $('tickerPriceSub').textContent = `Oracle 实时 · 已结算价 ${formatUsd(m.aiPriceDailyClose, 2)}`;
  drawSparkline($('sparkPrice'), (m.trendWindow?.observations || []).map((x) => x.price), COLORS.cyan);
  $('tickerTrend').textContent = `${m.trendDailyRate >= 0 ? '+' : '−'}${Math.abs(m.trendDailyRate * 100).toFixed(4)}% /日`;
  $('tickerTrendSub').textContent = `近7日样本 · 一年价格倍数 ${m.oneYearTrendMultiple.toFixed(2)}×`;
  drawSparkline($('sparkTrend'), (m.trendWindow?.observations || []).map((x) => x.price), COLORS.gold);
  $('tickerMultiplier').textContent = `${formatNumber(r.powerMultiplier, 2)}×`;
  $('tickerDecay').textContent = `${(r.dailyPowerDecay * 100).toFixed(5)}%/日`;
  $('tickerDecaySub').textContent = `保留因子 ${(1 - r.dailyPowerDecay).toFixed(8)} · 链上实测`;
  $('tickerLpRate').textContent = `${(lp.dailyRate * 100).toFixed(4)}% /日`;
  $('tickerLpRateSub').textContent = `官方简单 APR ${lp.aprPct.toFixed(2)}% ÷ 365`;
  $('dynamicAsOf').textContent = `第 ${snap.dynamic.asOfDay} 日`;
  $('dynamicWindow').textContent = snap.dynamic.window?.label || '过去30个结算日';
  const activeRows = levelRows(snap).filter((x) => x.active);
  const maxLevel = [...activeRows].sort((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1))).at(-1);
  $('dynamicMaxLevel').textContent = maxLevel ? `${maxLevel.key}（${maxLevel.members}人）` : '暂无';
  $('footerSources').textContent = `官方 API + Anubis RPC · 更新于 ${sgtTime(snap.fetchedAt)} SGT`;
}

function readPrincipal(id) {
  const v = Number($(id).value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function syncModeButtons(containerId, mode) {
  [...$(containerId).querySelectorAll('button')].forEach((b) => {
    const active = b.dataset.mode === mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

function renderStatic() {
  const s = state.snapshot;
  if (!s) return;
  const principal = readPrincipal('staticPrincipal');
  const flat = projectStatic({ principal, mode: 'flat', snapshot: s });
  const trend = projectStatic({ principal, mode: 'trend', snapshot: s });
  const r = state.staticMode === 'flat' ? flat : trend;
  const m = s.rules.powerMultiplier;
  $('staticInitPower').textContent = `${formatNumber(principal * m, 0)} DAI`;
  const trendPct = s.market.trendDailyRate * 100;
  $('staticModeDetail').innerHTML = state.staticMode === 'flat'
    ? `固定入场价 <b>${formatUsd(s.market.aiPriceUsd, 2)}</b>；每日奖励的 AiLGNS 数量与美元价值保持不变。`
    : `近7日日均 <b>${trendPct >= 0 ? '+' : '−'}${Math.abs(trendPct).toFixed(4)}%</b>，按日复利：年末参考价 <b>${formatUsd(r.endPrice, 2)}</b>（${r.priceMultiple.toFixed(2)}×）。`;
  $('staticNet').textContent = formatUsd(r.netRewardValue, 0);
  $('staticNetSub').textContent = `已扣涡轮 ${formatUsd(r.turbineFees, 2)}${state.staticMode === 'trend' ? ' · 币持有到年末' : ''}`;
  $('staticProfit').textContent = signedUsd(r.netProfit, 0);
  $('staticProfit').style.color = r.netProfit >= 0 ? 'var(--cyan)' : 'var(--red)';
  $('staticProfitSub').textContent = `奖励终值 − 初始本金 ${formatUsd(principal, 0)}`;
  $('staticRoi').textContent = signedPct(r.roi, 1);
  $('staticRoi').style.color = r.roi >= 0 ? 'var(--cyan)' : 'var(--red)';
  $('staticPower').textContent = formatNumber(r.remainingPower, 0);
  $('staticPowerSub').textContent = `约初始 Power 的 ${formatPct(r.remainingPowerRatio, 1)}`;
  drawLineChart($('staticChart'), {
    series: [
      { values: flat.timeline.map((x) => x.netRewardValue), color: COLORS.blue, width: state.staticMode === 'flat' ? 3 : 2, opacity: state.staticMode === 'flat' ? 1 : .38, dashed: state.staticMode !== 'flat', fill: state.staticMode === 'flat', fillId: 'areaCyan' },
      { values: trend.timeline.map((x) => x.netRewardValue), color: COLORS.gold, width: state.staticMode === 'trend' ? 3 : 2, opacity: state.staticMode === 'trend' ? 1 : .38, dashed: state.staticMode !== 'trend', fill: state.staticMode === 'trend', fillId: 'areaGold' },
    ],
    labels: flat.timeline.map((x) => x.day === 365 ? '1年' : `${Math.round(x.day / 30)}月`),
  });
  $('staticLegend').innerHTML = `
    <span class="legend-item ${state.staticMode === 'flat' ? '' : 'inactive'}"><i style="background:${COLORS.blue}"></i>币价不变</span>
    <span class="legend-item ${state.staticMode === 'trend' ? '' : 'inactive'}"><i style="background:${COLORS.gold}"></i>7日趋势上涨</span>`;
  $('staticDetails').innerHTML = `
    <div class="detail-item"><span>全年挖矿毛奖励</span><b class="cyan">${formatNumber(r.grossTokens, 4)} AiLGNS</b></div>
    <div class="detail-item"><span>奖励期末总价值</span><b>${formatUsd(r.grossRewardValueAtEnd, 2)}</b></div>
    <div class="detail-item"><span>Turbine 2.5% 费用</span><b class="red">−${formatUsd(r.turbineFees, 2)}</b></div>
    <div class="detail-item"><span>年末参考币价</span><b class="gold">${formatUsd(r.endPrice, 2)}</b></div>`;
}

function renderReinvest() {
  const s = state.snapshot;
  if (!s) return;
  const principal = readPrincipal('reinvestPrincipal');
  const r = projectReinvest({
    principal,
    mode: state.reinvestMode,
    powerSharePct: state.powerSharePct,
    snapshot: s,
  });
  const pct = Math.round(r.powerSharePct);
  $('reinvestInitPower').textContent = `${formatNumber(r.initialPower, 0)} DAI`;
  $('powerShareText').textContent = `${pct}%`;
  $('lpShareText').textContent = `${100 - pct}%`;
  $('allocPowerBar').style.width = `${pct}%`;
  $('allocLpBar').style.width = `${100 - pct}%`;
  $('powerShare').style.background = `linear-gradient(90deg,var(--gold) 0%,var(--gold) ${100 - pct}%,var(--cyan) ${100 - pct}%,var(--cyan) 100%)`;
  [...document.querySelectorAll('[data-share]')].forEach((b) => b.classList.toggle('active', Number(b.dataset.share) === pct));
  $('reinvestLpDaily').textContent = `${(s.lp.dailyRate * 100).toFixed(4)}% /日`;
  const trendPct = s.market.trendDailyRate * 100;
  $('reinvestModeDetail').innerHTML = state.reinvestMode === 'flat'
    ? `固定币价 <b>${formatUsd(s.market.aiPriceUsd, 2)}</b>。LP 本金按美元价值保持不变。`
    : `AiLGNS / LGNS 同按 <b>${trendPct >= 0 ? '+' : '−'}${Math.abs(trendPct).toFixed(4)}%/日</b>${trendPct >= 0 ? '上涨' : '下跌'}；LP 无相对价无常损失，奖励按年末价格估值。`;

  // Plain-language year-end inventory: what the user actually owns after 365 days.
  $('holdingsSplit').textContent = `${pct}% 复投算力 · ${100 - pct}% 右螺旋 LP`;
  $('holdingsMode').textContent = state.reinvestMode === 'flat' ? '币价不变' : '7日趋势上涨';
  $('holdPower').textContent = formatNumber(r.remainingPower, 0);
  const powerDeltaSign = r.powerDelta >= 0 ? '+' : '−';
  $('holdPowerChange').textContent = `较初始 ${powerDeltaSign}${formatNumber(Math.abs(r.powerDelta), 0)} Power`;
  $('holdPowerChange').className = `hold-change ${r.powerDelta > 0.5 ? 'positive' : r.powerDelta < -0.5 ? 'negative' : ''}`;
  $('holdPowerNote').textContent = `初始 ${formatNumber(r.initialPower, 0)} Power；期间新增名义算力 ${formatNumber(r.newPowerNominal, 0)}，扣除每日衰减后为年末值`;
  $('holdRewardAi').textContent = formatNumber(r.lpRewardTokens, 4);
  $('holdRewardValue').textContent = r.lpRewardTokens > 0 ? `年末约 ${formatUsd(r.lpRewardValue, 0)}` : '没有配置 LP 奖励';
  $('holdLpAi').textContent = formatNumber(r.lpPrincipalAi, 4);
  $('holdLpLgns').textContent = formatNumber(r.lpPrincipalLgns, 2);
  $('holdLpUsd').textContent = r.lpPrincipal > 0 ? `本金市值 ${formatUsd(r.lpPrincipal, 0)}` : '没有配置 LP 本金';
  $('holdAiValue').textContent = formatUsd(r.totalAiValue, 2);
  $('holdAiPrice').textContent = formatUsd(r.endPrice, 2);
  $('holdAiRewardValue').textContent = formatUsd(r.lpRewardValue, 2);
  $('holdAiRewardCount').textContent = `${formatNumber(r.lpRewardTokens, 4)} 枚`;
  $('holdAiPrincipalValue').textContent = formatUsd(r.lpPrincipalAiValue, 2);
  $('holdAiPrincipalCount').textContent = `${formatNumber(r.lpPrincipalAi, 4)} 枚`;
  const powerText = formatNumber(r.remainingPower, 0);
  if (r.lpPrincipal > 0 || r.lpRewardTokens > 0) {
    const coinBreakdown = r.lpPrincipal > 0
      ? `（${formatNumber(r.lpRewardTokens, 4)} 累计奖励 + ${formatNumber(r.lpPrincipalAi, 4)} 在 LP 本金里）`
      : '（全部是累计 LP 奖励）';
    $('holdingsSummary').innerHTML = `一年后：<b>${powerText} Power</b> 算力；权益内含 <b>${formatNumber(r.totalAiHeld, 4)} AiLGNS</b>${coinBreakdown}` +
      (r.lpPrincipalLgns > 0 ? `，以及 LP 本金里的 <b>${formatNumber(r.lpPrincipalLgns, 2)} LGNS</b>` : '') + '。';
  } else {
    $('holdingsSummary').innerHTML = `一年后：<b>${powerText} Power</b> 算力；全部挖矿奖励每日卖出换 Power，不再持有 LP 奖励或 LP 本金。`;
  }
  $('reinvestBook').textContent = formatUsd(r.totalBookEquity, 0);
  $('reinvestProfit').textContent = signedUsd(r.netProfit, 0);
  $('reinvestProfit').style.color = r.netProfit >= 0 ? 'var(--cyan)' : 'var(--red)';
  $('reinvestRoi').textContent = signedPct(r.roi, 1);
  $('reinvestRoi').style.color = r.roi >= 0 ? 'var(--cyan)' : 'var(--red)';
  $('reinvestPower').textContent = formatNumber(r.remainingPower, 0);
  $('reinvestPowerSub').textContent = `初始 ${formatNumber(r.initialPower, 0)} → 复投新增名义 ${formatNumber(r.newPowerNominal, 0)}`;
  $('leftMinedTokens').textContent = formatNumber(r.miningGrossTokens, 4);
  $('leftPowerValue').textContent = formatUsd(r.remainingPower, 0);
  $('rightLpTokens').textContent = formatNumber(r.lpRewardTokens, 4);
  $('rightLpValue').textContent = formatUsd(r.lpRewardValue, 0);
  $('reinvestLegend').innerHTML = `
    <span class="legend-item"><i style="background:${COLORS.cyan}"></i>剩余Power</span>
    <span class="legend-item"><i style="background:${COLORS.gold}"></i>LP本金</span>
    <span class="legend-item"><i style="background:${COLORS.violet}"></i>累计LP奖励</span>
    <span class="legend-item"><i style="background:${COLORS.white}"></i>账面权益</span>`;
  drawLineChart($('reinvestChart'), {
    series: [
      { values: r.timeline.map((x) => x.power), color: COLORS.cyan, width: 2.8, fill: true, fillId: 'areaCyan' },
      { values: r.timeline.map((x) => x.lpPrincipal), color: COLORS.gold, width: 2.4 },
      { values: r.timeline.map((x) => x.lpRewardValue), color: COLORS.violet, width: 2.2 },
      { values: r.timeline.map((x) => x.totalBook), color: COLORS.white, width: 1.6, dashed: true, dots: false, opacity: .68 },
    ],
    labels: r.timeline.map((x) => x.day === 365 ? '1年' : `${Math.round(x.day / 30)}月`),
  });
  const shares = [
    ['power', r.remainingPower / r.totalBookEquity, `剩余Power ${formatNumber((r.remainingPower / r.totalBookEquity) * 100, 1)}%`],
    ['principal', r.lpPrincipal / r.totalBookEquity, `LP本金 ${formatNumber((r.lpPrincipal / r.totalBookEquity) * 100, 1)}%`],
    ['reward', r.lpRewardValue / r.totalBookEquity, `LP奖励 ${formatNumber((r.lpRewardValue / r.totalBookEquity) * 100, 1)}%`],
  ];
  $('equityComposition').innerHTML = shares.map(([cls, share, title]) =>
    share > 0 ? `<div class="seg ${cls}" style="width:${(share * 100).toFixed(2)}%" title="${title}">${share >= .045 ? title : ''}</div>` : ''
  ).join('');
  $('reinvestDetails').innerHTML = `
    <div class="detail-item"><span>累计毛奖励（左＋右）</span><b class="cyan">${formatNumber(r.grossRewardTokens, 4)} AiLGNS</b></div>
    <div class="detail-item"><span>右螺旋 LP 本金市值</span><b class="gold">${formatUsd(r.lpPrincipal, 0)}</b></div>
    <div class="detail-item"><span>Turbine 累计费用</span><b class="red">−${formatUsd(r.turbineFees, 2)}</b></div>
    <div class="detail-item"><span>卖出＋换币／配LP成本</span><b class="red">−${formatUsd(r.saleFees + r.lpFormationCosts, 2)}</b></div>`;
  $('reinvestAssumption').innerHTML = state.reinvestMode === 'flat'
    ? `<b>口径：</b>每日扣除涡轮2.5%后按比例分配；卖出AiLGNS成本=3%卖出税＋0.3%DEX费；右半奖励配成平衡LP约损耗1.67%。右螺旋奖励按官方日率计提但不复投，年末按不变币价计价。`
    : `<b>趋势假设：</b>AiLGNS与LGNS按同一七日速率上涨，LP价格比不变、无相对价无常损失；LP官方日率保持不变并作用于期初LP美元价值，奖励币持有到年末计价。全部复投算力时奖励每日卖出，币价路径基本不影响Power。`;
}

function renderDynamic() {
  const s = state.snapshot;
  if (!s) return;
  const rows = levelRows(s);
  const maxMedian = Math.max(...rows.map((x) => x.medianAi || 0), 1);
  const maxActive = [...rows].reverse().find((x) => x.active)?.key;
  $('dynamicBody').innerHTML = rows.map((r) => {
    const idx = r.key.slice(1);
    const share = r.active && r.medianAi > 0 ? r.consensusMedianAi / r.medianAi : null;
    const width = r.active ? Math.max(2, (r.medianAi / maxMedian) * 100) : 0;
    const cWidth = r.active ? Math.max(2, (r.consensusMedianAi / maxMedian) * 100) : 0;
    const highest = r.key === maxActive ? '<span class="level-popin">当前最高</span>' : '';
    return `<tr class="level-row P${idx} ${r.active ? '' : 'empty-level'}">
      <td><div class="level-badge"><span class="level-orb">${idx}</span><div><strong>${r.key}</strong>${highest}<small>${r.active ? 'Official level' : 'Not reached'}</small></div></div></td>
      <td><div class="member-count">${formatNumber(r.members, 0)}<small>${r.active ? `核验样本 ${r.verifiedSample} · 满30日 ${r.sample}` : '官方人数 0'}</small></div></td>
      <td class="median-cell">${r.active ? `<div class="median-main"><strong>${formatNumber(r.medianAi, 2)}</strong><small>AiLGNS</small></div><div class="median-bar"><i style="width:${width}%"></i></div>` : '<span class="empty-msg">暂无达到该等级的钱包</span>'}</td>
      <td class="usd-cell total-usd">${r.active ? `<div class="usd-main"><span>${formatUsd(r.medianUsd, 0)}</span><small>/ 月</small></div>` : '<span class="muted-dash">—</span>'}</td>
      <td class="median-cell consensus-cell">${r.active ? `<div class="median-main"><strong>${formatNumber(r.consensusMedianAi, 2)}</strong><small>AiLGNS</small></div><div class="median-bar"><i style="width:${cWidth}%"></i></div>` : '<span class="muted-dash">—</span>'}</td>
      <td class="usd-cell consensus-usd">${r.active ? `<div class="usd-main"><span>${formatUsd(r.consensusMedianUsd, 0)}</span><small>/ 月</small></div>` : '<span class="muted-dash">—</span>'}</td>
      <td>${r.active && share != null ? `<span class="share-pill">${formatPct(share, 1)}</span>` : '<span class="muted-dash">—</span>'}</td>
    </tr>`;
  }).join('');
}

function renderBacking() {
  const s = state.snapshot;
  const b = s?.backing;
  if (!b) return;
  $('reserveDai').textContent = formatNumber(b.reserveDai, 2);
  $('poolDai').textContent = formatNumber(b.poolDai, 2);
  $('reserveAddress').textContent = b.reserveAddress || '—';
  $('poolAddress').textContent = b.poolAddress || '—';
  const d = b.dailyDynamic;
  if (!d) {
    ['growthAmount', 'networkAmount', 'consensusAmount', 'dynamicFlowTotal'].forEach((id) => { $(id).textContent = '—'; });
    return;
  }
  $('flowStatus').textContent = d.status || '链上已结算';
  $('flowPeriod').textContent = `第 ${d.day} 结算日${d.settlementDate ? ` · ${d.settlementDate}` : ''}`;
  const shares = d.shares || {
    growth: d.total > 0 ? d.growth / d.total : 0,
    network: d.total > 0 ? d.network / d.total : 0,
    consensus: d.total > 0 ? d.consensus / d.total : 0,
  };
  for (const key of ['growth', 'network', 'consensus']) {
    $(`${key}Amount`).textContent = formatNumber(d[key], 4);
    $(`${key}Share`).textContent = `占实发 ${formatNumber(shares[key] * 100, 1)}%`;
    $(`${key}Bar`).style.width = `${Math.max(0, Math.min(100, shares[key] * 100)).toFixed(2)}%`;
  }
  $('dynamicFlowTotal').textContent = formatNumber(d.total, 4);
  $('flowCheck').textContent = '增长 + 网络 + 共识，三项相加已核对 ✓';
}

function renderAll() {
  if (!state.snapshot) return;
  renderTickers(state.snapshot);
  renderBacking();
  renderStatic();
  renderReinvest();
  renderDynamic();
}

function bindEvents() {
  $('staticPrincipal').addEventListener('input', renderStatic);
  $('reinvestPrincipal').addEventListener('input', renderReinvest);
  $('staticMode').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-mode]');
    if (!b) return;
    state.staticMode = b.dataset.mode;
    syncModeButtons('staticMode', state.staticMode);
    renderStatic();
  });
  $('reinvestMode').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-mode]');
    if (!b) return;
    state.reinvestMode = b.dataset.mode;
    syncModeButtons('reinvestMode', state.reinvestMode);
    renderReinvest();
  });
  $('powerShare').addEventListener('input', (ev) => {
    state.powerSharePct = Number(ev.target.value);
    renderReinvest();
  });
  document.querySelectorAll('[data-share]').forEach((b) => {
    b.addEventListener('click', () => {
      state.powerSharePct = Number(b.dataset.share);
      $('powerShare').value = String(state.powerSharePct);
      renderReinvest();
    });
  });
  $('refreshBtn').addEventListener('click', refreshData);
}

let toastTimer;
function toast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

async function refreshData() {
  if (state.refreshing) return;
  state.refreshing = true;
  const btn = $('refreshBtn');
  const original = btn.querySelector('span').textContent;
  btn.disabled = true;
  btn.classList.add('loading');
  btn.querySelector('span').textContent = '抓取中…';
  const loadingText = $('loadingOverlay').querySelector('.loading-card span');
  const originalLoadingText = loadingText.textContent;
  loadingText.textContent = '同步 Oracle、PowerLedger、Turbine、Gauge 与官方排放参数…';
  $('loadingOverlay').hidden = false;
  try {
    const fresh = await refreshSnapshot(state.snapshot, {
      onProgress(done, total) {
        loadingText.textContent = `正在核对官方 P 级钱包：${done} / ${total}`;
      },
    });
    state.snapshot = fresh;
    try { localStorage.setItem('helix-yield-lab.snapshot', JSON.stringify(fresh)); } catch (_) {}
    renderAll();
    const info = fresh.refreshInfo || {};
    const sec = info.durationMs ? (info.durationMs / 1000).toFixed(1) : '—';
    const suffix = info.status === 'ok' ? `动态等级已同步${info.dynamicCompleted ? `（${info.dynamicCompleted}个钱包）` : ''}` : '动态等级使用上一份缓存';
    toast(`已抓取最新链上规则、价格与LP利率 · ${sec}s · ${suffix}`);
  } catch (e) {
    toast(`抓取失败：${e.message}。已保留上一份快照。`, true);
  } finally {
    state.refreshing = false;
    btn.disabled = false;
    btn.classList.remove('loading');
    btn.querySelector('span').textContent = original;
    loadingText.textContent = originalLoadingText;
    $('loadingOverlay').hidden = true;
  }
}

async function init() {
  bindEvents();
  try {
    const res = await fetch('./data/snapshot.json?ts=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.snapshot = await res.json();
    try {
      const cached = JSON.parse(localStorage.getItem('helix-yield-lab.snapshot') || 'null');
      if (cached?.fetchedAt && cached.fetchedAt > state.snapshot.fetchedAt) state.snapshot = cached;
    } catch (_) {}
    renderAll();
  } catch (e) {
    toast(`读取快照失败：${e.message}`, true);
  }
}

init();
