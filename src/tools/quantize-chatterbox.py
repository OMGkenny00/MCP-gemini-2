#!/usr/bin/env python3
"""
One-time, OFFLINE quantization of the fp32 Chatterbox ONNX sessions.

Why: onnx-community/chatterbox-ONNX ships speech_encoder (564 MB) and
conditional_decoder (509 MB) in fp32 only; only language_model has quantized
variants. Smaller sessions = smaller first download (~1.45 GB -> well under
1 GB), less RAM, and faster session builds on every visit.

Run this on a desktop with Python 3.10+ (NOT in the browser):

    pip install onnxruntime onnx huggingface_hub
    huggingface-cli download onnx-community/chatterbox-ONNX --include "onnx/*.onnx" "onnx/*.onnx_data" --local-dir chatterbox-onnx
    python quantize-chatterbox.py chatterbox-onnx/onnx quantized-out/

Strategy per session:
  - speech_encoder.onnx   : INT8 dynamic quantization (transformer MatMul/Gemm
                            weights shrink well, ~4x). Validate clone quality.
  - conditional_decoder.onnx : FP16 copy (~2x smaller, near-transparent).
                            It is conv-heavy, so INT8 dynamic quant mostly
                            misses it; try --decoder-int8 only if you want to
                            experiment, and A/B listen before shipping.
  - embed_tokens.onnx     : FP16 copy (~2x smaller). Dynamic INT8 does not
                            quantize Gather embeddings well.

Then host the outputs (e.g. your own HF repo or uploads.dev) in the SAME
layout as the source repo (onnx/<session>.onnx + onnx/<session>.onnx_data)
and point the test harness MODEL_ID at that repo. Keep the original repo as
fallback. Always listen-test quantized output vs fp32 before shipping:
quantization artifacts in a vocoder/flow decoder show up as roughness.
"""

import os
import sys


def quantize_int8_dynamic(src: str, dst: str) -> None:
    from onnxruntime.quantization import QuantType, quantize_dynamic

    print(f"INT8 dynamic: {src} -> {dst}")
    quantize_dynamic(
        model_input=src,
        model_output=dst,
        weight_type=QuantType.QInt8,
        use_external_data_format=True,  # keep .onnx_data sidecar for large tensors
    )


def convert_fp16(src: str, dst: str) -> None:
    import onnx
    from onnxruntime.transformers import float16

    print(f"FP16: {src} -> {dst}")
    model = onnx.load(src, load_external_data=True)
    model = float16.convert_float_to_float16(model, keep_io_types=True)
    onnx.save_model(model, dst, save_as_external_data=True, all_tensors_to_one_file=True)


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    src_dir, out_dir = sys.argv[1], sys.argv[2]
    decoder_int8 = "--decoder-int8" in sys.argv
    os.makedirs(out_dir, exist_ok=True)

    jobs = [
        ("speech_encoder.onnx", "int8"),
        ("conditional_decoder.onnx", "int8" if decoder_int8 else "fp16"),
        ("embed_tokens.onnx", "fp16"),
    ]
    for fname, mode in jobs:
        src = os.path.join(src_dir, fname)
        if not os.path.exists(src):
            print(f"SKIP missing {src}")
            continue
        dst = os.path.join(out_dir, fname)
        if mode == "int8":
            quantize_int8_dynamic(src, dst)
        else:
            convert_fp16(src, dst)
        # Report sidecar sizes (onnx + onnx_data).
        for suffix in ("", "_data"):
            p = dst + suffix if suffix else dst
            if os.path.exists(p):
                print(f"  {p}: {os.path.getsize(p) / 1048576:.1f} MB")
    print("Done. Host these files in the same onnx/ layout and A/B test audio quality.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
