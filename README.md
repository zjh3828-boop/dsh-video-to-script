# 视频转剧本

> **使用前请先读 [DISCLAIMER.md](DISCLAIMER.md)**：本工具仅作技术辅助，输出的版权、合规性、真实性由使用者负责；处理前请确认你拥有素材的合法使用与转录权限，不得用于侵权、违法内容。

把一部短剧视频还原成能看的剧本：台词逐句带时间码，场次头带起止时间，人物带外形标注，最后出 docx 合集和 xlsx 索引。

## 它做什么

一条流水线，七个工具，装进 DeepSeek Harness 后在对话里直接跑：

| 工具 | 作用 |
| --- | --- |
| `video_script_doctor` | 检查 ffmpeg、ffprobe、python（docx/xlsx）、FunASR 四项环境，可一键装 FunASR（约 3-5GB） |
| `video_script_init` | 用视频文件夹或单个视频建项目，规划集数与每集起止 |
| `video_script_media` | 抽 16k 单声道 wav；按 `select='gt(scene,0.22)'` 场景切换抽关键帧，文件名即时间码 |
| `video_script_transcribe` | FunASR 逐句转写，带句级时间戳，写 `transcript.json` 与分集文字稿 |
| `video_script_write` | 校验一集剧本 JSON（场次号、时间码、人物标注、代词、说话人），通过后写分集剧本 |
| `video_script_export` | 出 `<剧名>_<N>集台词文字稿.txt`、`<剧名>_<N>集剧本合集.docx`、`<剧名>_剧集索引.xlsx`、`<剧名>_还原说明.docx`（不出 md） |
| `video_script_status` | 每集抽帧/转写/剧本进度一览 |

画面识别不另接模型：抽出来的关键帧交给当前模型的读图能力，逐帧记人物、场景、动作、景别、闪回、手机屏幕，再按时间码把台词落进对应场次、推断说话人。所以「看得懂画面」这一步是模型干的，「跑得动媒体」这一步是插件干的。

## 产物

```
桌面\视频转剧本\<剧名>\
├─ <剧名>_分集文字稿\第1集.txt     纯台词 + [分:秒-分:秒]（保留转写原样）
├─ <剧名>_分集剧本\第1集.txt       单集剧本正文（含【看点】）
├─ <剧名>_85集台词文字稿.txt       全部集合并，带说明头和每集分节
├─ <剧名>_85集剧本合集.docx        封面、剧情简介、主要人物、分集目录、正文
├─ <剧名>_剧集索引.xlsx            分集索引（8 列）+ 台词全文表
├─ <剧名>_还原说明.docx            原料、处理流程、交付清单、误差提示
└─ episodes\EP01\                  音轨、关键帧、转写、剧本 JSON
```

## 兼容性

| 插件版本 | DSH 版本（DeepSeek Harness 桌面运行时） | 说明 |
| --- | --- | --- |
| **1.6.2**（当前） | **0.2.2-rc.5** | 开发与验证都在这版 DSH 上做的 |
| 1.0.0 – 1.6.1 | 0.2.2-rc.5 | 同上 |

`package.json` 里用 `engines.dsh: ">=0.2.2-rc.5"` 声明了最低 DSH 版本；版本不够时插件管理器会拦住安装。
逐版变更（插件版本 / 日期 / 对应 DSH 版本）见 [CHANGELOG.md](CHANGELOG.md)。

## 装法

### 0. 前提

- **DeepSeek Harness**（Desktop 版自带 Python 运行时；没有的话自己装 Python 3.10-3.12）
- 能联网：首次装依赖要从网上下载

### 1. 装进 DeepSeek Harness

```bash
# 在 GitHub 页面上点 Code → Download ZIP 解压，或者
git clone <页面上给你的仓库地址>
```

然后：**设置 > 插件 > 添加插件**，选解压/克隆出来那一层目录（里面有 `package.json` 的那层）。
装完**重启一次 DSH**，设置页和侧边栏才会出现入口。

也可以让 agent 用 `plugin_manager` 的 `install_bundle` 装这个目录。

### 2. 依赖：插件自己装

