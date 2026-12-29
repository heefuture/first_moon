# CloudBase PG 测试环境部署命令

本轮只验证了离线计划和模拟 CLI 调用。真实环境未开通，平台鉴权、SQL 大小限制、命令返回格式和真机取图仍待联调。运营后台仅操作[本机模拟环境](23-发布同步.md)，无法调用本文的真实部署命令。

## 只生成计划

启动本机 PostgreSQL 后运行以下命令。当前工作区版本、源代码、图片和目标信息共同决定本次计划指纹。

```sh
node scripts/cloudbase-deploy.cjs plan
```

省略 `plan` 得到相同结果。无需安装 CloudBase CLI、登录或配置真实环境。本机必须有完整的项目图片素材，部署包禁止使用模拟占位图。没有提供目标信息时，输出 `previewOnly: true` 和预览用标识，只能检查本地计划。预览不连接云端。

## 将来取得测试环境后

以下步骤会实际访问指定的测试环境。只在核准的独立测试环境执行，目录含未完成专业复核的试做稿，不能投产。操作云服务可能消耗资源点。脚本不创建环境、开通计费服务、添加微信小程序关联或发布小程序。

1. 按 [PG 联调说明](22-PostgreSQL.md) 在腾讯云控制台核对环境类型、小程序关联、测试账号和桶权限。请先准备 PG 存储桶，给测试用户必要的读取能力，禁止普通用户修改目录图和直接读写测试表。确认外部调用的网关策略。桶 ID 与对象键分开，示例桶 ID 为 `moon-food-test`，对象键为 `moon-test/steam-apple/v1.png`。本机脚本按桶 ID 和对象键操作。客户端 fileID 格式需在真机上使用实际桶验证。[PG 云存储说明](https://docs.cloudbase.net/storage/pg/faq)
2. 在工程根目录将已核对的 CLI 版本单独安装在本机忽略目录。操作者自行完成登录并确认账号，脚本不接收密码、AppSecret 或 API Key。

```powershell
npm install --prefix ./output/cli-p37 --ignore-scripts --no-save --package-lock=false @cloudbase/cli@3.11.0
node ./output/cli-p37/node_modules/@cloudbase/cli/bin/tcb login
```

3. 在当前终端设置 `WX_TEST_ENV`、`WX_TEST_APPID` 和 `WX_TEST_BUCKET`，分别为已核准的独立测试环境 ID、小程序 AppID 和 PG 存储桶 ID。重新生成计划，检查 `previewOnly` 为 false、目标、代次、可见数量和图片数量。将核对过的环境 ID 和输出中的完整 `fingerprint` 分别赋给下面两个变量。指纹用于检测计划变化，不能替代环境授权。脚本无法替操作者确认微信 AppID 关联及环境的实际业务用途。

```powershell
node scripts/cloudbase-deploy.cjs plan
$testEnv = '核对过的测试环境ID'
$fingerprint = '本次计划的完整指纹'
node scripts/cloudbase-deploy.cjs check --test-env $testEnv --confirm $fingerprint
```

4. `check` 通过 CLI 只读核对 PG 存储桶、同名表归属、现有代次及函数清单。首次部署且 `functionExists` 为 false 时，可用下列命令单独创建 V2 事件函数。已有同名函数时停止，人工核实该函数属于初月测试项目且代码版本匹配。脚本不负责覆盖、删除或升级已有函数。首次创建后需在控制台打开 API Key 设置，绑定本环境服务端身份，并确认调用和数据库访问权限。函数包只包含白名单代码、依赖声明和环境标识。[函数 V2 部署](https://docs.cloudbase.net/cloud-function/v2/deploy) · [运行身份](https://docs.cloudbase.net/cloud-function/v2/env-vars)

```powershell
node scripts/cloudbase-deploy.cjs function --test-env $testEnv --confirm $fingerprint
```

5. 确认目标和函数身份后执行 `publish`。脚本逐一核对本次快照的图片，缺失的对象以禁止覆盖模式创建。现有和新增对象均下载比对字节摘要，单次耗时取决于 CLI 启动和网络。切换目录前再次检查工作区版本和指纹，以一条 SQL 原子更新当前快照，最后核对数据库和事件函数返回的版本头及全部分块。[上传命令](https://docs.cloudbase.net/cli-v1/storage/pg/objects-upload) · [下载命令](https://docs.cloudbase.net/cli-v1/storage/pg/objects-download) · [PG SQL 命令](https://docs.cloudbase.net/cli-v1/db/postgresql/execute)

```powershell
node scripts/cloudbase-deploy.cjs publish --test-env $testEnv --confirm $fingerprint
```

6. 独立执行 `verify` 只检查已部署的图片、PG 快照和云函数返回。真机仍需要另行测试。使用 `node scripts/cloud-project.cjs database` 导出对应的小程序测试工程，此时不必重复手工导入 SQL。

```powershell
node scripts/cloudbase-deploy.cjs verify --test-env $testEnv --confirm $fingerprint
```

## 家庭档案单独部署

上述菜谱发布命令不写入用户数据。新增的三个步骤使用同一套目标校验和指纹，计划已包含家庭函数、标准食材字典和迁移 SQL 的摘要。需要在同一个独立测试环境中单独执行。仅当检查确认目标资源不存在时才执行对应的新建命令。

```powershell
node scripts/cloudbase-deploy.cjs family-check --test-env $testEnv --confirm $fingerprint
node scripts/cloudbase-deploy.cjs family-db --test-env $testEnv --confirm $fingerprint
node scripts/cloudbase-deploy.cjs family-function --test-env $testEnv --confirm $fingerprint
node scripts/cloudbase-deploy.cjs family-check --test-env $testEnv --confirm $fingerprint
```

- `family-check` 仅核对结构标识和函数是否存在，不读取用户档案。目标结构不完整或同名资源归属不明时停止。
- `family-db` 首次创建 `moon_household.accounts` 和 `public.moon_household_v1`。仅允许受信服务端角色执行数据库函数。要在控制台核实实际服务角色授权，确认客户端无法直接查询或修改档案，也不能直接执行 RPC。参考 [CloudBase PostgreSQL 数据库函数](https://docs.cloudbase.net/database/postgresql/functions)。
- `family-function` 只新建 `moonHousehold` 事件函数。为该函数单独设置服务端身份，限制到本项目微信小程序调用。脚本不会覆盖现有同名函数。核对运行上下文中的环境、AppID 与微信身份，再做双账号隔离与清除测试。不接收客户端声明的用户 ID。
- 云函数部署和表创建是独立操作。任一步中断时先重新检查，避免重复部署。CLI 无法模拟真实微信身份，身份注入、权限、函数响应和两台设备的恢复行为需要按 [P3 验收清单](24-P3验收.md) 核验。

## 中断、重试与回滚

- 切换前失败可能遗留未引用图片。核对后重新生成计划并重试。同一键内容有冲突时，请另起图片版本，禁止覆盖。
- SQL 执行超时或远端回读失败时，目标代次可能已切换。先执行 `check` 和 `verify`，核实当前状态。不要删除表或清空存储桶。
- 回滚、撤回、暂停和恢复都先在后台生成新代次，再重新生成部署计划、确认并发布。旧代次及撤回清单倒退会被 SQL 拒绝。目录撤回不会删除云存储对象，存储权限与旧资源清理需独立维护。
- CLI 对身份或权限校验失败时只输出当前阶段与错误提示。请在受信任的本机终端检查登录、CLI 版本、目标环境、Bucket、服务端权限和网关策略。禁止在聊天、Git 或日志中公开密钥。
