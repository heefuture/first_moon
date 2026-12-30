# 初月 · First Moon

一个微信小程序原型，探索家常菜的分餐推荐、按类别换菜和厨房试做记录。菜谱是项目自写的开发样例，未经专业审校，不提供医疗或营养达标判断。

## 本地验证

在[运营后台的离线营养检查页](http://127.0.0.1:38635/nutrition)查看优先待办，或用 `npm run nutrition` 导出 CSV。参见[规则与使用方法](docs/28-辅助审校.md)和[150 份菜谱逐份初审](docs/29-菜谱逐份初审.md)。

按可能商业化的范围准备时，运行 `npm run commercial` 生成[补充食材与图稿核查清单](docs/27-商用核查.md)。程序比对当前发布图片和本机原图，只生成取证材料。公开源码不附图稿、证书或成分数据快照，可用 `npm run commercial -- --source-only` 查看无原件状态。

在本机工作库执行 `npm run review`，可生成[营养和权益双复核看板、试做表与核算工具说明](docs/26-双复核.md)。公开源码可用 `npm run review -- --source-only` 查看示例。复核工具使用 Node.js 24，核算和可选成分包校验另需 Python 3.10 以上版本。核算草稿和授权材料均留在本机。

[P4 本机演练](docs/25-P4本机演练.md) 增加私密相册、打卡日历回看、撤回与清除、天气模拟和[上线检查](docs/25-上线检查.md)。相册只用于测试，请勿上传私人照片。当前版本沿用 [P3](docs/24-P3验收.md) 的家庭配餐、图文换菜、运营审校、版本发布、跨设备档案同步、打卡与留言。运营数据与个人档案分别存放在 [PostgreSQL](docs/22-PostgreSQL.md) 的独立表中。[运营后台](docs/21-菜谱运营后台.md) 只向[本机模拟端](docs/23-发布同步.md)自动发布。微信云端使用[独立的 CloudBase 部署命令](docs/23-CloudBase命令.md)，真实环境尚待验证。

Windows x64 使用 Node.js 24，在项目根目录运行以下命令。其他系统可使用独立 PostgreSQL 17 开发库，连接配置见 P3.6 说明。

```sh
npm ci --ignore-scripts
npm run db:start
npm run db:migrate
npm start
```

打开[本机工作区](http://127.0.0.1:38635/)或[独立演练区](http://127.0.0.1:38635/?lab=1)。安装依赖后也可双击 `scripts/start-ops.cmd`。公开源码未附带插画，可上传自有图片。Git 不跟踪本机数据库、口令、授权凭据和上传图。

进入[演练区发布同步](http://127.0.0.1:38635/?lab=1#versions)，首次同步后可以在发布时勾选「模拟同步失败」，再重试并[预览模拟下发](http://127.0.0.1:38635/today?target=sim&lab=1)。也可运行 `npm run sync:demo` 在临时数据库完整演练。`npm run cloud:plan` 仅生成离线部署计划，需要完整配图。

首次同步目录后打开[打卡日历](http://127.0.0.1:38635/today?target=sim&lab=1#record)，可在「我的 → 家庭档案同步」选择是否开启。使用同一浏览器打开[模拟设备 1](http://127.0.0.1:38635/today?target=sim&lab=1#family) 和[模拟设备 2](http://127.0.0.1:38635/today?target=sim&lab=1&device=2#family)，核对两端家庭档案与日记。仅使用虚构测试数据。

打开[私密相册](http://127.0.0.1:38635/today?target=sim&lab=1#album)，点击「添加照片 → 同意并继续 → 使用示例图 → 确认上传」。本机 PostgreSQL 模拟两个设备的相册同步，微信离线工程仅保存到当前设备。审核由计时器模拟。到[隐私说明](http://127.0.0.1:38635/today?target=sim&lab=1#privacy)可清除模拟端数据。运行 `npm run readiness -- --source-only` 检查源码，具备完整素材和本机数据库时运行 `npm run readiness -- --strict=offline`。

[P3.4 云端菜谱与本地模拟](docs/20-云端菜谱.md) 仍可独立运行。执行 `node scripts/delivery.cjs`，再打开 `design/demo/delivery.html`，可以在首页操作更新、撤回、回滚、暂停、断网与分块中断。模拟无需微信账号。测试云函数从单独的测试环境读取目录，尚未部署。

[P3.3 微信端本地联调](docs/19-微信端联调.md) 的入口也保留在工程根目录。小程序首页使用 150 份试做稿和家庭配餐引擎。进入「我的」可以设置家庭人数、灶眼、时间、库存和忌口。午晚餐可逐道换菜，查看全家份量和备餐清单。

[P3.2 家庭配餐与 42 天版本对照](docs/18-家庭配餐对照.md) 仍可独立体验。在项目根目录运行 `node scripts/season.cjs` 后打开 `design/demo/season.html`。点「42 天版本对照」逐日检查新旧菜单。没有本地图稿时以类别占位。

保留 [P3.1 家庭配餐](docs/17-家庭配餐.md)，运行 `node scripts/family.cjs` 后打开 `design/demo/family.html`，可单独复现原有 66 份试做稿。

[P3 动态配餐与九个场景](docs/16-动态配餐.md) 仍可通过 `node scripts/scenarios.cjs` 生成，入口为 `design/demo/scenarios.html`。

启动测试库后可运行 `npm test`。完整测试需要内部预载数据，纯源码验证命令见 [P3.6 说明](docs/22-PostgreSQL.md)。以下旧版模拟可单独运行。下发测试会临时监听本机回环地址。

```sh
node scripts/delivery.cjs
node --test scripts/release.test.cjs scripts/sync.test.cjs scripts/images.test.cjs scripts/delivery.test.cjs scripts/versions.test.cjs
node --test scripts/mini.test.cjs scripts/recipes.test.cjs scripts/staging.test.cjs scripts/scenarios.test.cjs
node --test scripts/family.test.cjs scripts/timing.test.cjs scripts/family-drafts.test.cjs
node --test scripts/season.test.cjs scripts/season-drafts.test.cjs
node scripts/season.cjs
node scripts/season-drafts.cjs
node scripts/family.cjs
node planner/family-bench.js
node scripts/family-drafts.cjs
node scripts/scenarios.cjs
node scripts/staging.cjs local
```

## 源码范围

- `miniprogram/` 包含微信端界面、共享配餐引擎、版本校验和菜图缓存。根工程默认离线，另行构建的云测试工程禁止退回内置菜单。
- `planner/` 保留引擎兼容入口、受控场景和 42 天对照。
- `workshop/` 保留原内审工具，`workshop/ops/` 为新版后台页面，服务、图片处理和版本管理位于 `scripts/`。
- `cloudfunctions/moonCatalog/` 使用原生 PG 接口只读当前目录。使用构建脚本打包共享校验代码。`cloudfunctions/moonHousehold/` 负责私人档案的身份与版本校验。旧版 `cloudfunctions/moonCatalogTest/` 仅用于 P2 模拟渠道。

公开仓库仅跟踪源码、开发样例与测试。微信实际配置、图片素材、内部工作台数据、授权台账、生成预览和交付包不随代码分发。完整界面、素材预检与工作台数据测试需要本地配套资料。完整开发目录保留 `项目指南.md` 作为内部入口。
