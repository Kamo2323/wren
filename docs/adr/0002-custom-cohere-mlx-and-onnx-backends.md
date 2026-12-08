# Custom MLX and ONNX backends for Cohere Transcribe 2 Nano

Status: accepted

Wren runs **Cohere Transcribe 2 Nano** as its default **Speech model** inside the existing Python sidecar, using a custom compiled MLX backend on Apple Silicon macOS and a custom ONNX Runtime CUDA backend on Windows. Both platforms already pin `mlx`, `onnxruntime-gpu`, `tokenizers`, and `numpy`, so existing users update without rebuilding their Python environment. Owning the decode loop in Python lets Wren compile the 24-layer encoder and 4-layer GQA decoder, pipeline token generation with static KV caches, and apply logit-level **Dictionary biasing** on top of phonetic post-correction.

**Considered options.**

- **`mlx-audio` on macOS.** Adds an unpinned git dependency not yet on PyPI with Cohere v2 support. Its `cohere_asr_v2.py` calls `mx.eval` after every encoder layer, omits `@mx.compile`, allocates a dynamic KV cache, and blocks Metal after every decoded token.
- **Handy `transcribe.cpp` (GGML C++) on Windows or both platforms.** Ships one 335 to 528 MB GGUF file and runs fast on AMD and Intel Vulkan GPUs and on CPU. Rejected because it adds native C++ binaries to the build and setup flow and does not expose decoder logits for **Dictionary biasing**.
- **CoreML via FluidInference on macOS.** Runs the encoder on the Apple Neural Engine at 41 ms and ~50 MB RAM, with 3.1 ms per decoder token on a fixed 35-second window. Rejected because it requires a Swift bridge outside the Python sidecar and prevents Python-side logit biasing.

**Consequences.**

- Neither macOS nor Windows needs new Python packages in `sidecar/uv.lock` or `sidecar/macos/uv.lock`.
- Windows PCs without an NVIDIA GPU stay on the `small.en` **Backup model** on CPU rather than gaining Vulkan or fast CPU Cohere acceleration.
- Windows ONNX weights come from a verified FP16 encoder plus the fastest benchmarked CUDA decoder, exported and hosted under Maximilian's Hugging Face account if an FP16 CUDA decoder outperforms `Masterx/cohere-transcribe-2.0-nano-ONNX`.
- Both backends share Wren's **Speculative tail** streaming, Silero VAD, and per-request **Transcript mode** (`clean` for dictation, `verbatim` for meetings).
