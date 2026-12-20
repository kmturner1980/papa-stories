import { pipeline, env } from "./transformers.min.js";
env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = new URL("./", self.location.href).href;
let pipelinePromise;
self.onmessage = async ({ data }) => {
  try {
    pipelinePromise ??= pipeline(
      "automatic-speech-recognition",
      "Xenova/whisper-tiny.en",
      { dtype: "q8", device: "wasm" },
    );
    const transcribe = await pipelinePromise;
    const result = await transcribe(data, {
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    postMessage({ text: result.text.trim() });
  } catch (e) {
    pipelinePromise = null;
    console.error(e.message);
    postMessage({ error: true });
  }
};
