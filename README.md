# Sparks Mission Workbench

Sparks 是一个以 TypeScript 构建的太阳系任务设计与轨迹传播工作台。v0.2 聚焦地球低轨（LEO）到火星任务：在浏览器中定义任务、生成 patched-conic/Lambert 设计方案、编辑机动节点，并将设计轨迹与 N-body 数值传播结果并排审查。

> **English:** Sparks is a TypeScript mission-design and trajectory-analysis workbench for reproducible engineering studies and interactive visualization. It is not a flight-certified navigation system.

## v0.2 功能

- 地火任务向导：配置出发时间、地球/火星泊车轨道、飞行时间、湿质量、干质量和比冲。
- 地火 patched-conic 规划：用太阳中心 Lambert 解连接地球与火星，并计算地球逃逸注入、火星捕获预算、C3 与到达 `v∞`。
- 任务工作区：三维太阳系、任务时间轴、事件列表，以及可视化和数值化的机动节点编辑器。
- 双轨迹对照：同时显示设计阶段的计划轨迹和 Web Worker 中计算的 N-body 传播轨迹。
- 任务指标：预算总 `Δv`、理想火箭方程估算的预算末质量、C3、计划火星到达 `v∞` 和传播末端偏差。
- 版本化任务文档：严格校验的 `MissionDocument` v1、旧格式迁移、JSON 导入/导出、本地草稿和完整撤销/重做历史。
- 物理一致性修复：低阶行星系统质心星历在作为独立引力源时转换为天体中心状态，避免重复叠加已建模卫星造成的中心偏差。

详细变更见 [CHANGELOG.md](CHANGELOG.md)，物理坐标系和单位约定见 [docs/physics-conventions.md](docs/physics-conventions.md)。

## 快速开始

要求 Node.js `^20.19.0` 或 `>=22.13.0`。如果依赖已经安装，在项目根目录直接启动开发服务器：

```bash
npm run web:dev
```

