# P3.6 · PostgreSQL 开发与部署

运营后台以 PostgreSQL 为唯一写入库。原 P3.5 SQLite 和 P3.4 版本文件只用于首次迁移。小程序继续在设备端配餐，云函数通过 CloudBase 的原生 PG 接口读取一份已经发布的测试目录。当前没有连接微信云端。`npm run db:migrate` 还会校验[家庭档案的独立表与访问函数](../database/003-household.sql)，并安装独立的[本机相册表](../database/004-album.sql)，不改变运营库的结构版本号。相册包含私有测试图片，备份与清理时请一并考虑。相册模拟只用于本机，不向微信部署。详见 [P4 本机演练](25-P4本机演练.md)。联调方式见 [P3 开发验收](24-P3验收.md)。

## 启动与停止

Windows x64、Node.js 24，工程根目录执行以下命令。

```sh
npm ci --ignore-scripts
npm run db:start
npm run db:migrate
npm start
```

- 安装一次依赖后可直接双击 `scripts/start-ops.cmd`。打开[工作区](http://127.0.0.1:38635/)、[演练区](http://127.0.0.1:38635/?lab=1) 或[小程序预览](http://127.0.0.1:38635/today)。录入、审校与回滚见 [后台使用说明](21-菜谱运营后台.md)。
- `npm run db:status` 检查项目专用实例。退出后台按 Ctrl+C，然后按需执行 `npm run db:stop`。停止或启动命令仅管理项目自己的实例。
- 本机启动器使用 PostgreSQL 17.12 二进制包，监听 `127.0.0.1:55436`，数据库为 `postgres`。账号使用随机口令和 SCRAM。日常连接使用非管理员角色 `moon_local_app`。不注册 Windows 服务，不依赖系统 PATH 中的 PostgreSQL。
- 已有独立开发库或使用其他系统时，给后台进程设置 `MOON_DATABASE_URL`，跳过 `db:start`，直接执行迁移和启动。开发账号需有建 schema 权限。请指向专用开发库，首次连接会写入本地内部工作稿。不要指向生产库或用它配置微信客户端。外部库由使用者自行管理。连接不可用时后台不会回退 SQLite。

## 迁移与存储

迁移前先停旧版后台，保留原目录。迁移命令和后台首次打开工作区使用相同逻辑。安装脚本位于 [001-operations.sql](../database/001-operations.sql)，由 Node 在事务中调用。运营数据位于非公开的 `moon_ops` schema 下。[002-delivery.sql](../database/002-delivery.sql) 将结构升级到 2，补齐当前代次的同步任务，并为工作区和演练区建立不同的模拟目录。

| 对象 | 数据和约束 |
| --- | --- |
| `schema_version` | 记录结构版本，发现不兼容版本停止写入 |
| `workspaces` | 工作区 work、演练区 lab 各自记录导入来源、初始数量、代次及时间 |
| `recipes` | 每份菜谱一行，按区和编号唯一。JSONB 保留食材、计量、工作稿历史与复核记录。菜名、分类、工作版本和状态可直接用 SQL 查询 |
| `releases` | 每个区按代次追加，禁止原地改删。使用 JSON 保持旧档案字段顺序及校验值 |

1. 按区读取旧 SQLite 的菜谱、修订号和时间，校验审校历史。工作区读取 `output/初月-P3.4版本库/`，演练区读取 `output/初月-P3.5运营后台/lab/versions/`。核对版本链和撤回记录。
2. 没有旧工作库时从项目的 150 份试做稿初始化。没有旧版本档案时生成 R1。缺少已发布菜谱对应的审校记录时中止。
3. 每区在独立事务中导入、读回并逐条比较。失败自动回滚该区。再次运行只校验已经迁移的区，不覆盖后续编辑。原 SQLite 和 JSON 文件不再随编辑和发布而更新。
4. 写入对当前区加行锁，再核对工作稿修订号和目录代次。读操作使用一致性快照。发布前复核权限材料、日期及版本图片，失败不会更新目录。文件系统与数据库无法共同提交，异常退出可能留下未引用的不可变图片。

### 备份和恢复

停止后台和项目专用 PostgreSQL 后，将以下目录按同一时间点备份。实例目录含本地口令，限制访问，不上传到 GitHub。恢复时保持数据库主版本一致，先保留当前副本。外部开发库请单独备份 `moon_ops` schema。

- `output/初月-P3.6-postgres/` 包含数据库和本地凭据。
- `output/初月-P3.5运营后台/` 保留两区上传图片、演练发布图及旧 SQLite。
- `design/food/versions/` 保存工作区发布图。原有界面和菜谱素材也需单独备份。
- `output/初月-P3.4版本库/` 作为迁移前档案保存。

## 新建 CloudBase PG 测试环境

选择 **PostgreSQL** 类型。传统环境不能直接改为 PG。小程序可以关联 PG 环境，数据库管理使用腾讯云侧控制台。[环境创建说明](https://docs.cloudbase.net/quick-start/create-env) · [微信小程序接入 PG](https://docs.cloudbase.net/quick-start/pg-in-miniprogram)

### 导出与发布顺序

1. 先在工作区完成审核与发布。测试目录仍包含未审的初始试做稿，仅供联调。用 `node scripts/cloud-project.cjs local` 生成离线测试工程。两种模式的完整打包都需要内部图稿。
2. 获取测试小程序 AppID、PG 环境 ID、云存储桶标识，在本机设置 `WX_TEST_APPID`、`WX_TEST_ENV`、`WX_TEST_BUCKET`。执行 `node scripts/cloud-project.cjs database` 仅导出文件，无任何上传或部署动作。目录为 `output/初月-P4-database-menu-rN/`，冲突时设置不同的 `MOON_BUILD_SUFFIX`。
3. 在指定测试环境核对存储桶权限。按 `data/images.json` 上传 `storage/moon-test/` 下的新版本图片，保持文件路径和旧版内容不变。
4. 在该 PG 测试环境的 SQL 编辑器中核对并整体执行 `data/active.sql`。只发布 `public.moon_catalog_test_v3` 表中 `id='active'` 的 `snapshot` 字段。目录不含内部签核、备注、被撤回条目正文。暂停时条目为空。SQL 按表标记检查归属，拒绝更旧代次、同代次不同内容和撤回清单回退。回滚在后台生成新代次后重新导出。不要把运营库建表脚本或本机数据库备份上传到小程序。
5. 部署导出目录内的事件云函数 `cloudfunctions/moonCatalog`，安装其固定依赖。云函数使用 `@cloudbase/node-sdk` 的 `rdb()`，无需客户端数据库口令或文档型数据库插件。V1 使用运行角色临时凭据，V2 在云函数控制台的「API Key 设置」中绑定本环境的服务端 Key。由平台注入，禁止写入仓库、提交聊天或传给小程序。[V1 环境授权](https://docs.cloudbase.net/cloud-function/resource-integration/cloudbase) · [V2 环境变量](https://docs.cloudbase.net/cloud-function/v2/env-vars)
6. 生成的 SQL 启用行级安全，撤回公开和普通用户表权限，给已存在的 `service_role` 授予该表 SELECT。服务端 Key 可绕过行级安全，需另外检查网关 OPA、云函数调用权限和实际运行身份，确认普通用户无法直读或修改表。测试账号检查首拉、缓存、图片、撤回、暂停、权限异常及恢复。[权限模型](https://docs.cloudbase.net/authentication-v3/permission) · [PG 授权](https://docs.cloudbase.net/database/postgresql/authorization-model)

当前发布按钮更新开发库后自动同步到[本机模拟端](23-发布同步.md)。真实测试环境使用[独立部署命令](23-CloudBase命令.md)。已导出或已部署的云端快照不会随本地审核到期自动变化，需另行发布撤回或暂停版本。真实环境的运行身份、权限、存储和真机表现仍待验证。

## 验收

开发库运行后，可用下面的命令运行本阶段纯源码测试。测试为每个用例新建随机命名的独立数据库，结束后清理。默认使用本项目专用实例，其他系统需单独设置 `MOON_TEST_DATABASE_URL` 指向有建库权限的隔离测试实例。测试不读取运营库连接地址。

```sh
node --test scripts/pg-*.test.cjs scripts/ops-*.test.cjs scripts/operations.test.cjs scripts/cloud-project.test.cjs scripts/release.test.cjs scripts/delivery.test.cjs scripts/versions.test.cjs
```

完整开发目录可执行 `npm test`。可选的 `node scripts/ops-browser.cjs` 还需本机 Chrome 与可加载的 Playwright，使用临时数据库，截图写入 `output/P3.7/`。
