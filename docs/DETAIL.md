# 视频转剧本 · 详细说明

## 功能

- **媒体**：ffprobe 读时长；ffmpeg 抽 `-vn -ac 1 -ar 16000 -c:a pcm_s16le` 的 wav；用 `select='gt(scene,阈值)',showinfo` 按场景切换抽帧，从 `pts_time` 取每帧时间码并写进文件名，最长边缩到 800px。检出镜头少于 8 个时按均匀间隔补帧，多于 18 个时均匀裁剪并保留首尾。
- **语音**：FunASR（Paraformer-Large + FSMN-VAD + CT-Punc），句级时间戳，支持热词表；结果写 `transcript.json`，同时出 `分集文字稿/第N集.txt`（纯台词 + 每句起止时间码，保留转写原样）。
- **剧本**：每集交一份场次 JSON，工具校验后写 `分集剧本/第N集.txt`。校验项包括集名 4-8 字、场次号必须等于「集号-序号」、每场有起止时间码且递增、人物行只一行且当集首次出场带标注、行动线不出现他/她与拍不出来的气氛描写、说话人必须在本场人物行里、不许出现 markdown 表格与「AI生成」字样。有 error 时不落盘，先把清单交回来。
- **导出**：`<剧名>_<N>集台词文字稿.txt`（合并纯台词，带说明头和每集分节）、`<剧名>_<N>集剧本合集.docx`（封面、剧情简介、主要人物 4 列统计表、分集目录、正文）、`<剧名>_剧集索引.xlsx`（分集索引 8 列 + 台词全文表）、`<剧名>_还原说明.docx`（原料、流程、交付清单、误差提示）。不出 md。docx/xlsx 由 python-docx 与 openpyxl 渲染，中文字体设了 eastAsia。

## 使用位置

- **面板**（设置 → 视频转剧本 / 侧边栏按钮）：建项目、抽音轨+抽帧、逐句转写、导出交付物、看依赖状态、改参数，全在这里点。目录可以用系统选择框挑。
- **对话**（`video-to-script` skill）：分集剧本要逐帧读画面，必须由 agent 在对话里完成；也可以直接说「把这条视频转成剧本」走完整流程。

工具对应的步骤：

1. `video_script_doctor` 查环境（第一次必跑）。
2. `video_script_init` 建项目，拿 `root`。集数不设上限；只想做一部分就带 `only`（`"5-10"`、`"1,3,7"`、`"1-10,20-30"`），选中的集保持原集号。
3. `video_script_media` 抽音轨与关键帧（`episodes` 也认 `"5-10"` 写法，可分批跑）。
4. `video_script_transcribe` 逐句转写。
5. 逐帧读图，把画面信息写成该集的 `scenes`，交给 `video_script_write`。
6. `video_script_export` 出交付物，并跑一遍交付前自查（集数、集名、人物名近形、台词出处），结果写进 `work/audit.json` 和还原说明。

## 依赖与限制

- 依赖随用随装，都落在 `%DSH_HOME%\video-to-script\` 下：缺 ffmpeg 时下静态包到 `bin\`（约 200MB），缺 python-docx/openpyxl 时建 `venv-render\`（约 10MB），缺 FunASR 时首次转写建 `venv\` 装 torch CPU + funasr（约 3-5GB）。
- 唯一的硬前提是本机有 Python 3.10-3.12（DSH 自带运行时也算），venv 都从它创建。
- 下载有 60 秒无数据就换镜像的保护，安装状态写在 `provision.json`，`video_script_doctor` 会把上一次的失败原因读出来。
- 不想自动下载就在设置里写 `autoInstall: false` / `autoInstallAsr: false`，再把 `ffmpegPath`、`asrPythonPath` 指到自己装好的版本。
- 画面识别用当前模型的读图能力完成，插件本身不调任何视觉 API，也不上传视频帧。
- 说话人靠画面推断，群戏与旁白可能标错，没把握时标「男声」「女声」。
- 不做片源下载、不做字幕烧录、不改剧情。
- 导出的 `还原说明.docx` 里固定带「免责声明」：仅限个人学习研究、不得商用、素材版权归原权利人、机器误差以原片为准、遵守所在地法律。完整条款见仓库根目录 [DISCLAIMER.md](../DISCLAIMER.md)。
