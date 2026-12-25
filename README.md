# HELIX Yield Lab · by 松悬月

AWAKE HELIX 静态收益、50/50（及任意比例）复投策略与 P1–P7 动态奖励观测站。

这是一个**纯静态网站**，可直接由 GitHub Pages 托管。页面首次加载读取 `data/snapshot.json`；点击“抓取最新数据”会在浏览器中直接调用 Awake Helix 官方 API、Anubis Chain RPC 与第三方候选地址列表，重新计算当前价格、费率、LP 利率和 P 级月收入中位数，并保存在访客自己的浏览器缓存中。无需 Node 服务器、数据库或 GitHub Token。

首屏“协议底盘”参考[阿郎老师的 AiLGNS 观测站](https://dixonwei.github.io/ailgns-monitor/)口径：直接读取协议储备地址的 DAI 余额与 AiLGNS/DAI 主池的 DAI 侧余额；同时显示官方最新已结算日的增长、网络、共识三池实际分配额、各自占比与合计。三池数据取官方 `/api/v1/emission` 的 `growthApproved`、`networkApproved`、`consensusApproved`。

## 部署

将本目录全部文件放到 GitHub 仓库根目录 → Settings → Pages → Deploy from a branch → `main` / `/(root)`。

预期地址：`https://<github-username>.github.io/<repo-name>/`

## 计算口径

- **静态**：DAI×Power 倍率 → Power，每天消耗剩余 Power 的 `dailyPowerDecay`（当前链上实测 0.279452%/日）；奖励以 AiLGNS 按当日参考价折算，扣涡轮 2.5%。
- **静态价格路径**：或保持币价不变，或按最近 7 个日变动的算术平均速率 `trendDailyRate` 每日复利。
- **复投**：每日净挖矿收益按滑杆比例 `算力:LP` 分配。算力部分卖出 AiLGNS（卖出税+ DEX费）后按倍率买新 Power；LP 部分约一半换 LGNS 配平，剩余全部质押 Gauge。LP 奖励按官方 APR÷365 对期初 LP 市值计提，基准不复投。
- **年末持仓清单**：复投结果顶部直接展示剩余 Power、手里的 LP 奖励 AiLGNS、LP 本金仓位内的 AiLGNS + LGNS 数量，以及蓝色总值条“手里的 AiLGNS 总价值（USD）”。总值 =（LP 奖励 AiLGNS + LP 本金中 AiLGNS）× 年末模型价，并拆分奖励与 LP 本金各自美元价值。LP 本金按两币各占一半美元价值反推年末币量；两币同幅涨跌时，代币数量会随年末币价变化。
- **趋势模式下的复投假设**：AiLGNS 与 LGNS 同幅上涨，保持池内比例，因此不计相对价无常损失；LP APR 保持当前官方值，奖励按年末价格估值。全部复投算力时每日卖出，因此价格路径不影响 Power。
- **动态等级**：官方 `/community/{wallet}` 最近 30 个记账日奖励求和，按官方 `/level/{wallet}` 当前等级分组，取中位数；同时列共识模块单列中位数。P6/P7 无人时显示“暂无达到”，以后出现样本自动计算。
- **边界**：Power 面值不可赎回；账面权益把剩余 Power 按 1 DAI 面值计入，不等同可提现现金。未计 Gas、滑点、额外复投费用与退出 Gauge 可能的 5% 保留。

## 数据来源

- `https://awakehelix.io/api/v1/overview`
- `https://awakehelix.io/api/v1/pools`
- `https://awakehelix.io/api/v1/emission`
- `https://awakehelix.io/api/v1/level`、`/level/{address}`、`/community/{address}`
- `https://rpc.anubispace.org`：Oracle、PowerLedger、Turbine、AiLGNS、GaugeLPManager 只读 `eth_call`
- DAI 合约 `balanceOf`：协议储备 `0x27Cb55eE75E777fF972B74B6E68782D12Bd4ec46` 和 AiLGNS/DAI 主池 `0x0a1Cce65d995C6C5100e6F5bA3c388Ef34CEcaf0`
- `https://dixonwei.github.io/ailgns-monitor/data.json`：仅用于发现候选钱包地址，再逐个向官方 API 核对

以上数据源均返回 `Access-Control-Allow-Origin: *`，因此纯静态页面可直接在浏览器刷新。

> 数据研究工具，不构成投资建议。