装完直接用，缺什么它自己补（都在 `%DSH_HOME%\video-to-script\` 下，不污染系统环境）：

| 依赖 | 什么时候装 | 装到哪 |
| --- | --- | --- |
| ffmpeg / ffprobe | 第一次抽音轨或抽帧时（约 200MB 静态包） | `bin\` |
| python-docx / openpyxl | 第一次导出 docx/xlsx 时（约 10MB） | `venv-render\` |
| FunASR + PyTorch (CPU) | 第一次语音转写时（约 3-5GB，十分钟上下） | `venv\` |

也可以在「设置 > 视频转剧本」里点「立即安装」，或跑 `video_script_doctor` 看状态。不想自动下载就在设置里关 `autoInstall` / `autoInstallAsr`，自己把 ffmpeg 放进 PATH、把路径写进 `settings.ffmpegPath`。

FunASR 这套是 Paraformer-Large 中文模型 + FSMN-VAD 断句 + CT-Punc 标点，CPU 也能跑，支持热词表和句级时间戳。

### 3. 下载后常见的坑

| 现象 | 原因与处理 |
| --- | --- |
| 装完看不到入口 | 要重启 DSH；入口是「设置 > 视频转剧本」和「左侧边栏底部按钮」，没有独立页面 |
| 点安装一直转 | 首次 ffmpeg 约 200MB、FunASR 约 3-5GB；看面板状态或 `%DSH_HOME%\video-to-script\provision.json` |
| 下载卡住 | 内置 60 秒无数据自动换镜像；还不行就手动下 ffmpeg 写进 `ffmpegPath` |
| 提示没有 Python | 装 Python 3.10-3.12（勾 Add to PATH），或用 DSH Desktop 自带运行时 |
| 转写很慢 | CPU 跑 FunASR 一部 70 集剧要几小时，按集跑、别一次全塞进去 |
| 说话人标错 | 靠画面推断，群戏/旁白会错；没把握的标「男声」「女声」，属于预期 |

## 新会话怎么接上项目

面板里建的项目、或者别的会话跑过的项目，换一个对话继续做时不用报路径：

1. 说「转写剧本 / 继续 / 导出」→ agent 先调 `video_script_projects`（列出所有项目，最近更新的排第一）
2. 后面 `video_script_media` / `transcribe` / `write` / `export` / `status` **不带 `project` 参数就自动用最近那个项目**，返回里会写「用的是最近更新的项目：…」
3. 项目根目录会记进 `%DSH_HOME%\video-to-script\projects.json`，所以交付根目录改过、项目建在别的盘也能找到；面板同时扫「设置里的交付目录」和「桌面\视频转剧本」

## 界面

两个入口，内容一样：**设置 → 视频转剧本**，和**左侧边栏底部「视频转剧本」按钮**（打开同一个全屏面板）。

面板里能干的事：

- **运行环境**：ffmpeg / python-docx / FunASR 三张卡，缺哪个点「立即安装」，装完自动变绿。
- **新建项目**：填视频文件夹（可点「选择文件夹」走系统选择框）、剧名、只做部分集（`5-10` / `1,3,7`），点「创建项目」。
- **项目列表**：每行显示 `集数 · 抽帧 x/N · 转写 x/N · 剧本 x/N`，带「打开目录」「抽音轨+抽帧」「逐句转写」「导出交付物」四个按钮，跑的时候行内显示进度条。
- **设置**：交付根目录（可「选择目录」）、场景切换阈值（推荐 0.22）、每集最少/最多帧（推荐 12 / 36）、关键帧最长边（推荐 800）、热词表、自动安装开关，右上角「恢复推荐值」一键回默认。这套推荐值是按 100 秒竖屏短剧实测定的：99.6 秒检出 57 个切点，0.22 不漏、0.30 会丢 14 个，36 帧覆盖约六成（要全切点填 57）。

分集剧本那一步要读画面，仍然回到对话里让 agent 逐帧看图（面板只负责机械活）。

> 面板里改的所有东西就是 `%DSH_HOME%\video-to-script\settings.json` 的内容，不用手工编辑那个文件；「交付根目录」只是其中一项（产物放哪）。

## 用法

对话里说一句就行：

> 把 `D:\剧\第1-70集` 转成剧本，剧名《这个反派我不当了》

只想做一部分时加选集（集数不设上限，85 集、200 集都行）：

> 只用第 5 到第 10 集，剧名《XX》　→　`video_script_init` 带 `only: "5-10"`

`only` 支持 `"5-10"`、`"1,3,7"`、`"1-10,20-30"`；后续 `video_script_media` / `video_script_transcribe` / `video_script_status` 的 `episodes` 也认同样的写法，可以分批跑。

或者按步骤来：

1. `video_script_doctor` —— 先看环境齐不齐。
2. `video_script_init` —— 建项目，返回 `root`。
3. `video_script_media` —— 抽音轨和关键帧。
4. `video_script_transcribe` —— 逐句转写（人名给 `hotwords`）。
5. 逐帧读图，写这一集的 `scenes`，交给 `video_script_write`。
6. 全部集写完，`video_script_export` 出交付物。

## 配置

设置存在 `%DSH_HOME%\video-to-script\settings.json`（没设 `DSH_HOME` 时退回 `%USERPROFILE%\.dsh\video-to-script\settings.json`），用 `video_script_doctor` 的 `settings` 参数写：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `outputRoot` | 桌面\视频转剧本 | 交付根目录 |
| `ffmpegPath` / `ffprobePath` | 自动探测 | 绝对路径 |
| `asrPythonPath` | 自动探测 venv | 装好 funasr 的解释器 |
| `pythonPath` | DSH 自带 python | 生成 docx/xlsx |
| `hotwords` | 空 | 人名、地名、专有名词 |
| `sceneThreshold` | 0.22 | 越大切点越少 |
| `minFrames` / `maxFrames` | 8 / 18 | 每集抽帧上下限（原提示词规范）；100 秒竖屏短剧切点密，面板可一键切「密集模式 12 / 36」 |
| `frameMaxEdge` | 800 | 关键帧最长边像素 |
| `autoInstall` | true | 缺 ffmpeg / python-docx 时自动装 |
| `autoInstallAsr` | true | 缺 FunASR 时自动装（约 3-5GB） |
| `pipIndex` | 清华镜像 | 装依赖时的 pip 源 |

## 已知限制

- 说话人靠画面推断，群戏、旁白、快速剪辑可能标错；没把握的标「男声」「女声」，不硬猜人名。
- AI 仿真人短剧同一角色不同镜头发型服装会变，人物标注以当集画面为准。
- 场次时间码取该场第一帧与最后一帧；场内镜头切换不算换场。
- 语音转写对词容易误判：剧本正文按上下文修正，纯台词稿保留转写原样便于核对。
- 单个视频文件拆集只支持按时长均分或手工给起止；有切点就用文件夹方式。

## 仓库结构

```
index.js              插件入口：7 个工具 + video-to-script skill + 面板接口
client.js             浏览器端产物（build-client.mjs 从 ui.js 生成，已提交）
ui.js                 设置页与侧边栏面板的源码
build-client.mjs      把 ui.js 包装成 window.__ModuleLoader__ 契约
lib/env.mjs           定位 ffmpeg / python、跑子进程、时间码
lib/provision.mjs     依赖自举：自动下 ffmpeg、建 venv、装 python-docx / FunASR
lib/panel.mjs         面板数据层：依赖状态、项目列表、安装与打开目录
lib/media.mjs         ffprobe、抽音轨、场景切换抽帧
lib/project.mjs       项目与集数规划
lib/asr.mjs           FunASR 调用、分集文字稿
lib/script.mjs        剧本校验与渲染
lib/export.mjs        合集与索引
python/asr_funasr.py  FunASR 转写脚本
python/render.py      docx / xlsx 渲染
skills/video-to-script/SKILL.md  给 agent 的工作流说明
test/                 单测、接口冒烟、客户端渲染冒烟
```

跑测试：`node --test "test/*.test.mjs"`（需要 Python 3.10+ 与 python-docx/openpyxl 才能跑导出用例；装了 ffmpeg 时媒体用例会跑真抽帧，没装就自动跳过）

改了 `ui.js` 要重新打包：`node build-client.mjs`，然后再重启 DSH。

## 验证过什么

- **81 个用例全过**：剧本格式与校验 14、导出与合集结构 8、媒体 5（真 ffmpeg 抽帧）、选集与集数 9、交付自查 6、工程与时间码 7、依赖自举 5、面板数据 8、接口冒烟 6、客户端渲染 3…
- **85 集规模实测**：85 集假项目导出耗时 2 秒，四个交付物齐全；120 集编号 `EP120`、文件名 `<剧名>_120集…` 正常。
- 产物格式按真实交付的文件对齐过：分集文字稿（`第N集　台词文字稿` + `[分:秒-分:秒]`）、分集剧本（`【看点】` + `△ 空格动作` + 闪回插叙）、合并台词稿（说明头 + 每集分节）、合集 docx（封面 4 行 + 简介 + 主要人物 4 列表 + 目录 + 正文）、索引 xlsx（`分集索引`/`台词全文` 两张表）。
- **交付前自查**：集数齐全、集名重复、人物名近形重名、每句台词在当集转写里找出处（相似度阈值 0.62），结果进 `work/audit.json` 和还原说明。
- 真实 FunASR 1.4.29 + torch 2.15 CPU：用中文 TTS 音频跑通逐句转写，拿到句级时间戳。
- 干净环境模拟：空 `DSH_HOME` 下自动下 ffmpeg（119MB）并校验通过；无 python-docx 时 18 秒建好 `venv-render` 装齐依赖。
- 面板接口用假 webServer 走了一遍：status / settings / install / reveal 都通，跨站 origin 被挡，打开目录限制在交付目录与插件数据目录内。

## 风险提示

本工具仅作为技术辅助工具提供。
工具输出的字幕、文案、脚本内容的版权、合规性、真实性由使用者自行负责。
使用本工具处理视频前，请确保你拥有对应视频的合法使用、转录权限，不得用于侵权、违法内容。
本工具不保证识别准确率、结果无差错，因使用本工具产生的一切后果由使用者自行承担。

授权与补充条款见 [LICENSE](LICENSE)（MIT License + 补充风险说明），完整声明见 [DISCLAIMER.md](DISCLAIMER.md)。以上提示会随每次导出写进 `<剧名>_还原说明.docx`。