浏览器打开 [http://localhost:5173/](http://localhost:5173/)。Vite 会在源码变化时自动刷新页面；终端按 `Ctrl+C` 停止服务。

构建并预览生产版本：

```bash
npm run web:build && npm run web:preview
```

然后打开 [http://localhost:4173/](http://localhost:4173/)。`web:build` 的产物位于 `dist-web/`。

运行完整验证：

```bash
npm run check
```

该命令依次执行核心、测试、Web 和 Worker 的类型检查，ESLint、Prettier、覆盖率测试、Python 星历预处理测试、库构建和 Web 构建。全新检出仓库时先运行一次 `npm install`。

## 使用工作台

1. 在左侧任务向导中设置 Epoch、泊车轨道、航天器参数和飞行时间。
2. 生成地火方案。系统从地球/火星的天体中心状态求解太阳中心 Lambert 转移，再通过 patched-conic 计算 LEO 注入和火星捕获预算。当前只有注入与用户添加的 TCM 是传播指令；在加入火星遭遇目标器前，捕获预算不会被错误地当作到达 Epoch 的脉冲执行。
3. 在右侧机动列表或数值检查器中修改 TCM 的点火时刻、`Δv`、方向和比冲；也可直接拖动三维视图中的节点。地球逃逸注入固定在任务 Epoch；手动新增节点均视为 TCM，不替代单独展示的火星捕获预算。
4. 用底部时间轴检查事件顺序，并比较青色虚线的计划轨迹与黄色实线的传播轨迹。拖动后松开时间轴时，专用 Worker 会从任务初态精确传播到所选时刻，不会跨脉冲插值。
5. 观察指标面板，尤其是推进剂余量与传播末端偏差。设计解收敛不等于 N-body 传播自动命中火星。

Hohmann 按钮只评估圆形、共面轨道下的理论机会窗口，不会把不适用的 LEO→日心脉冲序列加入任务；需要可传播的地火节点时使用 Lambert/patched-conic 方案。

“手动推进”是实时沙盒实验：它只改变当前动画状态，不写入任务文档，也不进入后台传播轨迹或时间轴。需要可复现的修正应新增 TCM 节点。

## 任务文档、保存与撤销

- 页面将当前 `MissionDocument` 自动保存为浏览器本地草稿；刷新页面后会尝试恢复。
- **导出 JSON** 下载带 `schemaVersion` 的完整任务文档，包含任务边界、航天器、机动节点和传播设置。
- **导入** 会先解析和严格校验 JSON；不支持的字段、非法数值、重复节点、越界时刻或超过 100,001 个传播样本的设置会被拒绝。未标版本或显式 v0 的旧文档会迁移到 v1。
- 顶栏按钮支持撤销和重做；快捷键为 `Ctrl/⌘+Z` 与 `Ctrl/⌘+Shift+Z`。历史覆盖整个任务文档，而不只是单个输入框。

如果需要在代码中处理任务文件，可使用 `decodeMissionDocument`、`parseMissionDocumentJson`、`encodeMissionDocument` 和 `MissionSession`。解析器不会信任外部 JSON，导出前也会再次验证。

## 指标含义

| 指标          | 含义                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| 预算总 `Δv`   | 当前可执行机动节点的速度增量模长之和，加上计划的火星捕获预算。                                       |
| 预算末质量    | 使用可执行节点与捕获预算的比冲按理想火箭方程顺序估算；低于干质量时标记质量失败，不包含任务裕度模型。 |
| C3            | 地球出发双曲超速 `v∞,Earth` 的平方，单位 `km²/s²`。                                                  |
| 计划火星 `v∞` | Lambert 到达速度相对火星速度的双曲超速，发生在捕获机动之前；TCM 后不会自动重新求解该设计预算。       |
| 传播末端偏差  | 到达 Epoch 时 N-body 传播航天器位置与火星天体中心的距离。它是独立验证诊断量，不是导航误差协方差。    |

## 计划轨迹与传播轨迹

两条轨迹回答不同问题，不能混为同一个“真值”：

- **计划轨迹（planned）**：太阳点质量下的零圈 Lambert/两体转移，并用 patched-conic 将地球注入与火星捕获预算接到日心段；适合方案设计和预算分析。
- **传播轨迹（propagated）**：从计划初始状态和机动节点出发，由数值积分器施加配置的多体引力和推进模型；Web 端在 Worker 中执行，避免阻塞交互。

当前 Earth→Mars 策略接受 60–500 天飞行时间、160–2,000 km 地球泊车轨道与 100–2,000 km 火星目标轨道；任务文档与界面使用同一组边界。

传播末端偏差揭示两体设计与多体传播之间的差异，也会暴露 Epoch、状态拼接或机动编辑造成的不一致。若要使传播轨迹收敛到目标，需要进一步加入目标器、差分修正和中途修正能力。

## 架构

| 模块                                                                 | 职责                                                                 |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [`src/mission/`](src/mission/)                                       | `MissionDocument` 编解码、旧格式迁移、会话状态与撤销/重做。          |
| [`src/planner/earthMarsMission.ts`](src/planner/earthMarsMission.ts) | 地火 Lambert + patched-conic 方案、轨迹采样和任务指标。              |
| [`src/planner/`](src/planner/)                                       | 通用 Lambert、Hohmann 评估和机动规划。                               |
| [`src/ephemeris/`](src/ephemeris/)                                   | 低阶分析星历、Horizons/SPICE 管线及天体中心修正。                    |
| [`src/dynamics/`](src/dynamics/)                                     | 多体点质量引力、可选 J2、推进模型和 Dormand–Prince 5(4) 自适应积分。 |
| [`src/predictor/`](src/predictor/)                                   | 可复用的轨迹预测接口。                                               |
| [`clients/web/`](clients/web/)                                       | Three.js 工作台、任务编辑器、指标面板和传播 Worker。                 |

公共库入口为 [`src/index.ts`](src/index.ts)，所有核心物理量使用 SI 单位，时间基准为自 J2000 起的 TT 秒。

## 物理可信边界

Sparks v0.2 面向任务设计研究、教学和软件验证，不面向制导、导航与控制的飞行运行：

- patched-conic、零圈 Lambert 和低阶分析星历用于早期方案研究；它们不包含高精度行星星历、完整摄动、有限燃烧、导航测量误差或统计协方差。
- N-body propagated miss 独立展示，不能用 Lambert 残差替代。当前偏差代表“按当前模型传播后与火星天体中心的几何距离”，不是导航级命中精度。
- 分析星历中的主行星轨道元素描述行星系统质心。动力学使用独立主星与卫星引力时，Sparks 会按已建模卫星的质量加权状态把主星转换到物理天体中心（body-center correction）；Horizons/SPICE 管线仍保留其声明的目标语义。
- SPICE 采样表采用线性插值，精度取决于内核、时间覆盖和采样间隔；分析星历只是离线回退基线。
- 默认太阳中心动力学坐标系包含平移间接加速度，但不是旋转坐标系；固定 J2000 的 J2 轴和简化总质量模型也限制了精度。

需要任务级结论时，应换用经验证的高精度星历和力模型，执行独立交叉验证，并由合格的飞行动力学流程复核。

## 星历工具

```bash
# 从 JPL Horizons 获取网络快照。
npm run ephemeris:fetch -- --utc=2026-04-16T00:00:00Z --bodies=earth,mars,jupiter

# 从已验证的 HTTPS SPICE 内核生成采样表；失败时允许使用仓库样例。
npm run spice:preprocess

# 不使用 spiceypy 或网络，显式走离线回退路径。
npm run spice:preprocess:offline

# 强制使用真实内核，缺失或失败即退出。
npm run spice:preprocess:strict
```

参与开发前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。
