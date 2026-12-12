# 视频转剧本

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
| `video_script_export` | 出 `台词文字稿.txt`、`剧本合集.md/.docx`、`剧集索引.xlsx` |
| `video_script_status` | 每集抽帧/转写/剧本进度一览 |

画面识别不另接模型：抽出来的关键帧交给当前模型的读图能力，逐帧记人物、场景、动作、景别、闪回、手机屏幕，再按时间码把台词落进对应场次、推断说话人。所以「看得懂画面」这一步是模型干的，「跑得动媒体」这一步是插件干的。

## 产物

```
桌面\视频转剧本\<剧名>\
├─ 分集文字稿\第1集.txt      纯台词 + 每句起止时间码（保留转写原样）
├─ 分集剧本\第1集.txt        单集剧本正文
├─ 台词文字稿.txt            全部集合并
├─ 剧本合集.md / .docx       封面、剧情简介、人物表、分集目录、正文
├─ 剧集索引.xlsx             索引表（场次、场景、人物、梗概、钩子、字数）+ 全部台词表
└─ episodes\EP01\            音轨、关键帧、转写、剧本 JSON
```

## 装法

### 1. 装进 DeepSeek Harness

- 插件市场/本地目录：**设置 > 插件 > 添加插件**，选这个仓库的目录。
- 或者命令行交给 agent：让它用 `plugin_manager` 的 `install_bundle` 安装这个目录。
- 装完新开一个会话，`video_script_doctor` 和 `video-to-script` skill 就都在了。

### 2. 依赖：插件自己装

装完插件直接用就行，缺什么它自己补（都装在 `%DSH_HOME%\video-to-script\` 下，不污染系统环境）：

| 依赖 | 什么时候装 | 装到哪 |
| --- | --- | --- |
| ffmpeg / ffprobe | 第一次抽音轨或抽帧时（约 200MB 静态包） | `bin\` |
| python-docx / openpyxl | 第一次导出 docx/xlsx 时（约 10MB） | `venv-render\` |
| FunASR + PyTorch (CPU) | 第一次语音转写时（约 3-5GB，十分钟上下） | `venv\` |

也可以先跑 `video_script_doctor` 看进度和安装状态；不想让它自动下载，就在设置里写 `autoInstall: false` / `autoInstallAsr: false`，然后自己把 ffmpeg 放进 PATH、把路径写进 `settings.ffmpegPath`。

唯一的硬前提是**本机有 Python 3.10-3.12**（DSH 自带运行时也算），venv 都从它创建。

FunASR 这套是 Paraformer-Large 中文模型 + FSMN-VAD 断句 + CT-Punc 标点，CPU 也能跑，支持热词表和句级时间戳。

## 用法

对话里说一句就行：

> 把 `D:\剧\第1-70集` 转成剧本，剧名《这个反派我不当了》

或者按步骤来：

1. `video_script_doctor` —— 先看环境齐不齐。
2. `video_script_init` —— 建项目，返回 `root`。
3. `video_script_media` —— 抽音轨和关键帧。
4. `video_script_transcribe` —— 逐句转写（人名给 `hotwords`）。
5. 逐帧读图，写这一集的 `scenes`，交给 `video_script_write`。
6. 全部集写完，`video_script_export` 出交付物。

## 配置

设置存在 `%DSH_HOME%\video-to-script\settings.json`（Windows 默认 `C:\Users\<你>\.dsh\video-to-script\settings.json`），用 `video_script_doctor` 的 `settings` 参数写：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `outputRoot` | 桌面\视频转剧本 | 交付根目录 |
| `ffmpegPath` / `ffprobePath` | 自动探测 | 绝对路径 |
| `asrPythonPath` | 自动探测 venv | 装好 funasr 的解释器 |
| `pythonPath` | DSH 自带 python | 生成 docx/xlsx |
| `hotwords` | 空 | 人名、地名、专有名词 |
| `sceneThreshold` | 0.22 | 越大切点越少 |
| `minFrames` / `maxFrames` | 8 / 18 | 每集抽帧上下限 |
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
index.js              插件入口：注册 7 个工具 + video-to-script skill
lib/env.mjs           定位 ffmpeg / python、跑子进程、时间码
lib/provision.mjs     依赖自举：自动下 ffmpeg、建 venv、装 python-docx / FunASR
lib/media.mjs         ffprobe、抽音轨、场景切换抽帧
lib/project.mjs       项目与集数规划
lib/asr.mjs           FunASR 调用、分集文字稿
lib/script.mjs        剧本校验与渲染
lib/export.mjs        合集与索引
python/asr_funasr.py  FunASR 转写脚本
python/render.py      docx / xlsx 渲染
skills/video-to-script/SKILL.md  给 agent 的工作流说明
test/                 单测与集成夹具
```

跑测试：`node --test "test/*.test.mjs"`（需要 Python 3.10+ 与 python-docx/openpyxl 才能跑导出用例；装了 ffmpeg 时媒体用例会跑真抽帧，没装就自动跳过）

## 验证过什么

- 11 个剧本校验用例：场次号、时间码、人物标注、代词、说话人、markdown 污染都覆盖。
- 5 个媒体用例：真 ffmpeg 探时长、抽 16k wav、纯色硬切能检出场景切换、镜头不够会补到下限。
- 真实 FunASR 1.4.29 + torch 2.15 CPU：用中文 TTS 音频跑通逐句转写，拿到句级时间戳。
- 导出用例：生成的 docx 用 python-docx 打开查段落与表格，xlsx 用 openpyxl 查表名、表头与行数。

## 授权

MIT。台词、画面、剧本内容归原剧版权方，本插件只做格式转换，不提供任何片源。
