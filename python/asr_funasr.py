#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""FunASR 逐句转写：Paraformer-Large + FSMN-VAD 断句 + CT-Punc 标点，输出句级时间戳。

用法：
  python asr_funasr.py --audio audio.wav --out transcript.raw.json \
      --model paraformer-zh --vad fsmn-vad --punc ct-punc --device cpu \
      --hotwords "百里夜 欧阳婉 系统"

输出 JSON：{"backend":"funasr","model":"...","sentences":[{"start":0.0,"end":2.34,"text":"..."}]}
时间是秒，保留三位小数。
"""

import argparse
import json
import os
import re
import sys

PUNCT_END = "。！？!?…"
SPLIT_RE = re.compile(r"(?<=[。！？!?…])")


def log(message):
    sys.stderr.write("[asr] %s\n" % message)
    sys.stderr.flush()


def pick_sentences(result):
    """从 funasr 返回结构里取句级时间戳，尽量兼容不同版本。"""
    item = {}
    if isinstance(result, list) and result:
        item = result[0] or {}
    elif isinstance(result, dict):
        item = result

    sentences = []
    info = item.get("sentence_info")
    if isinstance(info, list):
        for row in info:
            if not isinstance(row, dict):
                continue
            text = str(row.get("text") or "").strip()
            if not text:
                continue
            sentences.append(
                {
                    "start": round(float(row.get("start", 0)) / 1000.0, 3),
                    "end": round(float(row.get("end", 0)) / 1000.0, 3),
                    "text": text,
                }
            )
    if sentences:
        return sentences

    text = str(item.get("text") or "").strip()
    timestamp = item.get("timestamp")
    if not text:
        return []

    # 没有 sentence_info：按标点切句，再按字数把 token 时间戳分配给各句
    if isinstance(timestamp, list) and timestamp:
        tokens = [list(pair) for pair in timestamp if isinstance(pair, (list, tuple)) and len(pair) >= 2]
        pieces = [piece for piece in SPLIT_RE.split(text) if piece.strip()]
        total_chars = sum(len(piece) for piece in pieces) or 1
        cursor = 0
        for piece in pieces:
            share = max(1, int(round(len(piece) / total_chars * len(tokens))))
            window = tokens[cursor: cursor + share]
            cursor += share
            if not window:
                window = tokens[-1:]
            start = float(window[0][0]) / 1000.0
            end = float(window[-1][1]) / 1000.0
            sentences.append(
                {
                    "start": round(start, 3),
                    "end": round(max(end, start), 3),
                    "text": piece.strip(),
                }
            )
        if sentences:
            return sentences

    # 最后兜底：整段一句，时间从 0 开始
    return [{"start": 0.0, "end": 0.0, "text": text}]


def main():
    parser = argparse.ArgumentParser(description="FunASR 视频音轨逐句转写")
    parser.add_argument("--audio", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--model", default="paraformer-zh")
    parser.add_argument("--vad", default="fsmn-vad")
    parser.add_argument("--punc", default="ct-punc")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--batch-size-s", type=int, default=300)
    parser.add_argument("--hotwords", default="")
    args = parser.parse_args()

    if not os.path.isfile(args.audio):
        raise SystemExit("找不到音轨：%s" % args.audio)

    try:
        from funasr import AutoModel
    except Exception as error:  # noqa: BLE001
        raise SystemExit(
            "没有装 funasr（%s）。先运行 video_script_doctor 的安装动作，或用 asrPythonPath 指向装好 funasr 的解释器。"
            % error
        )

    log("加载模型：%s / %s / %s" % (args.model, args.vad, args.punc))
    model = AutoModel(
        model=args.model,
        vad_model=args.vad,
        punc_model=args.punc,
        device=args.device,
        disable_update=True,
    )

    kwargs = {
        "input": args.audio,
        "cache": {},
        "language": "zh",
        "use_itn": True,
        "batch_size_s": args.batch_size_s,
        "sentence_timestamp": True,
    }
    hotwords = " ".join([word for word in args.hotwords.split() if word])
    if hotwords:
        kwargs["hotword"] = hotwords

    log("开始转写：%s" % args.audio)
    try:
        result = model.generate(**kwargs)
    except TypeError:
        # 老版本不认 sentence_timestamp / hotword，退回最小参数集
        for key in ("sentence_timestamp", "hotword"):
            kwargs.pop(key, None)
        result = model.generate(**kwargs)

    sentences = pick_sentences(result)
    if not sentences:
        raise SystemExit("模型没有返回任何句子，检查音轨是否为空。")

    payload = {
        "backend": "funasr",
        "model": args.model,
        "audio": os.path.basename(args.audio),
        "sentences": [
            {"start": row["start"], "end": row["end"], "text": row["text"]} for row in sentences
        ],
    }

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir and not os.path.isdir(out_dir):
        os.makedirs(out_dir, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)

    log("完成：%d 句" % len(sentences))
    print(json.dumps({"ok": True, "sentences": len(sentences), "out": args.out}, ensure_ascii=False))


if __name__ == "__main__":
    main()
