# 初月 · First Moon

一个微信小程序原型，探索家常菜的分餐推荐、按类别换菜和厨房试做记录。菜谱是项目自写的开发样例，未经专业审校，不提供医疗或营养达标判断。

## 本地验证

优先体验 [P3.2 家庭配餐与 42 天版本对照](docs/18-家庭配餐对照.md)。在项目根目录运行 `node scripts/season.cjs` 后打开 `design/demo/season.html`。用 150 份未审稿比较家庭人数、库存、单灶与双灶用时、食物种类和换菜反馈。点「42 天版本对照」逐日检查新旧菜单。没有本地图稿时以类别占位。

保留 [P3.1 家庭配餐](docs/17-家庭配餐.md)，运行 `node scripts/family.cjs` 后打开 `design/demo/family.html`，可单独复现原有 66 份试做稿。

[P3 动态配餐与九个场景](docs/16-动态配餐.md) 仍可通过 `node scripts/scenarios.cjs` 生成，入口为 `design/demo/scenarios.html`。

使用 Node.js 24，以下命令无需安装依赖。下发测试会临时监听本机回环地址。

```sh
node --test scripts/recipes.test.cjs scripts/staging.test.cjs scripts/scenarios.test.cjs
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

- `miniprogram/` 包含微信端界面和现有试用版规则。
- `planner/` 包含独立配餐引擎、受控场景和 42 天对照，尚未接入线上下发。
- `workshop/` 包含内部录入与审校工具的源码。
- `staging/` 和 `cloudfunctions/moonCatalogTest/` 使用独立模拟数据验证只读下发。

公开仓库仅跟踪源码、开发样例与测试。微信实际配置、图片素材、内部工作台数据、授权台账、生成预览和交付包不随代码分发。完整界面、素材预检与工作台数据测试需要本地配套资料。完整开发目录保留 `项目指南.md` 作为内部入口。
