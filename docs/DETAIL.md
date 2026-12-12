# 视频转剧本 · 详细说明

## 功能

- **媒体**：ffprobe 读时长；ffmpeg 抽 `-vn -ac 1 -ar 16000 -c:a pcm_s16le` 的 wav；用 `select='gt(scene,阈值)',showinfo` 按场景切换抽帧，从 `pts_time` 取每帧时间码并写进文件名，最长边缩到 800px。检出镜头少于 8 个时按均匀间隔补帧，多于 18 个时均匀裁剪并保留首尾。
- **语音**：FunASR（Paraformer-Large + FSMN-VAD + CT-Punc），句级时间戳，支持热词表；结果写 `transcript.json`，同时出 `分集文字稿/第N集.txt`（纯台词 + 每句起止时间码，保留转写原样）。
- **剧本**：每集交一份场次 JSON，工具校验后写 `分集剧本/第N集.txt`。校验项包括集名 4-8 字、场次号必须等于「集号-序号」、每场有起止时间码且递增、人物行只一行且当集首次出场带标注、行动线不出现他/她与拍不出来的气氛描写、说话人必须在本场人物行里、不许出现 markdown 表格与「AI生成」字样。有 error 时不落盘，先把清单交回来。
- **导出**：`台词文字稿.txt`、`剧本合集.md`、`剧本合集.docx`（封面、剧情简介、人物表、分集目录、正文）、`剧集索引.xlsx`（索引表 + 全部台词表）。docx/xlsx 由 python-docx 与 openpyxl 渲染，中文字体设了 eastAsia。

## 使用位置

对话里调工具，或直接说「把这条视频转成剧本」，由 `video-to-script` skill 带流程：

1. `video_script_doctor` 查环境（第一次必跑）。
2. `video_script_init` 建项目，拿 `root`。
3. `video_script_media` 抽音轨与关键帧。
4. `video_script_transcribe` 逐句转写。
5. 逐帧读图，把画面信息写成该集的 `scenes`，交给 `video_script_write`。
6. `video_script_export` 出交付物。

## 依赖与限制

- 必须本机有 ffmpeg / ffprobe；没有的话只报错，不会偷偷降级成固定秒数抽帧。
- 语音识别需要装饰 FunASR 的独立解释器（约 3-5GB，CPU 可跑）。插件不会自动下载，必须显式确认。
- 画面识别用当前模型的读图能力完成，插件本身不调任何视觉 API，也不上传视频帧。
- 说话人靠画面推断，群戏与旁白可能标错，没把握时标「男声」「女声」。
- 不做片源下载、不做字幕烧录、不改剧情。
