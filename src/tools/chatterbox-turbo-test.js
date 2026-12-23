// Chatterbox TURBO voice-notes — isolated TEST harness v4 (NOT part of the chat app).
// Nothing loads this automatically. Entry point: chat skin ⋮ → App settings →
// "Turbo TTS test (dev)", which lazy-loads this file and shows the panel.
// (For agent testing, page_eval with path "src/tools/chatterbox-turbo-test.js" also works.)
// Turbo pipeline adapted from strawberry-labs/chatterbox-onnx-web's browser engine
// (no license in that repo — personal test use only, with attribution here).
// Model: ResembleAI/chatterbox-turbo-ONNX, q4f16 set (~1.58 GB), MIT upstream.
// Flow mirrors v3: attach voice clip -> conditioning cached -> lean reload without
// speech encoder -> background generate -> simulated WhatsApp voice note.

(function () {
  'use strict';
  if (document.getElementById('tbtPanel')) {
    document.getElementById('tbtPanel').style.display = '';
    var ob0 = document.getElementById('tbtOpen');
    if (ob0) ob0.style.display = 'none';
    return 'turbo-test already injected (panel shown)';
  }

  var MODEL_ID = 'ResembleAI/chatterbox-turbo-ONNX';
  var STORE_KEY = 'cbt-turbo-cond-v1';
  var SESSION_MS_KEY = 'cbt-turbo-session-ms';
  var BUILD_TIMES_KEY = 'cbt-turbo-session-times-v1';
  var DEFAULT_VOICE_URL = 'https://raw.githubusercontent.com/strawberry-labs/chatterbox-onnx-web/main/public/voices/lucy.wav';

  // Modified strawberry-labs engine source (tokenizer replaced with a hand-rolled
  // GPT-2 BPE, q4f16 suffix, streaming fetch progress, conditioning cache for lean
  // mode). Injected at build time by replacing the placeholder token below.
  var ENGINE_SRC = "// Complete Chatterbox-Turbo TTS Engine using ONNX Runtime Web with WebGPU\n\nimport * as ort from \"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/+esm\";\n/* tokenizer: hand-rolled GPT-2 BPE below; no transformers.js dependency */\n\n// Configuration constants from config.json\nconst MODEL_ID = \"ResembleAI/chatterbox-turbo-ONNX\";\nconst BASE_MODEL_ID = \"ResembleAI/chatterbox-turbo\"; // Base model for tokenizer\nconst SAMPLE_RATE = 24000;\nconst START_SPEECH_TOKEN = 6561;\nconst STOP_SPEECH_TOKEN = 6562;\nconst SILENCE_TOKEN = 4299;\nconst NUM_LAYERS = 24;\nconst NUM_KV_HEADS = 16;\nconst HEAD_DIM = 64;\nconst HIDDEN_SIZE = 1024;\nconst MODEL_CACHE_NAME = 'chatterbox-model-cache-v1';\nconst CACHE_AVAILABLE = typeof caches !== 'undefined';\n\nasync function fetchArrayBufferWithCache(url) {\n    const file = url.split('/').pop();\n    if (CACHE_AVAILABLE) {\n        try {\n            const cache = await caches.open(MODEL_CACHE_NAME);\n            const hit = await cache.match(url);\n            if (hit) {\n                const buf = await hit.arrayBuffer();\n                self.postMessage({ type: 'load:progress', data: { file: file, status: 'done', loaded: buf.byteLength, total: buf.byteLength } });\n                return { buffer: buf, fromCache: true };\n            }\n        } catch (e) { self.postMessage({ type: 'load:stage', data: { message: 'Model cache read failed; downloading instead: ' + ((e && e.message) || e) } }); }\n    }\n    const response = await fetch(url);\n    if (!response.ok) throw new Error('Failed to fetch ' + url + ': ' + response.status);\n    const total = Number(response.headers.get('content-length') || 0);\n    let buffer;\n    if (response.body && total > 0) {\n        const reader = response.body.getReader();\n        const chunks = []; let loaded = 0;\n        for (;;) {\n            const chunk = await reader.read();\n            if (chunk.done) break;\n            chunks.push(chunk.value); loaded += chunk.value.byteLength;\n            self.postMessage({ type: 'load:progress', data: { file: file, status: 'progress', loaded: loaded, total: total } });\n        }\n        const all = new Uint8Array(loaded); let off = 0;\n        for (const c of chunks) { all.set(c, off); off += c.byteLength; }\n        buffer = all.buffer;\n    } else {\n        buffer = await response.arrayBuffer();\n    }\n    if (CACHE_AVAILABLE) {\n        try {\n            const cache = await caches.open(MODEL_CACHE_NAME);\n            await cache.put(url, new Response(buffer.slice(0)));\n        } catch (e) { self.postMessage({ type: 'load:stage', data: { message: 'Model cache write failed; continuing without cache: ' + ((e && e.message) || e) } }); }\n    }\n    self.postMessage({ type: 'load:progress', data: { file: file, status: 'done', loaded: buffer.byteLength, total: total || buffer.byteLength } });\n    return { buffer: buffer, fromCache: false };\n}\n\nasync function fetchJSONFromRepo(repoId, filename, progressCallback, progressValue) {\n    const url = `https://huggingface.co/${repoId}/resolve/main/${filename}`;\n    progressCallback?.({ status: 'loading', message: `Downloading ${filename}`, progress: progressValue });\n    const { buffer, fromCache } = await fetchArrayBufferWithCache(url);\n    if (fromCache) {\n        progressCallback?.({ status: 'loading', message: `Using cached ${filename}`, progress: progressValue });\n    }\n    const decoder = new TextDecoder('utf-8');\n    return JSON.parse(decoder.decode(buffer));\n}\n\nasync function loadTokenizerForRepo(repoId, progressCallback) {\n    progressCallback && progressCallback({ status: 'loading', message: 'Loading tokenizer...', progress: 5 });\n    const url = 'https://huggingface.co/' + repoId + '/resolve/main/tokenizer.json';\n    const res = await fetch(url);\n    if (!res.ok) throw new Error('tokenizer fetch failed: ' + res.status);\n    const data = await res.json();\n    const vocab = data.model.vocab || {};\n    const merges = data.model.merges || [];\n    const SEP = String.fromCharCode(1);\n    const ranks = new Map();\n    merges.forEach(function (m, i) {\n        const p = Array.isArray(m) ? m : String(m).split(' ');\n        if (p.length >= 2) ranks.set(p[0] + SEP + p[1], i);\n    });\n    const byteEncoder = [];\n    const bs = [];\n    for (let b = 33; b < 127; b++) bs.push(b);\n    for (let b = 161; b < 173; b++) bs.push(b);\n    for (let b = 174; b < 256; b++) bs.push(b);\n    const cs = bs.slice(); let n = 0; const bsSet = new Set(bs);\n    for (let b = 0; b < 256; b++) { if (!bsSet.has(b)) { bs.push(b); cs.push(256 + n); n++; } }\n    for (let i = 0; i < bs.length; i++) byteEncoder[bs[i]] = String.fromCodePoint(cs[i]);\n    const added = (data.added_tokens || []).map(function (t) { return { content: t.content, id: t.id }; })\n        .filter(function (t) { return t.content; })\n        .sort(function (a, b) { return b.content.length - a.content.length; });\n    const preRe = /'s|'t|'re|'ve|'m|'ll|'d| ?\\p{L}+| ?\\p{N}+| ?[^\\s\\p{L}\\p{N}]+|\\s+(?!\\S)|\\s+/gu;\n    function bpe(word) {\n        let arr = Array.from(word);\n        if (arr.length <= 1) return arr;\n        while (arr.length > 1) {\n            let bestRank = Infinity, bestPair = null;\n            for (let i = 0; i < arr.length - 1; i++) {\n                const r = ranks.get(arr[i] + SEP + arr[i + 1]);\n                if (r != null && r < bestRank) { bestRank = r; bestPair = [arr[i], arr[i + 1]]; }\n            }\n            if (!bestPair) break;\n            const out = []; let i = 0;\n            while (i < arr.length) {\n                if (i < arr.length - 1 && arr[i] === bestPair[0] && arr[i + 1] === bestPair[1]) { out.push(bestPair[0] + bestPair[1]); i += 2; }\n                else { out.push(arr[i]); i += 1; }\n            }\n            arr = out;\n        }\n        return arr;\n    }\n    const enc = new TextEncoder();\n    function encodePlain(text) {\n        const ids = []; const words = text.match(preRe) || [];\n        for (const w of words) {\n            const bytes = enc.encode(w);\n            let chars = ''; for (const b of bytes) chars += byteEncoder[b];\n            const pieces = bpe(chars);\n            for (const p of pieces) { const id = vocab[p]; if (id != null) ids.push(id); }\n        }\n        return ids;\n    }\n    function encode(text) {\n        const ids = []; let rest = String(text);\n        while (rest.length) {\n            let found = null, foundIdx = -1;\n            for (const a of added) {\n                const idx = rest.indexOf(a.content);\n                if (idx !== -1 && (foundIdx === -1 || idx < foundIdx || (idx === foundIdx && a.content.length > found.content.length))) { found = a; foundIdx = idx; }\n            }\n            if (!found) { const more = encodePlain(rest); for (const x of more) ids.push(x); break; }\n            if (foundIdx > 0) { const pre = encodePlain(rest.slice(0, foundIdx)); for (const x of pre) ids.push(x); }\n            ids.push(found.id);\n            rest = rest.slice(foundIdx + found.content.length);\n        }\n        return ids;\n    }\n    const tokenizer = async function (text, opts) {\n        return { input_ids: { data: BigInt64Array.from(encode(String(text)).map(function (x) { return BigInt(x); })) } };\n    };\n    tokenizer.vocab_size = Object.keys(vocab).length;\n    return tokenizer;\n}\n\n// Configure ONNX Runtime\nort.env.wasm.numThreads = Math.min(8, navigator.hardwareConcurrency || 1);\nort.env.wasm.wasmPaths = \"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/\";\nort.env.wasm.simd = true;\nort.env.logLevel = 'warning';\n\n// Repetition Penalty Logits Processor\nfunction mulberry32(a) { return function() { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }\n\nclass RepetitionPenaltyLogitsProcessor {\n    constructor(penalty) {\n        if (penalty <= 0) {\n            throw new Error('Penalty must be positive');\n        }\n        this.penalty = penalty;\n    }\n\n    process(inputIds, logits) {\n        // inputIds: [batch_size, seq_len]\n        // logits: Float32Array of [vocab_size]\n\n        const vocabSize = logits.length;\n        const processedLogits = new Float32Array(logits);\n\n        // Apply penalty to tokens that have been generated\n        for (let i = 0; i < inputIds.length; i++) {\n            const tokenId = inputIds[i];\n            if (tokenId >= 0 && tokenId < vocabSize) {\n                const score = processedLogits[tokenId];\n                processedLogits[tokenId] = score < 0\n                    ? score * this.penalty\n                    : score / this.penalty;\n            }\n        }\n\n        return processedLogits;\n    }\n}\n\nclass ChatterboxTurboEngine {\n    constructor() {\n        this.tokenizer = null;\n        this.speechEncoderSession = null;\n        this.embedTokensSession = null;\n        this.languageModelSession = null;\n        this.conditionalDecoderSession = null;\n        this.isInitialized = false;\n        this.isGenerating = false;\n        this.cachedConditioning = null;\n    }\n\n    async initialize(progressCallback, useQuantized = false, opts = {}) {\n        if (this.isInitialized) {\n            progressCallback?.({ status: 'ready', message: 'Already initialized' });\n            return;\n        }\n\n        try {\n            progressCallback?.({ status: 'loading', message: 'Loading tokenizer...', progress: 0 });\n\n            // Load tokenizer, preferring the actual ONNX export\n            const tokenizerCandidates = [MODEL_ID, BASE_MODEL_ID];\n            let tokenizerError = null;\n            for (const candidate of tokenizerCandidates) {\n                if (!candidate) continue;\n                try {\n                    this.tokenizer = await loadTokenizerForRepo(candidate, progressCallback);\n                    console.log(`✓ Tokenizer loaded from ${candidate}`);\n                    break;\n                } catch (error) {\n                    tokenizerError = error;\n                    console.warn(`Tokenizer load failed for ${candidate}:`, error.message);\n                }\n            }\n\n            if (!this.tokenizer) {\n                throw new Error(`Failed to load tokenizer: ${tokenizerError?.message || 'unknown error'}`);\n            }\n\n            // Determine model suffix based on quantization preference\n            // Note: FP32 models have NO suffix, quantized models have _fp16, _q4, etc.\n            const modelSuffix = '_fp16';\n            const baseUrl = `https://huggingface.co/${MODEL_ID}/resolve/main/onnx`;\n\n            // Session options - Use WebGPU where possible, WASM as fallback\n            let executionProviders = ['webgpu', 'wasm'];\n            if (opts && opts.forceWasm) executionProviders = ['wasm'];\n\n            if (!navigator.gpu) {\n                console.warn('WebGPU not available, using WASM');\n                executionProviders = ['wasm'];\n            } else {\n                console.log('✓ WebGPU available');\n            }\n\n            this._zeroCopyKv = !!(opts && opts.zeroCopyKv);\n            const sessionOptions = {\n                executionProviders: executionProviders,\n                graphOptimizationLevel: 'all',\n                enableCpuMemArena: true,\n                enableMemPattern: true,\n            };\n\n            // Speech encoder MUST use pure WASM (no WebGPU) due to AveragePool ceil() issue\n            // WebGPU/JSEP doesn't support AveragePool with ceil() in shape computation\n            const speechEncoderOptions = {\n                executionProviders: ['wasm'], // Force WASM only, no WebGPU fallback\n                graphOptimizationLevel: 'all',\n                enableCpuMemArena: true,\n                enableMemPattern: true,\n                enableGraphCapture: false, // Disable graph capture to avoid WebGPU usage\n            };\n\n            // Helper function to load model with external data\n            const loadModelWithExternalData = async (modelName, message, progress, customOptions = null) => {\n                progressCallback?.({ status: 'loading', message, progress });\n\n                const modelUrl = `${baseUrl}/${modelName}${modelSuffix}.onnx`;\n                const dataUrl = `${baseUrl}/${modelName}${modelSuffix}.onnx_data`;\n\n                console.log(`Fetching ${modelName}...`);\n                console.log(`  Model: ${modelUrl}`);\n                console.log(`  Data: ${dataUrl}`);\n\n                const [modelResult, dataResult] = await Promise.all([\n                    fetchArrayBufferWithCache(modelUrl),\n                    fetchArrayBufferWithCache(dataUrl)\n                ]);\n\n                const cacheSuffix = modelResult.fromCache && dataResult.fromCache\n                    ? ' (cached)'\n                    : (modelResult.fromCache || dataResult.fromCache) ? ' (partial cache)' : '';\n\n                if (cacheSuffix) {\n                    progressCallback?.({ status: 'loading', message: `${message}${cacheSuffix}`, progress });\n                }\n\n                console.log(`  Model size: ${(modelResult.buffer.byteLength / 1024 / 1024).toFixed(2)} MB`);\n                console.log(`  Data size: ${(dataResult.buffer.byteLength / 1024 / 1024).toFixed(2)} MB`);\n                console.log(`  Source: ${modelResult.fromCache && dataResult.fromCache ? 'cache' : (modelResult.fromCache || dataResult.fromCache) ? 'cache/network mix' : 'network'}`);\n\n                const options = customOptions || sessionOptions;\n                console.log(`  Using: ${options.executionProviders.join(', ')}`);\n\n                // Create session with external data\n                return await ort.InferenceSession.create(\n                    modelResult.buffer,\n                    {\n                        ...options,\n                        externalData: [\n                            {\n                                data: dataResult.buffer,\n                                path: `${modelName}${modelSuffix}.onnx_data`\n                            }\n                        ]\n                    }\n                );\n            };\n\n            // Load speech encoder (MUST use pure WASM - WebGPU not supported)\n            if (!opts.skipSpeechEncoder) {\n            console.log('Loading speech encoder with WASM backend (WebGPU not compatible)...');\n            this.speechEncoderSession = await loadModelWithExternalData(\n                'speech_encoder',\n                'Loading speech encoder (WASM)...',\n                20,\n                speechEncoderOptions  // Force pure WASM\n            );\n            } else {\n                console.log('Lean load: skipping speech encoder session.');\n                this.speechEncoderSession = null;\n            }\n\n            // Load embed tokens\n            this.embedTokensSession = await loadModelWithExternalData(\n                'embed_tokens',\n                'Loading text embedder...',\n                40\n            );\n\n            const lmSessionOptions = (opts && opts.lmWasm) ? { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: true, enableMemPattern: true } : null;\n            // Load language model (largest model)\n            this.languageModelSession = await loadModelWithExternalData(\n                'language_model',\n                'Loading language model (this may take a while)...',\n                50,\n                lmSessionOptions\n            );\n\n            const decSessionOptions = (opts && opts.decoderWasm) ? { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: true, enableMemPattern: true } : null;\n            // Load conditional decoder\n            this.conditionalDecoderSession = await loadModelWithExternalData(\n                'conditional_decoder',\n                'Loading audio decoder...',\n                80,\n                decSessionOptions\n            );\n\n            this.isInitialized = true;\n            progressCallback?.({ status: 'ready', message: 'All models loaded successfully!', progress: 100 });\n\n            console.log('TTS Engine initialized successfully');\n            console.log('Speech Encoder:');\n            console.log('  Inputs:', (this.speechEncoderSession && this.speechEncoderSession.inputNames));\n            console.log('  Outputs:', (this.speechEncoderSession && this.speechEncoderSession.outputNames));\n            console.log('  Execution providers:', (this.speechEncoderSession && this.speechEncoderSession.executionProviders) || 'unknown');\n            console.log('Language Model:');\n            console.log('  Inputs:', this.languageModelSession.inputNames);\n            console.log('  Outputs:', this.languageModelSession.outputNames);\n            console.log('  Execution providers:', this.languageModelSession.executionProviders || 'unknown');\n            console.log('Conditional Decoder:');\n            console.log('  Inputs:', this.conditionalDecoderSession.inputNames);\n            console.log('  Outputs:', this.conditionalDecoderSession.outputNames);\n            console.log('  Execution providers:', this.conditionalDecoderSession.executionProviders || 'unknown');\n\n        } catch (error) {\n            console.error('Error initializing TTS engine:', error);\n            throw new Error(`Failed to initialize TTS engine: ${error.message}`);\n        }\n    }\n\n    async encodeConditioning(audioData) {\n        if (!this.speechEncoderSession) throw new Error('Speech encoder not loaded (lean mode).');\n        const t = new ort.Tensor('float32', audioData, [1, audioData.length]);\n        const out = await this.speechEncoderSession.run({ audio_values: t });\n        this.cachedConditioning = out;\n        return out;\n    }\n\n    serializeConditioning(cond) {\n        const ser = {};\n        const keys = ['audio_features', 'audio_tokens', 'speaker_embeddings', 'speaker_features'];\n        for (const k of keys) {\n            const t = cond[k];\n            if (!t) continue;\n            const bytes = new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength).slice();\n            ser[k] = { type: t.type, dims: Array.from(t.dims), buf: bytes.buffer };\n        }\n        return ser;\n    }\n\n    setConditioning(ser) {\n        const cond = {};\n        for (const k of Object.keys(ser)) {\n            const s = ser[k];\n            let data;\n            if (s.type === 'float32') data = new Float32Array(s.buf);\n            else if (s.type === 'float16') data = new Uint16Array(s.buf);\n            else if (s.type === 'int32') data = new Int32Array(s.buf);\n            else if (s.type === 'int64') data = new BigInt64Array(s.buf);\n            else if (s.type === 'uint8') data = new Uint8Array(s.buf);\n            else data = new Float32Array(s.buf);\n            cond[k] = new ort.Tensor(s.type, data, s.dims);\n        }\n        this.cachedConditioning = cond;\n    }\n\n    async generate(text, audioData, options = {}) {\n        if (!this.isInitialized) {\n            throw new Error('TTS engine not initialized. Call initialize() first.');\n        }\n\n        if (this.isGenerating) {\n            throw new Error('Generation already in progress');\n        }\n\n        this.isGenerating = true;\n\n        const {\n            maxNewTokens = 1024, condTrimTokens = 0, topP = 0.95, topK = 1000, minP = 0, seed = 0,\n            repetitionPenalty = 1.2,\n            temperature = 0.2,\n            progressCallback = null\n        } = options;\n\n        try {\n            console.log('TTS Engine Generate Called:');\n            console.log('  Text length:', text.length, 'characters');\n            console.log('  Voice audio length:', audioData ? audioData.length : 0, 'samples');\n            console.log('  Voice audio duration:', (audioData ? (audioData.length / SAMPLE_RATE).toFixed(2) : '0.00'), 'seconds');\n            console.log('  Parameters: temperature =', temperature, ', repetition penalty =', repetitionPenalty);\n\n            // Step 1: Tokenize text\n            progressCallback?.({ status: 'processing', message: 'Tokenizing text...' });\n\n            const textInputs = await this.tokenizer(text);\n            // Convert BigInt to Number for easier handling\n            let inputIds = Array.from(textInputs.input_ids.data).map(id => Number(id));\n\n            console.log('Text tokenization:');\n            console.log('  Input text:', text);\n            console.log('  Text length:', text.length, 'characters');\n            console.log('  Token IDs:', inputIds);\n            console.log('  Token count:', inputIds.length);\n            console.log('  Last 5 tokens:', inputIds.slice(-5));\n\n            // Check if emotion tags are being tokenized (they should be in range 50257-50275)\n            const emotionTokens = inputIds.filter(id => id >= 50257 && id <= 50275);\n            if (emotionTokens.length > 0) {\n                console.log('  ✓ Native tokenizer - Found', emotionTokens.length, 'emotion tag tokens:', emotionTokens);\n                // Emotion tags are already properly tokenized, no manual insertion needed!\n            } else {\n                console.log('  ⚠ No emotion tags detected, attempting manual fix...');\n\n                // Manual emotion tag mapping (tag -> token ID)\n                const emotionTagMap = {\n                    '[angry]': 50257, '[fear]': 50258, '[surprised]': 50259,\n                    '[whispering]': 50260, '[advertisement]': 50261, '[dramatic]': 50262,\n                    '[narration]': 50263, '[crying]': 50264, '[happy]': 50265,\n                    '[sarcastic]': 50266, '[clear throat]': 50267, '[sigh]': 50268,\n                    '[shush]': 50269, '[cough]': 50270, '[groan]': 50271,\n                    '[sniff]': 50272, '[gasp]': 50273, '[chuckle]': 50274, '[laugh]': 50275\n                };\n\n                // Re-tokenize by replacing emotion tags in the original text\n                let processedText = text;\n                const emotionTagsFound = [];\n                for (const [tag, tokenId] of Object.entries(emotionTagMap)) {\n                    if (text.includes(tag)) {\n                        emotionTagsFound.push(tag);\n                        // Replace tag with a unique placeholder\n                        processedText = processedText.replace(tag, `<|EMOTION_${tokenId}|>`);\n                    }\n                }\n\n                if (emotionTagsFound.length > 0) {\n                    console.log('  Found emotion tags in text:', emotionTagsFound);\n                    console.log('  Attempting smarter token replacement...');\n\n                    // Better approach: tokenize each emotion tag with and without leading space\n                    // GPT-2 tokenizer is context-sensitive, so \"[tag]\" and \" [tag]\" tokenize differently\n                    const emotionTagSequences = {};\n                    for (const tag of emotionTagsFound) {\n                        // Try without leading space\n                        const tagTokens = await this.tokenizer(tag, { add_special_tokens: false });\n                        const seqWithoutSpace = Array.from(tagTokens.input_ids.data).map(id => Number(id));\n\n                        // Try with leading space (more common in context)\n                        const tagTokensWithSpace = await this.tokenizer(' ' + tag, { add_special_tokens: false });\n                        const seqWithSpace = Array.from(tagTokensWithSpace.input_ids.data).map(id => Number(id));\n\n                        emotionTagSequences[tag] = {\n                            withoutSpace: seqWithoutSpace,\n                            withSpace: seqWithSpace\n                        };\n                        console.log(`  ${tag} tokenizes to:`, seqWithoutSpace);\n                        console.log(`  ${tag} with leading space tokenizes to:`, seqWithSpace);\n                    }\n\n                    // Now find and replace these sequences in the original inputIds\n                    // FIXED: Replace ALL occurrences, not just first one per variant\n                    let newInputIds = [...inputIds];\n                    let totalReplacements = 0;\n                    for (const tag of emotionTagsFound) {\n                        const sequences = emotionTagSequences[tag];\n                        const replacementToken = emotionTagMap[tag];\n                        let replacementsForTag = 0;\n\n                        // Try both variants so tags inside sentences are also caught\n                        for (const variant of [sequences.withSpace, sequences.withoutSpace]) {\n                            if (!variant || variant.length === 0) continue;\n\n                            // Keep scanning until NO MORE matches are found\n                            let foundAny = true;\n                            while (foundAny) {\n                                foundAny = false;\n\n                                // Find every occurrence of the variant sequence\n                                for (let i = 0; i <= newInputIds.length - variant.length; i++) {\n                                    let match = true;\n                                    for (let j = 0; j < variant.length; j++) {\n                                        if (newInputIds[i + j] !== variant[j]) {\n                                            match = false;\n                                            break;\n                                        }\n                                    }\n\n                                    if (match) {\n                                        // Replace the sequence with the single emotion token\n                                        newInputIds.splice(i, variant.length, replacementToken);\n                                        replacementsForTag++;\n                                        totalReplacements++;\n                                        console.log(`  ✓ Replaced sequence at position ${i}:`, variant, '→', replacementToken);\n                                        foundAny = true;\n                                        break; // Restart scan after modification\n                                    }\n                                }\n                            }\n                        }\n\n                        if (replacementsForTag === 0) {\n                            console.warn(`  ⚠ Could not find tokenizer sequence for ${tag}, leaving text tokens as-is`);\n                        } else {\n                            console.log(`  → Replaced ${replacementsForTag} occurrence(s) of ${tag}`);\n                        }\n                    }\n\n                    if (totalReplacements === 0) {\n                        console.warn('  ⚠ Emotion tags detected but sequences were not replaced. Check tokenizer behavior.');\n                    } else {\n                        inputIds = newInputIds;\n                        console.log('  Token replacement complete');\n                        console.log('  Total replacements:', totalReplacements);\n                        console.log('  New token IDs:', inputIds);\n                        console.log('  New token count:', inputIds.length);\n                    }\n                }\n            }\n\n            // Step 2: Prepare audio tensor (will be used in first iteration)\n            progressCallback?.({ status: 'processing', message: 'Preparing audio...' });\n\n            // Check audio data statistics\n            let audioMin = audioData ? audioData[0] : 0;\n            let audioMax = audioData ? audioData[0] : 0;\n            let audioSum = 0;\n            let audioSumSquared = 0;\n            for (let i = 0; audioData && i < audioData.length; i++) {\n                const sample = audioData[i];\n                if (sample < audioMin) audioMin = sample;\n                if (sample > audioMax) audioMax = sample;\n                audioSum += sample;\n                audioSumSquared += sample * sample;\n            }\n            const audioMean = audioSum / (audioData ? audioData.length : 1);\n            const audioRMS = Math.sqrt(audioSumSquared / (audioData ? audioData.length : 1));\n\n            console.log('Input audio prepared:');\n            console.log('  Length:', audioData ? audioData.length : 0, 'samples');\n            console.log('  Duration:', (audioData ? (audioData.length / SAMPLE_RATE).toFixed(2) : '0.00'), 'seconds');\n            console.log('  Range: [', audioMin.toFixed(4), ',', audioMax.toFixed(4), ']');\n            console.log('  Mean:', audioMean.toFixed(6), 'RMS:', audioRMS.toFixed(6));\n\n            const audioTensor = (audioData && audioData.length) ? new ort.Tensor('float32', audioData, [1, audioData.length]) : null;\n\n            // Step 3: Prepare text input tensor (will be updated in loop)\n            let inputIdsTensor = new ort.Tensor(\n                'int64',\n                BigInt64Array.from(inputIds.concat([START_SPEECH_TOKEN, START_SPEECH_TOKEN]).map(id => BigInt(id))),\n                [1, inputIds.length + 2]\n            );\n\n            console.log('Text tokens prepared:');\n            console.log('  Token count:', inputIds.length);\n            console.log('  Token IDs:', inputIds);\n\n            // Step 4: Initialize generation (matching Python exactly)\n            const generationStartTime = Date.now();\n            progressCallback?.({\n                status: 'generating',\n                message: 'Generating speech tokens...',\n                elapsed: 0,\n                step: 0,\n                maxNewTokens: maxNewTokens\n            });\n\n            const rng = seed > 0 ? mulberry32(seed) : Math.random;\n            const repetitionProcessor = new RepetitionPenaltyLogitsProcessor(repetitionPenalty);\n            const generateTokens = [START_SPEECH_TOKEN];\n\n            // Variables that will be initialized in first iteration\n            let pastKeyValues = null;\n            let attentionMask = null;\n            let positionIds = null;\n            let currentInputsEmbeds = null;\n            let promptToken = null;\n            let speakerEmbeddings = null;\n            let speakerFeatures = null;\n\n            // Step 5: Generation loop (matching Python structure)\n            for (let step = 0; step < maxNewTokens; step++) {\n                // Python: inputs_embeds = embed_tokens_session.run(None, {\"input_ids\": input_ids})[0]\n                const embedOutputs = await this.embedTokensSession.run({\n                    input_ids: inputIdsTensor\n                });\n                let inputsEmbeds = embedOutputs.inputs_embeds;\n\n                // Python: if i == 0:\n                if (step === 0) {\n                    // Python: cond_emb, prompt_token, speaker_embeddings, speaker_features = speech_encoder_session.run(None, ort_speech_encoder_input)\n                    progressCallback?.({ status: 'generating', message: 'Encoding voice...', elapsed: 0, step: 0, maxNewTokens: maxNewTokens });\n\n                    let speechEncoderOutputs;\n                    if (this.cachedConditioning) speechEncoderOutputs = this.cachedConditioning;\n                    else if (this.speechEncoderSession && audioTensor) {\n                        speechEncoderOutputs = await this.speechEncoderSession.run({ audio_values: audioTensor });\n                        this.cachedConditioning = speechEncoderOutputs;\n                    } else throw new Error('No voice conditioning: enroll a voice first (full load), then lean-reload.');\n\n                    const condEmb = speechEncoderOutputs.audio_features;\n                    promptToken = speechEncoderOutputs.audio_tokens;\n                    speakerEmbeddings = speechEncoderOutputs.speaker_embeddings;\n                    speakerFeatures = speechEncoderOutputs.speaker_features;\n\n                    console.log('Speech encoder outputs (first iteration):');\n                    console.log('  Conditional embedding shape:', condEmb.dims);\n                    console.log('  Prompt token shape:', promptToken.dims);\n                    console.log('  Speaker embeddings shape:', speakerEmbeddings.dims);\n                    console.log('  Speaker features shape:', speakerFeatures.dims);\n\n                    // Python: inputs_embeds = np.concatenate((cond_emb, inputs_embeds), axis=1)\n                    let condEmbUse = condEmb;\n                    if (condTrimTokens > 0 && condEmb.dims[1] > condTrimTokens) { const keepN = condTrimTokens; const hDim = condEmb.dims[2]; condEmbUse = new ort.Tensor(condEmb.type, condEmb.data.slice(0, keepN * hDim), [condEmb.dims[0], keepN, hDim]); }\n                    inputsEmbeds = this.concatenateTensors(condEmbUse, inputsEmbeds);\n\n                    // Python: batch_size, seq_len, _ = inputs_embeds.shape\n                    const batchSize = inputsEmbeds.dims[0];\n                    const seqLen = inputsEmbeds.dims[1];\n\n                    console.log('Initial inputs_embeds shape:', inputsEmbeds.dims);\n\n                    // Python: Initialize cache and LLM inputs\n                    this._lmFloatType = inputsEmbeds.type; pastKeyValues = this.initializeKVCache(batchSize);\n\n                    // Python: attention_mask = np.ones((batch_size, seq_len), dtype=np.int64)\n                    attentionMask = new ort.Tensor(\n                        'int64',\n                        new BigInt64Array(batchSize * seqLen).fill(1n),\n                        [batchSize, seqLen]\n                    );\n\n                    // Python: position_ids = np.arange(seq_len, dtype=np.int64).reshape(1, -1).repeat(batch_size, axis=0)\n                    const posIds = new BigInt64Array(batchSize * seqLen);\n                    for (let b = 0; b < batchSize; b++) {\n                        for (let s = 0; s < seqLen; s++) {\n                            posIds[b * seqLen + s] = BigInt(s);\n                        }\n                    }\n                    positionIds = new ort.Tensor('int64', posIds, [batchSize, seqLen]);\n                }\n\n                currentInputsEmbeds = inputsEmbeds;\n                // Prepare inputs for language model\n                const lmInputs = {\n                    inputs_embeds: currentInputsEmbeds,\n                    attention_mask: attentionMask,\n                    position_ids: positionIds,\n                    ...pastKeyValues\n                };\n\n                // Log iteration details for first few steps\n                if (step < 3) {\n                    console.log(`\\n[Step ${step}]`);\n                    console.log('  inputs_embeds shape:', currentInputsEmbeds.dims);\n                    console.log('  inputs_embeds dtype:', currentInputsEmbeds.type);\n                    console.log('  attention_mask shape:', attentionMask.dims);\n                    console.log('  attention_mask dtype:', attentionMask.type);\n                    console.log('  position_ids shape:', positionIds.dims);\n                    console.log('  position_ids dtype:', positionIds.type);\n                    console.log('  position_ids values:', Array.from(positionIds.data.slice(0, 10), Number));\n\n                    // Check embeddings have valid values\n                    if (step === 0) {\n                        let embedSum = 0;\n                        const embedSlice = currentInputsEmbeds.data.slice(0, 1024);\n                        for (let i = 0; i < embedSlice.length; i++) {\n                            embedSum += Math.abs(embedSlice[i]);\n                        }\n                        console.log('  First embedding absolute sum:', embedSum.toFixed(2));\n                    }\n                }\n\n                // Run language model\n                if (step === 0) progressCallback?.({ status: 'generating', message: 'First pass: LM running (seq ' + currentInputsEmbeds.dims[1] + ')…', elapsed: 0, step: 0, maxNewTokens: maxNewTokens });\n                let lmOutputs;\n                try {\n                    lmOutputs = await this.languageModelSession.run(this.adaptInputsToSession(this.languageModelSession, lmInputs));\n                } catch (e) {\n                    const exp2 = this.expectedFromError(e);\n                    if (!exp2) throw new Error('LM step ' + step + ' OrtRun failed: ' + ((e && e.message) || e));\n                    this._lmFloatExpected = exp2;\n                    try {\n                        lmOutputs = await this.languageModelSession.run(this.adaptInputsUnknown(this.languageModelSession, lmInputs, exp2));\n                    } catch (e2) {\n                        throw new Error('LM step ' + step + ' OrtRun retry failed: ' + ((e2 && e2.message) || e2));\n                    }\n                }\n\n                if (step === 0) progressCallback?.({ status: 'generating', message: 'First pass: LM done — sampling token…', elapsed: ((Date.now() - generationStartTime) / 1000).toFixed(1), step: 0, maxNewTokens: maxNewTokens });\n                // Extract logits for the last token\n                const logits = lmOutputs.logits;\n                const logitsData = logits.data;\n                const vocabSize = logits.dims[logits.dims.length - 1];\n                const lastTokenLogits = (logits.type === 'float16') ? this.fp16ToFloat32Array(logitsData.slice(logitsData.length - vocabSize)) : new Float32Array(logitsData.slice(logitsData.length - vocabSize));\n\n                if (step < 3) {\n                    console.log('  logits shape:', logits.dims);\n                    console.log('  vocabSize:', vocabSize);\n                }\n\n                // Apply repetition penalty\n                const processedLogits = repetitionProcessor.process(\n                    generateTokens,\n                    lastTokenLogits\n                );\n\n                // Sample next token with temperature\n                const nextTokenId = this.sampleToken(processedLogits, temperature, topP, topK, minP, rng);\n                generateTokens.push(nextTokenId);\n\n                if (step < 3 || step === maxNewTokens - 1) {\n                    console.log('  generated token:', nextTokenId);\n                    console.log('  generateTokens so far:', generateTokens.slice(0, 10), '...');\n                }\n\n                // Check for stop token\n                if (nextTokenId === STOP_SPEECH_TOKEN) {\n                    console.log('Stop token generated at step', step);\n                    break;\n                }\n\n                // Update progress every 10 steps\n                if (step % 5 === 0) {\n                    const elapsed = ((Date.now() - generationStartTime) / 1000).toFixed(1);\n                    progressCallback?.({\n                        status: 'generating',\n                        message: 'Generating speech tokens...',\n                        elapsed: elapsed,\n                        step: step,\n                        maxNewTokens: maxNewTokens\n                    });\n                }\n\n                // Update KV cache for next iteration\n                // CRITICAL: Deep copy to prevent WebGPU buffer reuse corruption\n                // Based on ONNX Runtime Web docs: \"User must ensure buffer is valid during inference\"\n                // We must copy GPU data to CPU before the next session.run() reuses buffers\n                for (let i = 0; i < NUM_LAYERS; i++) {\n                    const presentKey = lmOutputs[`present.${i}.key`];\n                    const presentValue = lmOutputs[`present.${i}.value`];\n\n                    if (presentKey) {\n                        // AGGRESSIVE COPY: Force GPU->CPU transfer with .slice()\n                        if (this._zeroCopyKv) { pastKeyValues[`past_key_values.${i}.key`] = presentKey; } else { const keyData = presentKey.data.slice(); pastKeyValues[`past_key_values.${i}.key`] = new ort.Tensor(presentKey.type, keyData, [...presentKey.dims]); }\n                    }\n\n                    if (presentValue) {\n                        // AGGRESSIVE COPY: Force GPU->CPU transfer with .slice()\n                        if (this._zeroCopyKv) { pastKeyValues[`past_key_values.${i}.value`] = presentValue; } else { const valueData = presentValue.data.slice(); pastKeyValues[`past_key_values.${i}.value`] = new ort.Tensor(presentValue.type, valueData, [...presentValue.dims]); }\n                    }\n                }\n\n                // Python: Update values for next generation loop\n                // Python: attention_mask = np.concatenate([attention_mask, np.ones((batch_size, 1), dtype=np.int64)], axis=1)\n                const oldMaskData = attentionMask.data;\n                const batchSize = attentionMask.dims[0];\n                const newMaskData = new BigInt64Array(oldMaskData.length + batchSize);\n                newMaskData.set(oldMaskData, 0);\n                for (let b = 0; b < batchSize; b++) {\n                    newMaskData[oldMaskData.length + b] = 1n;\n                }\n                attentionMask = new ort.Tensor('int64', newMaskData, [batchSize, (oldMaskData.length / batchSize) + 1]);\n\n                // Python: position_ids = position_ids[:, -1:] + 1\n                const lastPos = Number(positionIds.data[positionIds.data.length - 1]);\n                positionIds = new ort.Tensor(\n                    'int64',\n                    BigInt64Array.from([BigInt(lastPos + 1)]),\n                    [batchSize, 1]\n                );\n\n                // Python: input_ids = np.argmax(next_token_logits, axis=-1, keepdims=True).astype(np.int64)\n                // Update inputIdsTensor for next iteration's embedding call\n                inputIdsTensor = new ort.Tensor(\n                    'int64',\n                    BigInt64Array.from([BigInt(nextTokenId)]),\n                    [1, 1]\n                );\n            }\n\n            // Step 7: Prepare speech tokens for decoding\n            console.log('Speech token generation complete:');\n            console.log('  Total generated tokens:', generateTokens.length);\n            console.log('  First token (should be START):', generateTokens[0], '(expected:', START_SPEECH_TOKEN, ')');\n            console.log('  Last token:', generateTokens[generateTokens.length - 1]);\n            console.log('  Second-to-last token:', generateTokens[generateTokens.length - 2]);\n\n            // Python: speech_tokens = generate_tokens[:, 1:-1]\n            // Always remove first (START) and last token, matching Python exactly\n            const speechTokens = generateTokens.slice(1, -1);\n\n            console.log('Speech token generation complete:');\n            console.log('  Generated tokens (including START/STOP):', generateTokens.length);\n            console.log('  Speech tokens after slicing [1:-1]:', speechTokens.length);\n            console.log('  First speech token:', speechTokens[0]);\n            console.log('  Last speech token:', speechTokens[speechTokens.length - 1]);\n\n            progressCallback?.({ status: 'decoding', message: 'Decoding to audio waveform...', step: maxNewTokens, maxNewTokens: maxNewTokens });\n\n            // Python: silence_tokens = np.full((speech_tokens.shape[0], 3), SILENCE_TOKEN, dtype=np.int64)\n            // Python: speech_tokens = np.concatenate([prompt_token, speech_tokens, silence_tokens], axis=1)\n            const promptTokenData = promptToken?.data\n                ? Array.from(promptToken.data, x => Number(x))\n                : [];\n\n            // Use 10 silence tokens for better audio ending (prevents garbled audio)\n            const silenceTokens = new Array(10).fill(SILENCE_TOKEN);\n\n            // Concatenate: [prompt_token, speech_tokens, silence_tokens]\n            const finalSpeechTokens = [\n                ...promptTokenData,\n                ...speechTokens,\n                ...silenceTokens\n            ];\n\n            console.log('Final token sequence for decoder:');\n            console.log('  Prompt tokens:', promptTokenData.length);\n            console.log('  Speech tokens:', speechTokens.length);\n            console.log('  Silence tokens:', silenceTokens.length);\n            console.log('  Total tokens:', finalSpeechTokens.length);\n\n            const speechTokensTensor = new ort.Tensor(\n                'int64',\n                BigInt64Array.from(finalSpeechTokens.map(t => BigInt(t))),\n                [1, finalSpeechTokens.length]\n            );\n\n            // Python: wav = cond_decoder_session.run(None, dict(\n            //     speech_tokens=speech_tokens,\n            //     speaker_embeddings=speaker_embeddings,\n            //     speaker_features=speaker_features,\n            // ))[0].squeeze(axis=0)\n            const decoderInputs = {\n                speech_tokens: speechTokensTensor,\n                speaker_embeddings: speakerEmbeddings,\n                speaker_features: speakerFeatures\n            };\n            let decoderOutputs;\n            try {\n                decoderOutputs = await this.conditionalDecoderSession.run(this.adaptInputsToSession(this.conditionalDecoderSession, decoderInputs));\n            } catch (e) {\n                const exp3 = this.expectedFromError(e);\n                if (!exp3) throw new Error('Decoder OrtRun failed: ' + ((e && e.message) || e));\n                this._decFloatExpected = exp3;\n                try {\n                    decoderOutputs = await this.conditionalDecoderSession.run(this.adaptInputsUnknown(this.conditionalDecoderSession, decoderInputs, exp3));\n                } catch (e2) {\n                    throw new Error('Decoder OrtRun retry failed: ' + ((e2 && e2.message) || e2));\n                }\n            }\n\n            const audioOutput = decoderOutputs.audio || decoderOutputs.wav || decoderOutputs.output || decoderOutputs[Object.keys(decoderOutputs)[0]];\n            if (!audioOutput) {\n                throw new Error(`No audio output found. Available outputs: ${Object.keys(decoderOutputs).join(', ')}`);\n            }\n\n            // Squeeze to 1D array (Python does this automatically)\n            const audioArray = Float32Array.from(audioOutput.data);\n\n            console.log('Audio decoding complete:');\n            console.log('  Raw audio samples:', audioArray.length);\n            console.log('  Duration:', (audioArray.length / SAMPLE_RATE).toFixed(2), 'seconds');\n\n            progressCallback?.({\n                status: 'complete',\n                message: 'Audio generated successfully!',\n                progress: 100\n            });\n\n            return {\n                audio: audioArray,\n                sampleRate: SAMPLE_RATE,\n                duration: audioArray.length / SAMPLE_RATE,\n                tokens: generateTokens,\n                textIds: inputIds\n            };\n\n        } catch (error) {\n            console.error('Error during generation:', error);\n            console.error('Error stack:', error.stack);\n            throw new Error(`Generation failed: ${error.message}`);\n        } finally {\n            this.isGenerating = false;\n        }\n    }\n\n    // Helper: Initialize KV cache for all layers\n    initializeKVCache(batchSize) {\n        const cache = {};\n        for (let i = 0; i < NUM_LAYERS; i++) {\n            // Each layer has a key and value cache\n            // Initial shape: [batch_size, num_heads, 0, head_dim]\n            const keyName = `past_key_values.${i}.key`;\n            const valueName = `past_key_values.${i}.value`;\n            const keyMeta = this.languageModelSession.inputMetadata?.[keyName];\n            const valueMeta = this.languageModelSession.inputMetadata?.[valueName];\n\n            const keyDtype = this.sessionInputType(this.languageModelSession, keyName) || this._lmFloatType || 'float32';\n            const valueDtype = this.sessionInputType(this.languageModelSession, valueName) || this._lmFloatType || 'float32';\n\n            const KeyArrayCtor = keyDtype === 'float16' ? Uint16Array : Float32Array;\n            const ValueArrayCtor = valueDtype === 'float16' ? Uint16Array : Float32Array;\n\n            cache[`past_key_values.${i}.key`] = new ort.Tensor(\n                keyDtype,\n                new KeyArrayCtor(0),\n                [batchSize, NUM_KV_HEADS, 0, HEAD_DIM]\n            );\n\n            cache[`past_key_values.${i}.value`] = new ort.Tensor(\n                valueDtype,\n                new ValueArrayCtor(0),\n                [batchSize, NUM_KV_HEADS, 0, HEAD_DIM]\n            );\n        }\n\n        return cache;\n    }\n\n        // fp16 conversion helpers (fp16 graphs expose float16 IO; q4f16 graphs were float32)\n    fp16ToFloat32(h) {\n        const s = (h >> 15) & 1;\n        const e = (h >> 10) & 31;\n        const f = h & 1023;\n        if (e === 0) return (s ? -1 : 1) * (f / 1024) * Math.pow(2, -14);\n        if (e === 31) return f ? NaN : (s ? -Infinity : Infinity);\n        return (s ? -1 : 1) * (1 + f / 1024) * Math.pow(2, e - 15);\n    }\n    float32ToFp16(v) {\n        if (Number.isNaN(v)) return 0x7e00;\n        if (v === Infinity) return 0x7c00;\n        if (v === -Infinity) return 0xfc00;\n        const s = (v < 0 || Object.is(v, -0)) ? 0x8000 : 0;\n        v = Math.abs(v);\n        if (v === 0) return s;\n        if (v >= 65520) return s | 0x7c00;\n        if (v < Math.pow(2, -14)) return s | Math.round(v / Math.pow(2, -24));\n        let e = Math.floor(Math.log2(v));\n        let frac = Math.round((v / Math.pow(2, e) - 1) * 1024);\n        if (frac === 1024) { frac = 0; e++; }\n        if (e > 15) return s | 0x7c00;\n        return s | ((e + 15) << 10) | frac;\n    }\n    fp16ToFloat32Array(u) {\n        if (typeof Float16Array !== 'undefined' && u instanceof Float16Array) return Float32Array.from(u);\n        const o = new Float32Array(u.length);\n        for (let i = 0; i < u.length; i++) o[i] = this.fp16ToFloat32(u[i]);\n        return o;\n    }\n    sessionInputType(session, name) {\n        try {\n            const meta = session && session.inputMetadata;\n            if (!meta) return null;\n            let entry = null;\n            if (Array.isArray(meta)) entry = meta.find(function (e) { return e && e.name === name; }) || null;\n            else if (typeof Map !== 'undefined' && meta instanceof Map) entry = meta.get(name) || null;\n            else entry = meta[name] || null;\n            if (!entry) return null;\n            let t = entry.type || entry.dataType || null;\n            if (!t) return null;\n            const m = /^tensor\((.+)\)$/.exec(String(t).trim());\n            if (m) t = m[1];\n            if (t === 'float') t = 'float32';\n            return t;\n        } catch (e) { return null; }\n    }\n    convertTensorType(tensor, targetType) {\n        if (!tensor || !targetType || tensor.type === targetType) return tensor;\n        const f32 = tensor.type === 'float16' ? this.fp16ToFloat32Array(tensor.data) : tensor.data;\n        if (targetType === 'float16') {\n            const u = new Uint16Array(f32.length);\n            for (let i = 0; i < f32.length; i++) u[i] = this.float32ToFp16(f32[i]);\n            return new ort.Tensor('float16', u, tensor.dims);\n        }\n        if (targetType === 'float32') {\n            return new ort.Tensor('float32', f32 instanceof Float32Array ? f32 : Float32Array.from(f32), tensor.dims);\n        }\n        return tensor;\n    }\n    adaptFloatInputs(inputs, expectedType) {\n        if (!expectedType) return inputs;\n        const out = {};\n        for (const k of Object.keys(inputs)) {\n            const v = inputs[k];\n            if (v && (v.type === 'float32' || v.type === 'float16' || v.type === 'float')) out[k] = this.convertTensorType(v, expectedType);\n            else out[k] = v;\n        }\n        return out;\n    }\n    adaptInputsToSession(session, inputs) {\n        const out = {};\n        for (const k of Object.keys(inputs)) {\n            const v = inputs[k];\n            const exp = this.sessionInputType(session, k);\n            if (exp && v && (v.type === 'float32' || v.type === 'float16' || v.type === 'float') && v.type !== exp) out[k] = this.convertTensorType(v, exp);\n            else out[k] = v;\n        }\n        return out;\n    }\n    adaptInputsUnknown(session, inputs, fallbackType) {\n        const out = {};\n        for (const k of Object.keys(inputs)) {\n            const v = inputs[k];\n            const exp = this.sessionInputType(session, k) || fallbackType;\n            if (exp && v && (v.type === 'float32' || v.type === 'float16' || v.type === 'float') && v.type !== exp) out[k] = this.convertTensorType(v, exp);\n            else out[k] = v;\n        }\n        return out;\n    }\n    expectedFromError(err) {\n        const m = /expected:\s*\(tensor\((float16|float)\)\)/.exec(String((err && err.message) || err));\n        if (!m) return null;\n        return m[1] === 'float' ? 'float32' : 'float16';\n    }\n    // Helper: Concatenate two tensors along dimension 1 (sequence length), dtype-aware\n    concatenateTensors(tensor1, tensor2) {\n        const batch1 = tensor1.dims[0];\n        const seq1 = tensor1.dims[1];\n        const hidden1 = tensor1.dims[2];\n        const batch2 = tensor2.dims[0];\n        const seq2 = tensor2.dims[1];\n        const hidden2 = tensor2.dims[2];\n        if (batch1 !== batch2 || hidden1 !== hidden2) {\n            throw new Error('Tensor dimensions must match for concatenation');\n        }\n        const newSeqLen = seq1 + seq2;\n        const totalSize = batch1 * newSeqLen * hidden1;\n        const concatenated = new Float32Array(totalSize);\n        const data1 = tensor1.type === 'float16' ? this.fp16ToFloat32Array(tensor1.data) : tensor1.data;\n        const data2 = tensor2.type === 'float16' ? this.fp16ToFloat32Array(tensor2.data) : tensor2.data;\n        let offset = 0;\n        for (let b = 0; b < batch1; b++) {\n            const start1 = b * seq1 * hidden1;\n            concatenated.set(data1.slice(start1, start1 + seq1 * hidden1), offset);\n            offset += seq1 * hidden1;\n            const start2 = b * seq2 * hidden2;\n            concatenated.set(data2.slice(start2, start2 + seq2 * hidden2), offset);\n            offset += seq2 * hidden2;\n        }\n        const outType = this.sessionInputType(this.languageModelSession, 'inputs_embeds') || this._lmFloatExpected || tensor2.type;\n        if (outType === 'float16') {\n            const u = new Uint16Array(totalSize);\n            for (let i = 0; i < totalSize; i++) u[i] = this.float32ToFp16(concatenated[i]);\n            return new ort.Tensor('float16', u, [batch1, newSeqLen, hidden1]);\n        }\n        return new ort.Tensor('float32', concatenated, [batch1, newSeqLen, hidden1]);\n    }\n\n    // Helper: Sample token with temperature\n    sampleToken(logits, temperature = 0.8, topP = 0.95, topK = 1000, minP = 0, rng = Math.random) {\n        const vocab = logits.length;\n        if (!temperature || temperature <= 0.01) { let bi = 0, bv = logits[0]; for (let i = 1; i < vocab; i++) { if (logits[i] > bv) { bv = logits[i]; bi = i; } } return bi; }\n        const scaled = new Float32Array(vocab); let mx = -Infinity;\n        for (let i = 0; i < vocab; i++) { const v = logits[i] / temperature; scaled[i] = v; if (v > mx) mx = v; }\n        const probs = new Float32Array(vocab); let sum = 0;\n        for (let i = 0; i < vocab; i++) { const p = Math.exp(scaled[i] - mx); probs[i] = p; sum += p; }\n        const order = Array.from({length: vocab}, (_, i) => i).sort((a, b) => probs[b] - probs[a]);\n        const maxProb = probs[order[0]] / sum;\n        let cum = 0; const kept = [];\n        for (let r = 0; r < vocab; r++) { const id = order[r]; const p = probs[id] / sum; if (topK > 0 && r >= topK) break; if (minP > 0 && p < minP * maxProb) break; kept.push(id); cum += p; if (topP > 0 && cum >= topP) break; }\n        let u = rng() * cum;\n        for (let r = 0; r < kept.length; r++) { u -= probs[kept[r]] / sum; if (u <= 0) return kept[r]; }\n        return kept[kept.length - 1];\n    }\n\n    // Cleanup\n    dispose() {\n        if (this.speechEncoderSession) this.speechEncoderSession.release();\n        if (this.embedTokensSession) this.embedTokensSession.release();\n        if (this.languageModelSession) this.languageModelSession.release();\n        if (this.conditionalDecoderSession) this.conditionalDecoderSession.release();\n\n        this.isInitialized = false;\n        this.isGenerating = false;\n    }\n}\n\n// Utility: Convert Float32Array to WAV blob\nfunction audioArrayToWav(audioData, sampleRate) {\n    const numChannels = 1;\n    const bitDepth = 16;\n    const bytesPerSample = bitDepth / 8;\n    const blockAlign = numChannels * bytesPerSample;\n    const dataLength = audioData.length * bytesPerSample;\n    const buffer = new ArrayBuffer(44 + dataLength);\n    const view = new DataView(buffer);\n\n    // Write WAV header\n    const writeString = (offset, string) => {\n        for (let i = 0; i < string.length; i++) {\n            view.setUint8(offset + i, string.charCodeAt(i));\n        }\n    };\n\n    writeString(0, 'RIFF');\n    view.setUint32(4, 36 + dataLength, true);\n    writeString(8, 'WAVE');\n    writeString(12, 'fmt ');\n    view.setUint32(16, 16, true);\n    view.setUint16(20, 1, true); // PCM\n    view.setUint16(22, numChannels, true);\n    view.setUint32(24, sampleRate, true);\n    view.setUint32(28, sampleRate * blockAlign, true);\n    view.setUint16(32, blockAlign, true);\n    view.setUint16(34, bitDepth, true);\n    writeString(36, 'data');\n    view.setUint32(40, dataLength, true);\n\n    // Write audio data\n    let offset = 44;\n    for (let i = 0; i < audioData.length; i++) {\n        const sample = Math.max(-1, Math.min(1, audioData[i]));\n        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);\n        offset += 2;\n    }\n\n    return new Blob([buffer], { type: 'audio/wav' });\n}\n";

  var workerMainSrc = [
    'let engine = null;',
    'function condBuffers(ser){ var bufs=[]; for (var k in ser) bufs.push(ser[k].buf); return bufs; }',
    'self.onmessage = async function(e){',
    '  var d = e.data || {}, type = d.type, data = d.data || {}, id = d.id;',
    '  function reply(t, dd, tr){ self.postMessage({type:t, data:dd, id:id}, tr || []); }',
    '  try {',
    "    if (type === 'check') {",
    "      reply('check:complete', { ortWeb: (ort.env.versions && ort.env.versions.web) || 'unknown' });",
    "    } else if (type === 'load') {",
    '      engine = new ChatterboxTurboEngine();',
    "      await engine.initialize(function(p){ if (p && p.message) self.postMessage({type:'load:stage', data:p}); }, true, { skipSpeechEncoder: !!data.lean, forceWasm: !!data.wasm, zeroCopyKv: (!data.wasm && !data.lmWasm), lmWasm: !!data.lmWasm, decoderWasm: !!data.decoderWasm });",
    '      var meta = {};',
    "      try { var lm = engine.languageModelSession; meta.hasMeta = !!(lm && lm.inputMetadata); meta.embeds = (lm && lm.inputMetadata && lm.inputMetadata['inputs_embeds']) ? lm.inputMetadata['inputs_embeds'].type : 'unknown'; meta.kv0 = (lm && lm.inputMetadata && lm.inputMetadata['past_key_values.0.key']) ? lm.inputMetadata['past_key_values.0.key'].type : 'unknown'; meta.rawKeys = (lm && lm.inputMetadata) ? (Array.isArray(lm.inputMetadata) ? ('array len=' + lm.inputMetadata.length + ' first=' + JSON.stringify(lm.inputMetadata[0])) : ('keys=' + Object.keys(lm.inputMetadata).slice(0, 12).join(','))) : 'none'; } catch (e) { meta.err = String(e); }",
    "      reply('load:complete', { meta: meta });",
    "    } else if (type === 'encode') {",
    '      var samples = new Float32Array(data.samples);',
    '      var cond = await engine.encodeConditioning(samples);',
    '      var ser = engine.serializeConditioning(cond);',
    "      reply('encode:complete', { conditioning: ser }, condBuffers(ser));",
    "    } else if (type === 'setConditioning') {",
    '      engine.setConditioning(data.conditioning);',
    "      reply('setConditioning:complete', {});",
    "    } else if (type === 'tokenizeProbe') {",
    '      var tkres = await engine.tokenizer(data.text);',
    "      reply('tokenizeProbe:complete', { ids: Array.from(tkres.input_ids.data).map(function(x){ return Number(x); }) });",
    "    } else if (type === 'lmProbe') {",
    '      var seq = data.seq || 1;',
    '      var t0p = Date.now();',
    '      var past = engine.initializeKVCache(1);',
    "      var emb = new ort.Tensor('float32', new Float32Array(seq * 1024), [1, seq, 1024]);",
    '      var maskArr = new BigInt64Array(seq).fill(1n);',
    '      var posArr = new BigInt64Array(seq); for (var s2 = 0; s2 < seq; s2++) posArr[s2] = BigInt(s2);',
    "      var inp = { inputs_embeds: emb, attention_mask: new ort.Tensor('int64', maskArr, [1, seq]), position_ids: new ort.Tensor('int64', posArr, [1, seq]) };",
    '      for (var kk in past) inp[kk] = past[kk];',
    '      var adapted = engine.adaptInputsToSession(engine.languageModelSession, inp);',
    '      var outP = await engine.languageModelSession.run(adapted);',
    "      reply('lmProbe:complete', { seq: seq, ms: Date.now() - t0p, logitsType: outP.logits && outP.logits.type, logitsDims: outP.logits && outP.logits.dims });",
    "    } else if (type === 'generate') {",
    '      var gsamples = data.samples ? new Float32Array(data.samples) : null;',
    '      var t0 = Date.now();',
    '      var res = await engine.generate(data.text, gsamples, {',
    '        temperature: (data.temperature != null ? data.temperature : 0.8),',
    '        repetitionPenalty: (data.repetitionPenalty != null ? data.repetitionPenalty : 1.2),',
    '        maxNewTokens: data.maxNewTokens || 256,',
    '        condTrimTokens: data.condTrimTokens || 0,',
    '        topP: data.topP != null ? data.topP : 0.95,',
    '        topK: data.topK != null ? data.topK : 1000,',
    '        minP: data.minP != null ? data.minP : 0,',
    '        seed: data.seed || 0,',
    "        progressCallback: function(p){ if (p) self.postMessage({type:'gen:progress', data:p}); }",
    '      });',
    '      var buf = res.audio.buffer.slice(res.audio.byteOffset, res.audio.byteOffset + res.audio.byteLength);',
    "      reply('generate:complete', { waveform: buf, duration: res.duration, ms: Date.now() - t0, tokens: res.tokens, textIds: res.textIds }, [buf]);",
    "    } else if (type === 'tokenizerTest') {",
    "      var tk = await loadTokenizerForRepo('ResembleAI/chatterbox-turbo-ONNX', null);",
    "      var tsamples = {};",
    "      var texts = ['Hello world.', 'Hey! I just got home.', '[chuckle] Hello [laugh] there.'];",
    "      for (var ti = 0; ti < texts.length; ti++) { var tr = await tk(texts[ti]); tsamples[texts[ti]] = Array.from(tr.input_ids.data, Number); }",
    "      reply('tokenizerTest:complete', { samples: tsamples, vocabSize: tk.vocab_size });",
    "    } else if (type === 'loadOne') {",
    '      var nm = data.name;',
    "      var eps = data.ep === 'wasm' ? ['wasm'] : ['webgpu', 'wasm'];",
    "      var base = 'https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX/resolve/main/onnx/' + nm + '_fp16';",
    "      var pair = await Promise.all([fetch(base + '.onnx').then(function(r){ return r.arrayBuffer(); }), fetch(base + '.onnx_data').then(function(r){ return r.arrayBuffer(); })]);",
    '      var sess = await ort.InferenceSession.create(pair[0], { executionProviders: eps, externalData: [{ path: nm + \'_fp16.onnx_data\', data: pair[1] }] });',
    "      reply('loadOne:complete', { name: nm, inputs: sess.inputNames, outputs: sess.outputNames, eps: sess.executionProviders || eps });",
    '    } else { throw new Error(\'unknown worker message: \' + type); }',
    '  } catch (err) { reply(\'error\', { message: String((err && err.message) || err), during: type }); }',
    '};',
    ''
  ].join('\n');

  var workerSrc = ENGINE_SRC + '\n' + workerMainSrc;
  var workerBlobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
  var worker = new Worker(workerBlobUrl, { type: 'module' });
  URL.revokeObjectURL(workerBlobUrl);

  var callSeq = 0, waiters = {}, workerFailed = false;
  var WORKER_TIMEOUTS = {
    load: 15 * 60 * 1000,
    loadOne: 15 * 60 * 1000,
    encode: 5 * 60 * 1000,
    generate: 10 * 60 * 1000,
    setConditioning: 60 * 1000,
    tokenizeProbe: 2 * 60 * 1000,
    lmProbe: 5 * 60 * 1000,
    decoderProbe: 5 * 60 * 1000
  };
  function settleWaiter(id, error, data) {
    var waiter = waiters[id];
    if (!waiter) return;
    delete waiters[id];
    clearTimeout(waiter.timer);
    if (error) waiter.reject(error);
    else waiter.resolve(data);
  }
  function rejectAllWaiters(error) {
    Object.keys(waiters).forEach(function (id) { settleWaiter(id, error); });
  }
  function callWorker(type, data, transfer) {
    return new Promise(function (resolve, reject) {
      if (workerFailed) {
        reject(new Error('Chatterbox worker is unavailable. Reload the test panel/page before trying again.'));
        return;
      }
      var id = ++callSeq;
      var timeoutMs = WORKER_TIMEOUTS[type] || 5 * 60 * 1000;
      var waiter = { resolve: resolve, reject: reject, type: type, startedAt: Date.now() };
      waiter.timer = setTimeout(function () {
        settleWaiter(id, new Error('Worker request "' + type + '" timed out after ' + Math.round(timeoutMs / 1000) + ' seconds. The worker may be busy or unresponsive.'));
      }, timeoutMs);
      waiters[id] = waiter;
      try {
        worker.postMessage({ type: type, data: data || {}, id: id }, transfer || []);
      } catch (error) {
        settleWaiter(id, new Error('Could not send "' + type + '" request to worker: ' + ((error && error.message) || error)));
      }
    });
  }

  // ---------- Panel DOM ----------
  var style = document.createElement('style');
  style.textContent =
    '#tbtPanel{position:fixed;right:12px;top:70px;width:min(440px,94vw);max-height:calc(100dvh - 90px);overflow:auto;z-index:2000000001;background:#111b21;color:#e9edef;border:1px solid #2a3942;border-radius:14px;padding:14px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.55);text-align:left}' +
    '#tbtPanel h3{margin:0 24px 2px 0;font-size:15px}' +
    '#tbtPanel .tbt-sub{color:#8696a0;font-size:12px;margin-bottom:10px}' +
    '#tbtPanel button{background:#202c33;color:#e9edef;border:1px solid #394b55;border-radius:8px;padding:7px 12px;font:inherit;font-size:13px;cursor:pointer;margin:0 6px 8px 0;-webkit-tap-highlight-color:transparent;touch-action:manipulation}' +
    '#tbtPanel button:disabled{opacity:.45;cursor:default}' +
    '#tbtPanel button.tbt-primary{background:#21c064;border-color:#21c064;color:#06281a;font-weight:600}' +
    '#tbtStatus{background:#0b141a;border:1px solid #1f2c34;border-radius:8px;padding:8px 10px;font-size:12.5px;min-height:38px;margin-bottom:10px;white-space:pre-wrap}' +
    '#tbtSteps{list-style:none;margin:0 0 10px;padding:0;font-size:12.5px;color:#8696a0}' +
    '#tbtSteps li{padding:2px 0 2px 4px}' +
    '#tbtSteps li.tbt-active{color:#e9edef;font-weight:600}' +
    '#tbtSteps li.tbt-done{color:#21c064}' +
    '#tbtBarWrap{height:10px;background:#202c33;border-radius:99px;overflow:hidden;margin-bottom:4px;display:none}' +
    '#tbtBar{height:100%;width:0%;background:#21c064;transition:width .15s}' +
    '@keyframes tbtPulse{0%,100%{opacity:1}50%{opacity:.3}}#tbtBarWrap.tbt-indeterminate #tbtBar{animation:tbtPulse 1.1s ease-in-out infinite}' +
    '#tbtBarLabel{font-size:12px;color:#aebac1;margin-bottom:10px;display:none}' +
    '#tbtSessionLine{font-size:12px;color:#aebac1;margin-bottom:10px;display:none;white-space:pre-wrap}' +
    '#tbtSessionBarWrap{height:10px;background:#202c33;border-radius:99px;overflow:hidden;margin-bottom:4px;display:none}' +
    '#tbtSessionBar{height:100%;width:0%;background:#53bdeb;transition:width .3s}' +
    '#tbtSessionLabel{font-size:12px;color:#aebac1;margin-bottom:10px;display:none}' +
    '#tbtText{width:100%;box-sizing:border-box;background:#0b141a;color:#e9edef;border:1px solid #2a3942;border-radius:8px;padding:8px;font:inherit;margin-bottom:8px;resize:vertical}' +
    '#tbtPanel label{font-size:12.5px;color:#aebac1;display:block;margin:4px 0}' +
    '#tbtPanel input[type=file]{font-size:12px;margin-bottom:8px;max-width:100%}' +
    '#tbtPanel input[type=range]{width:100%}' +
    '#tbtClose{position:absolute;top:8px;right:10px;margin:0;padding:2px 9px}' +
    '#tbtOpen{position:fixed;left:10px;bottom:150px;z-index:2000000001;background:#202c33;color:#e9edef;border:1px solid #394b55;border-radius:99px;padding:7px 13px;font:13px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.4)}' +
    '#tbtPanel a{color:#53bdeb}' +
    '#tbtChat{background:#0b141a;border:1px solid #1f2c34;border-radius:10px;padding:10px;margin-top:6px;display:flex;flex-direction:column;gap:8px}' +
    '.tbt-note{display:flex;align-items:center;gap:10px;background:#202c33;border-radius:12px;padding:8px 12px;max-width:92%}' +
    '.tbt-note .tbt-ava{flex:0 0 34px;width:34px;height:34px;border-radius:50%;background:#00a884;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px}' +
    '.tbt-note .tbt-play{flex:0 0 38px;width:38px;height:38px;border-radius:50%!important;background:#21c064;color:#06281a;border:0!important;margin:0!important;font-size:15px;padding:0!important}' +
    '.tbt-bars{display:flex;align-items:center;gap:2px;height:26px;flex:1;min-width:60px}' +
    '.tbt-bars i{display:block;width:3px;background:#aebac1;border-radius:2px}' +
    '.tbt-dur{color:#aebac1;font-size:12px;white-space:nowrap}';
  document.head.appendChild(style);

  var panel = document.createElement('div');
  panel.id = 'tbtPanel';
  panel.innerHTML =
    '<button id="tbtClose" title="Hide panel (worker keeps running)">×</button>' +
    '<h3>Chatterbox TURBO test (q4f16)</h3>' +
    '<div class="tbt-sub">Official Turbo ONNX via adapted strawberry-labs browser engine. ~1.58 GB download. Speech encoder: WASM; others: WebGPU. Chat app untouched.</div>' +
    '<ol id="tbtSteps">' +
    '<li data-step="check">1 · Worker/ORT check</li>' +
    '<li data-step="download">2 · Download Turbo fp16 (~1.58 GB)</li>' +
    '<li data-step="sessions">3 · Build ONNX sessions (silent step)</li>' +
    '<li data-step="voice">4 · Encode + cache voice conditioning</li>' +
    '<li data-step="ready">5 · Ready — generate voice notes</li>' +
    '</ol>' +
    '<div id="tbtBarWrap"><div id="tbtBar"></div></div>' +
    '<div id="tbtBarLabel"></div>' +
    '<div id="tbtSessionLine"></div>' +
    '<div id="tbtSessionBarWrap"><div id="tbtSessionBar"></div></div>' +
    '<div id="tbtSessionLabel"></div>' +
    '<div id="tbtStatus">Starting…</div>' +
    '<button id="tbtLoad" class="tbt-primary">Load FULL Turbo</button>' +
    '<button id="tbtLean" disabled>Lean reload (skip encoder −499 MB)</button>' +
    '<button id="tbtExport" disabled>Export cached conditioning</button>' +
    '<label>Character voice sample (5–30s clip):</label>' +
    '<input id="tbtFile" type="file" accept="audio/*">' +
    '<button id="tbtDefaultVoice">Use bundled “Lucy” voice instead</button>' +
    '<label>AI message text (Turbo tags like [laugh] work):</label>' +
    '<textarea id="tbtText" rows="3">Hey! I just got home. [chuckle] Give me five minutes and I will call you back, okay?</textarea>' +
    '<label>Temperature: <span id="tbtTempVal">0.8</span></label>' +
    '<input id="tbtTemp" type="range" min="0.1" max="1.5" step="0.1" value="0.8">' +
    '<label style="font-weight:normal"><input id="tbtFastTrim" type="checkbox"> Fast prefill — trim voice context (151 → 64 tokens)</label>' +
    '<div style="height:8px"></div>' +
    '<button id="tbtGen" class="tbt-primary" disabled>▶ Send as voice note (simulate)</button>' +
    '<div id="tbtChat"><div style="color:#8696a0;font-size:12px">Simulated chat — generated voice notes appear here:</div></div>';
  document.body.appendChild(panel);
  // Isolate panel taps from the chat skin's document-level handlers (menus/scrims/selection):
  // a tap here must never toggle skin overlays or repaint the whole screen.
  ['pointerdown', 'click'].forEach(function (ty) {
    panel.addEventListener(ty, function (e) { e.stopPropagation(); });
  });

  // Dev-only entry point lives in the app's ⋮ → App settings ("Turbo TTS test (dev)"),
  // which shows this panel. There is deliberately no floating reopen button.
  document.getElementById('tbtClose').onclick = function () { panel.style.display = 'none'; };

  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $('tbtStatus'), barWrap = $('tbtBarWrap'), bar = $('tbtBar'), barLabel = $('tbtBarLabel');
  var sbarWrap = $('tbtSessionBarWrap'), sbar = $('tbtSessionBar'), sbarLabel = $('tbtSessionLabel');
  function setStatus(msg) { statusEl.textContent = msg; window.__tbt.lastStatus = msg; }
  function markStep(step, cls) {
    var items = panel.querySelectorAll('#tbtSteps li');
    if (step === 'error') {
      items.forEach(function (li) { li.classList.remove('tbt-active', 'tbt-done'); });
      var cur = panel.querySelector('#tbtSteps li.tbt-active') || panel.querySelector('#tbtSteps li');
      if (cur) cur.classList.add('tbt-error');
      return;
    }
    var found = false;
    items.forEach(function (li) {
      if (li.dataset.step === step && cls === 'active') { li.classList.add('tbt-active'); li.classList.remove('tbt-error'); found = true; }
      else if (found && cls === 'active') { li.classList.remove('tbt-active'); }
      else if (cls === 'done' && li.dataset.step === step) { li.classList.remove('tbt-active'); li.classList.add('tbt-done'); }
    });
  }
  function fmtMB(bytes) { return (bytes / 1048576).toFixed(1) + ' MB'; }
  function fmtDur(ms) {
    if (ms == null || !isFinite(ms)) return '?';
    var s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }

  // ---------- Session progress tracking (sequential engine load) ----------
  var SESSION_LABELS = { speech_encoder: 'Speech Encoder', embed_tokens: 'Embed Tokens', language_model: 'Language Model', conditional_decoder: 'Conditional Decoder' };
  var SESSION_SIZE_MB = { 'Speech Encoder': 499, 'Embed Tokens': 111, 'Language Model': 606, 'Conditional Decoder': 368 };
  var sessionOrder = [], sessionState = {}, sessionExpected = {}, measuredBuilds = [], downloadCompleteAt = 0, dlSamples = [], fileProgress = {};
  var loadingStartedAt = 0, lastProgressAt = 0;
  function sessionOf(file) {
    var base = file.split('/').pop().replace(/(_fp16|_fp16)?\.onnx(_data)?$/, '').replace(/(_fp16|_fp16)$/, '').replace(/_data$/, '');
    if (base.indexOf('language_model') === 0) return 'Language Model';
    return SESSION_LABELS[base] || null;
  }
  function storedBuildTimes() {
    try { return JSON.parse(localStorage.getItem(BUILD_TIMES_KEY) || '{}'); } catch (e) { return {}; }
  }
  function expectedBuildMs(label) {
    var stored = storedBuildTimes()[label];
    if (stored && stored > 0) return stored;
    return (SESSION_SIZE_MB[label] || 150) * 50;
  }
  function filesDone(st, label) { return !!st && st.doneCount >= (sessionExpected[label] || 2); }
  function buildFracOf(st, label) {
    if (!st) return 0;
    if (st.phase === 'built') return 1;
    if (!filesDone(st, label) || !st.buildingSince) return 0;
    return Math.min(1, (Date.now() - st.buildingSince) / Math.max(1, expectedBuildMs(label)));
  }
  function downloadFracOf(label) {
    var loaded = 0, total = 0;
    Object.keys(fileProgress).forEach(function (k) { if (sessionOf(k) === label) { loaded += fileProgress[k].loaded; total += fileProgress[k].total; } });
    if (total > 0) return Math.min(1, loaded / total);
    var st = sessionState[label];
    return st ? Math.min(1, (st.doneCount || 0) / (sessionExpected[label] || 2)) : 0;
  }
  function storedSessionMs() {
    try { var v = Number(localStorage.getItem(SESSION_MS_KEY)); return v > 0 ? v : 0; } catch (e) { return 0; }
  }
  function markBuilt(label, now) {
    var st = sessionState[label];
    if (!st || st.phase === 'built') return;
    st.phase = 'built';
    if (st.buildingSince) { st.buildMs = now - st.buildingSince; measuredBuilds.push(st.buildMs); }
  }
  function estimateSessionsLeft() {
    var now = Date.now(), leftMs = 0, anyUnbuilt = false;
    sessionOrder.forEach(function (l) {
      var st = sessionState[l];
      if (st && st.phase === 'built') return;
      anyUnbuilt = true;
      if (st && filesDone(st, l) && st.buildingSince) leftMs += Math.max(0, expectedBuildMs(l) - (now - st.buildingSince));
      else leftMs += expectedBuildMs(l);
    });
    if (!anyUnbuilt) return 'all sessions built';
    var loaded = 0, total = 0;
    Object.keys(fileProgress).forEach(function (k) { loaded += fileProgress[k].loaded; total += fileProgress[k].total; });
    if (total > 0 && loaded < total && dlSamples.length > 1) {
      var first = dlSamples[0], last = dlSamples[dlSamples.length - 1];
      var dt = last.t - first.t, dl = last.loaded - first.loaded;
      if (dt > 700 && dl > 0) leftMs += (total - loaded) / (dl / dt);
    }
    return 'est. ~' + fmtDur(leftMs) + ' left';
  }
  function sessionProgress() {
    var total = sessionOrder.length || 1;
    var built = 0, building = null, buildingNames = [], builtEstNames = [], downloadingLabel = null, remains = [];
    var weightSum = 0, weighted = 0;
    sessionOrder.forEach(function (l) {
      var st = sessionState[l];
      var w = SESSION_SIZE_MB[l] || 150;
      weightSum += w;
      var bf = buildFracOf(st, l);
      weighted += w * (0.5 * downloadFracOf(l) + 0.5 * bf);
      if (!st || st.phase !== 'built') remains.push(l);
      if (!st) return;
      if (st.phase === 'built') built++;
      else if (filesDone(st, l)) {
        if (bf >= 1) builtEstNames.push(l);
        else { buildingNames.push(l); if (!building) building = st; }
      }
      else if (st.phase === 'downloading' && !downloadingLabel) downloadingLabel = l;
    });
    remains = remains.filter(function (l) { return buildingNames.indexOf(l) === -1 && builtEstNames.indexOf(l) === -1; });
    var allConfirmed = sessionOrder.length > 0 && built >= total;
    var frac = allConfirmed ? 1 : Math.min(0.99, weightSum ? weighted / weightSum : 0);
    return { frac: frac, built: built, total: total, building: building, buildingLabel: buildingNames[0] || null, buildingNames: buildingNames, builtEstNames: builtEstNames, downloadingLabel: downloadingLabel, remains: remains, allConfirmed: allConfirmed };
  }
  function renderSessionLine() {
    var el = $('tbtSessionLine');
    if (!el || !sessionOrder.length) return;
    var parts = sessionOrder.map(function (label) {
      var st = sessionState[label];
      if (!st || st.phase === 'pending') return label + ' pending';
      if (st.phase === 'built') return label + ' ✓ ' + (st.buildMs != null ? fmtDur(st.buildMs) : '');
      if (filesDone(st, label)) return buildFracOf(st, label) >= 1 ? label + ' built ✓~ (est.)' : label + ' building… ' + fmtDur(Date.now() - st.buildingSince);
      return label + ' downloading ' + (st.doneCount || 0) + '/' + (sessionExpected[label] || 2);
    });
    el.style.display = 'block';
    el.textContent = 'Sessions: ' + parts.join(' · ') + '  |  ' + estimateSessionsLeft();
    var sp = sessionProgress();
    var anyFileDone = sessionOrder.some(function (l) { return sessionState[l] && sessionState[l].doneCount > 0; });
    if (sbarWrap && (downloadCompleteAt || sp.building || sp.built > 0 || sp.frac >= 1 || anyFileDone)) {
      var pct = Math.round(sp.frac * 100);
      var builtNames = sessionOrder.filter(function (l) { return sessionState[l] && sessionState[l].phase === 'built'; });
      sbarWrap.style.display = 'block';
      sbarLabel.style.display = 'block';
      sbar.style.width = pct + '%';
      sbarLabel.textContent = sp.allConfirmed
        ? 'Session build complete: 100% · ' + sp.total + '/' + sp.total + ' sessions built.'
        : 'Process: ' + pct + '% · ' +
          (builtNames.length ? 'Built ' + builtNames.length + '/' + sp.total + ' (' + builtNames.join(', ') + ') · ' : sp.builtEstNames.length ? 'Built (est.) ' + sp.builtEstNames.length + '/' + sp.total + ' (' + sp.builtEstNames.join(', ') + ') · ' : 'Built 0/' + sp.total + ' · ') +
          (sp.buildingNames.length ? 'Building: ' + sp.buildingNames.join(', ') + (sp.building ? ' (' + fmtDur(Date.now() - sp.building.buildingSince) + ')' : '') + ' · ' : '') +
          (sp.downloadingLabel ? 'Downloading: ' + sp.downloadingLabel + ' · ' : '') +
          (sp.remains.length ? 'Remaining: ' + sp.remains.join(', ') + ' · ' : '') +
          estimateSessionsLeft();
    } else if (sbarWrap) {
      sbarWrap.style.display = 'none';
      sbarLabel.style.display = 'none';
    }
  }
  function onLoadProgress(p) {
    if (!p || !p.file) return;
    var now = Date.now();
    lastProgressAt = now;
    var file = p.file;
    if (typeof p.total === 'number' && p.total > 0) {
      fileProgress[file] = {
        loaded: typeof p.loaded === 'number' ? p.loaded : 0,
        total: p.total,
      };
    }
    if (p.status === 'done' && fileProgress[file]) fileProgress[file].loaded = fileProgress[file].total;
    var label = sessionOf(file);
    if (label && sessionExpected[label]) {
      var st = sessionState[label] || (sessionState[label] = { phase: 'pending', doneFiles: {}, doneCount: 0, buildingSince: 0, buildMs: null });
      if (st.phase === 'pending') st.phase = 'downloading';
      // Engine loads sessions sequentially: a new session's first file event means
      // the previous session's InferenceSession.create has finished.
      sessionOrder.forEach(function (l) { if (l !== label && sessionState[l] && sessionState[l].phase === 'building') markBuilt(l, now); });
      if (p.status === 'done' && !st.doneFiles[file]) {
        st.doneFiles[file] = 1;
        st.doneCount = Object.keys(st.doneFiles).length;
        if (st.doneCount >= sessionExpected[label] && st.phase !== 'built') {
          st.phase = 'building'; st.buildingSince = now;
        }
      }
    }
    if (!downloadCompleteAt && sessionOrder.length && sessionOrder.every(function (l) { var s = sessionState[l]; return s && s.doneCount >= (sessionExpected[l] || 2); })) {
      downloadCompleteAt = now;
      markStep('sessions', 'active');
      setStatus('All Turbo files in — building the last session (silent step).\nWatch the blue bar below: built / building / remaining with ETA.');
    }
    var loaded = 0, total = 0;
    Object.keys(fileProgress).forEach(function (k) { loaded += fileProgress[k].loaded; total += fileProgress[k].total; });
    if (total > 0) {
      var pct = loaded / total * 100;
      dlSamples.push({ t: now, loaded: loaded });
      while (dlSamples.length > 2 && now - dlSamples[0].t > 4000) dlSamples.shift();
      var etaTxt = '';
      if (dlSamples.length > 1 && pct < 99) {
        var first = dlSamples[0], last = dlSamples[dlSamples.length - 1];
        var dt = last.t - first.t, dl = last.loaded - first.loaded;
        if (dt > 700 && dl > 0) etaTxt = ' · ~' + fmtDur((total - loaded) / (dl / dt)) + ' left';
      }
      barWrap.style.display = 'block';
      barLabel.style.display = 'block';
      bar.style.width = pct + '%';
      barLabel.textContent = fmtMB(loaded) + ' / ' + fmtMB(total) + ' (' + pct.toFixed(1) + '%) · now: ' + file + etaTxt;
    }
    renderSessionLine();
  }

  var tbtProgressTimer = setInterval(function () {
    if (!window.__tbt.loading) return;
    renderSessionLine();
    var li = document.querySelector('#tbtSteps li.tbt-active');
    if (li && li.dataset.step === 'sessions' && !sessionProgress().allConfirmed) {
      setStatus('Still loading/building… ' + fmtDur(Date.now() - loadingStartedAt) + ' elapsed · ' + estimateSessionsLeft() + '.\n(Downloaded files stay cached if the tab dies — just press Load again.)');
    }
  }, 500);
  window.addEventListener('pagehide', function () { clearInterval(tbtProgressTimer); }, { once: true });

  // ---------- Worker messages ----------
  worker.addEventListener('message', function (e) {
    var msg = e.data || {}, type = msg.type, data = msg.data || {};
    if (type === 'load:progress') { onLoadProgress(data); return; }
    if (type === 'load:stage') { if (data && data.message) setStatus(data.message); return; }
    if (type === 'gen:progress') {
      if (data && data.message) {
        window.__tbt.lastGenStage = data.message;
        var bw = document.querySelector('#tbtBarWrap'), bb = document.querySelector('#tbtBar'), bl = document.querySelector('#tbtBarLabel');
        if (bw && bb && bl) {
          bw.style.display = 'block';
          var pct = null, blabel = data.message;
          if (data.status === 'decoding') { pct = 96; }
          else if (data.maxNewTokens && data.step != null) {
            pct = Math.min(100, Math.round(100 * data.step / data.maxNewTokens));
            if (pct < 3) pct = 3;
            blabel = data.message + ' ' + data.step + '/' + data.maxNewTokens + (data.elapsed != null ? ' · ' + data.elapsed + 's' : '');
            if (/Encoding/.test(data.message)) { pct = 8; blabel = 'Encoding voice…'; }
          }
          if (pct != null) { bb.style.width = pct + '%'; bl.textContent = blabel; bl.style.display = 'block'; if (data.step > 0) bw.classList.remove('tbt-indeterminate'); }
        }
        setStatus(data.message + (data.elapsed != null ? ' (' + data.elapsed + 's)' : ''));
      }
      return;
    }
    var w = waiters[msg.id];
    if (!w) return;
    if (type === 'error') {
      var workerError = new Error(data.message || 'worker error');
      workerError.requestType = w.type;
      setStatus('✗ Worker error during ' + (data.during || w.type) + ':\\n' + workerError.message);
      markStep('error');
      settleWaiter(msg.id, workerError);
    } else {
      settleWaiter(msg.id, null, data);
    }
  });
  worker.addEventListener('error', function (e) {
    workerFailed = true;
    var message = 'Chatterbox worker script error: ' + (e.message || 'failed to load');
    setStatus('✗ ' + message);
    markStep('error');
    rejectAllWaiters(new Error(message));
  });
  worker.addEventListener('messageerror', function () {
    var message = 'Chatterbox worker returned a message that could not be deserialized.';
    setStatus('✗ ' + message);
    markStep('error');
    rejectAllWaiters(new Error(message));
  });
  window.addEventListener('pagehide', function () {
    workerFailed = true;
    rejectAllWaiters(new Error('Page closed while the Chatterbox worker request was pending.'));
    try { worker.terminate(); } catch (_) {}
  }, { once: true });

  // ---------- Conditioning storage (base64 tensors) ----------
  function bufToB64(buf) {
    var bytes = new Uint8Array(buf), bin = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(bin);
  }
  function b64ToBuf(b64) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }
  function saveConditioning(ser, label) {
    try {
      var tensors = {};
      Object.keys(ser).forEach(function (k) {
        tensors[k] = { type: ser[k].type, dims: ser[k].dims, b64: bufToB64(ser[k].buf) };
      });
      var rec = { label: label, savedAt: Date.now(), tensors: tensors };
      localStorage.setItem(STORE_KEY, JSON.stringify(rec));
      return rec;
    } catch (e) { return null; }
  }
  function loadStoredConditioning() {
    try {
      var rec = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!rec || !rec.tensors) return null;
      return rec;
    } catch (e) { return null; }
  }
  function storedToConditioning(rec) {
    var ser = {};
    Object.keys(rec.tensors).forEach(function (k) {
      var t = rec.tensors[k];
      ser[k] = { type: t.type, dims: t.dims, buf: b64ToBuf(t.b64) };
    });
    return ser;
  }

  // ---------- Audio helpers ----------
  async function decodeTo24k(arrayBuffer) {
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = new AC();
    var audio = await ctx.decodeAudioData(arrayBuffer.slice(0));
    var len = Math.ceil(audio.duration * 24000);
    var off = new OfflineAudioContext(1, len, 24000);
    var src = off.createBufferSource();
    src.buffer = audio;
    src.connect(off.destination);
    src.start();
    var rendered = await off.startRendering();
    ctx.close();
    var outSamples = new Float32Array(rendered.getChannelData(0));
    var maxSamples = 30 * 24000;
    if (outSamples.length > maxSamples) outSamples = outSamples.slice(0, maxSamples);
    return outSamples;
  }
  function samplesToWavBlob(samples, sampleRate) {
    var buffer = new ArrayBuffer(44 + samples.length * 2);
    var v = new DataView(buffer);
    function ws(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
    ws(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); ws(8, 'WAVE');
    ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, samples.length * 2, true);
    for (var i = 0; i < samples.length; i++) {
      var s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }
  function peaksOf(samples, n) {
    var out = [], block = Math.max(1, Math.floor(samples.length / n));
    for (var i = 0; i < n; i++) {
      var max = 0, start = i * block;
      for (var j = start; j < Math.min(start + block, samples.length); j++) max = Math.max(max, Math.abs(samples[j]));
      out.push(Math.max(2, Math.round(max * 26)));
    }
    return out;
  }

  // ---------- State / hooks ----------
  var modelLoaded = false, voiceReady = false, leanMode = false, workerHasCond = false, lastSamples = null, pendingClipSamples = null, pendingClipLabel = '';
  window.__tbt = {
    workerCheckOk: false, modelLoaded: false, voiceReady: false, leanMode: false,
    device: null, lastStatus: '', error: null, loading: false,
    storedConditioning: loadStoredConditioning(),
    _callWorker: callWorker,
    _sessionSnapshot: function () { return { order: sessionOrder.slice(), states: JSON.parse(JSON.stringify(sessionState)), downloadCompleteAt: downloadCompleteAt, progress: sessionProgress() }; },
    _debugLoadOne: function (name, ep) { return callWorker('loadOne', { name: name, ep: ep || 'webgpu' }); },
    _lmProbe: function (seq) { return callWorker('lmProbe', { seq: seq || 1 }); },
    _tokenizeProbe: function (text) { return callWorker('tokenizeProbe', { text: text }); }
  };

  async function loadModel(lean) {
    window.__tbt.loading = true;
    loadingStartedAt = Date.now();
    lastProgressAt = loadingStartedAt;
    fileProgress = {};
    dlSamples = [];
    measuredBuilds = [];
    downloadCompleteAt = 0;
    sessionState = {};
    sessionExpected = {};
    sessionOrder = lean
      ? ['Embed Tokens', 'Language Model', 'Conditional Decoder']
      : ['Speech Encoder', 'Embed Tokens', 'Language Model', 'Conditional Decoder'];
    sessionOrder.forEach(function (l) { sessionExpected[l] = 2; });
    sbarWrap.style.display = 'none'; sbar.style.width = '0%'; sbarLabel.style.display = 'none';
    markStep('download', 'active');
    var prevSessionMs = storedSessionMs();
    setStatus((lean ? 'Lean-loading' : 'Loading') + ' Turbo q4f16 — ' + (lean ? 'no speech encoder (~1.08 GB).' : 'full (~1.58 GB).') + (prevSessionMs ? '\nSession build on this device last took ~' + fmtDur(prevSessionMs) + ' (estimates calibrate from that).' : ''));
    var loadRes = await callWorker('load', { lean: !!lean, wasm: localStorage.getItem('cbtTurboWasm') === '1', lmWasm: localStorage.getItem('cbtTurboLmWasm') === '1', decoderWasm: localStorage.getItem('cbtTurboDecoderWasm') === '1' });
    var doneAt = Date.now();
    try {
      var bt = storedBuildTimes();
      sessionOrder.forEach(function (l) { var s4 = sessionState[l]; if (s4 && s4.buildingSince) bt[l] = doneAt - s4.buildingSince; });
      localStorage.setItem(BUILD_TIMES_KEY, JSON.stringify(bt));
    } catch (e) {}
    sessionOrder.forEach(function (l) { markBuilt(l, doneAt); });
    if (downloadCompleteAt) {
      var sessionMs = doneAt - downloadCompleteAt;
      try { localStorage.setItem(SESSION_MS_KEY, String(sessionMs)); } catch (e) {}
      window.__tbt.lastSessionBuildMs = sessionMs;
    }
    renderSessionLine();
    window.__tbt.loading = false;
    leanMode = !!lean;
    window.__tbt.leanMode = leanMode;
    window.__tbt.sessionMeta = loadRes && loadRes.meta ? loadRes.meta : null;
    if (lean) markStep('sessions', 'done');
  }

  $('tbtLoad').onclick = async function () {
    var btn = $('tbtLoad');
    btn.disabled = true;
    try {
      await loadModel(false);
      modelLoaded = true;
      window.__tbt.modelLoaded = true;
      workerHasCond = false;
      markStep('sessions', 'done');
      barWrap.style.display = 'block';
      bar.style.width = '100%';
      barLabel.textContent = 'Download + session build complete.';
      setStatus('✓ Turbo loaded. Attach a character voice clip (or use Lucy), then try Lean reload.');
      if (pendingClipSamples) {
        var pcClip = pendingClipSamples, plClip = pendingClipLabel;
        pendingClipSamples = null; pendingClipLabel = '';
        await encodeVoice(pcClip, plClip);
      } else {
        await useDefaultVoice();
      }
    } catch (e) {
      window.__tbt.loading = false;
      setStatus('✗ Load FAILED:\n' + (e && e.message || e) + '\nDownloaded files stay in Cache API — pressing Load again resumes from cache.');
      btn.disabled = false;
    }
  };

  $('tbtLean').onclick = async function () {
    var btn = $('tbtLean');
    var stored = loadStoredConditioning();
    if (!stored) { setStatus('No cached conditioning — encode a voice first (full load + attach clip).'); return; }
    btn.disabled = true;
    try {
      await loadModel(true);
      modelLoaded = true;
      window.__tbt.modelLoaded = true;
      await callWorker('setConditioning', { conditioning: storedToConditioning(stored) });
      workerHasCond = true;
      voiceReady = true;
      window.__tbt.voiceReady = true;
      markStep('ready', 'active');
      barWrap.style.display = 'block';
      bar.style.width = '100%';
      barLabel.textContent = 'Lean load complete — speech encoder not loaded.';
      setStatus('✓ Lean Turbo: model without speech encoder + cached “' + stored.label + '” conditioning restored.\nThis is the mode voice-note generation would use in the background.');
      $('tbtGen').disabled = false;
    } catch (e) {
      window.__tbt.loading = false;
      setStatus('✗ Lean reload FAILED:\n' + (e && e.message || e));
      btn.disabled = false;
    }
  };

  async function encodeVoice(samples, label) {
    if (leanMode) { pendingClipSamples = samples; pendingClipLabel = label; setStatus('Clip decoded (' + Math.round(samples.length / 24000) + 's) — but Lean mode has no speech encoder.\nPress Load FULL Turbo and this clip will encode automatically (no need to pick the file again).'); return; }
    markStep('voice', 'active');
    setStatus('Encoding voice conditioning…');
    var copy = samples.slice();
    var res = await callWorker('encode', { samples: copy.buffer }, [copy.buffer]);
    var stored = saveConditioning(res.conditioning, label);
    window.__tbt.storedConditioning = stored;
    workerHasCond = true;
    lastSamples = samples;
    $('tbtLean').disabled = !stored;
    $('tbtExport').disabled = !stored;
    markStep('ready', 'active');
    setStatus('✓ Voice ready (' + label + ').\n' + (stored ? 'Conditioning cached (' + Math.round(JSON.stringify(stored).length / 1024) + ' KB) — lean reload will reuse it without the speech encoder.' : 'Conditioning returned but could not be cached (storage full?).') + '\nPress Generate, or Lean reload to drop the encoder.');
    $('tbtGen').disabled = false;
  }

  async function useDefaultVoice() {
    if (!modelLoaded) { setStatus('Load the model first.'); return; }
    if (leanMode) {
      var storedLucy = loadStoredConditioning();
      if (storedLucy) { setStatus('✓ “' + storedLucy.label + '” conditioning is already loaded — lean mode skips the speech encoder, so there is nothing to encode. Press Send as voice note.'); return; }
      setStatus('Lean mode has no speech encoder and no conditioning is cached yet — press Load FULL Turbo to encode a voice first.'); return;
    }
    if (workerHasCond) { setStatus('✓ Voice already encoded — press Send as voice note.'); return; }
    setStatus('Fetching bundled “Lucy” voice…');
    var res = await fetch(DEFAULT_VOICE_URL);
    if (!res.ok) throw new Error('Lucy voice fetch failed: HTTP ' + res.status);
    var samples = await decodeTo24k(await res.arrayBuffer());
    await encodeVoice(samples, 'Lucy (bundled)');
  }
  $('tbtDefaultVoice').onclick = function () { useDefaultVoice().catch(function (e) { setStatus('✗ Default voice FAILED: ' + (e && e.message || e)); }); };

  $('tbtFile').onchange = async function () {
    if (!modelLoaded) { setStatus('Load the model first, then attach a clip.'); this.value = ''; return; }
    try {
      var f = this.files && this.files[0];
      if (!f) return;
      setStatus('Decoding “' + f.name + '”…');
      var samples = await decodeTo24k(await f.arrayBuffer());
      await encodeVoice(samples, 'cloned from ' + f.name);
    } catch (e) { setStatus('✗ Clip encode FAILED: ' + (e && e.message || e)); }
  };

  $('tbtExport').onclick = function () {
    var stored = loadStoredConditioning();
    if (!stored) return;
    var blob = new Blob([JSON.stringify(stored)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'turbo-conditioning.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  };

  $('tbtTemp').oninput = function () { $('tbtTempVal').textContent = Number(this.value).toFixed(1); };

  function chunkText(text) {
    var sentences = text.match(/[^.!?]+[.!?]+["”']?\s*|[^.!?]+$/g) || [text];
    var chunks = [], cur = '';
    sentences.forEach(function (s) {
      s = s.trim();
      if (!s) return;
      if (cur && (cur.length + 1 + s.length) > 200) { chunks.push(cur); cur = s; }
      else cur = cur ? cur + ' ' + s : s;
    });
    if (cur) chunks.push(cur);
    return chunks.length ? chunks : [text];
  }

  function appendVoiceNote(samples) {
    // Loudness normalize (HF demo: -27 LUFS): raise RMS toward ~0.07, cap peak 0.95
    try {
      var sumSq = 0, peak = 0;
      for (var ni = 0; ni < samples.length; ni++) { var nv = samples[ni]; sumSq += nv * nv; var av = Math.abs(nv); if (av > peak) peak = av; }
      var rmsNow = Math.sqrt(sumSq / Math.max(1, samples.length)) || 1e-6;
      var gainNow = Math.min(0.07 / rmsNow, peak > 0 ? 0.95 / peak : 1);
      if (gainNow > 1) for (var nj = 0; nj < samples.length; nj++) samples[nj] *= gainNow;
    } catch (e) {}
    var blob = samplesToWavBlob(samples, 24000);
    var url = URL.createObjectURL(blob);
    var dur = samples.length / 24000;
    var mm = Math.floor(dur / 60) + ':' + String(Math.floor(dur % 60)).padStart(2, '0');
    var note = document.createElement('div');
    note.className = 'tbt-note';
    var bars = peaksOf(samples, 42).map(function (h) { return '<i style="height:' + h + 'px"></i>'; }).join('');
    note.innerHTML = '<div class="tbt-ava">AI</div>' +
      '<button class="tbt-play" title="Play">▶</button>' +
      '<div class="tbt-bars">' + bars + '</div>' +
      '<div class="tbt-dur">' + mm + '</div>' +
      '<a download="turbo-voicenote.wav">WAV</a>';
    var audio = new Audio(url);
    var playBtn = note.querySelector('.tbt-play');
    playBtn.onclick = function () {
      if (audio.paused) { audio.play(); playBtn.textContent = '❚❚'; }
      else { audio.pause(); playBtn.textContent = '▶'; }
    };
    audio.onended = function () { playBtn.textContent = '▶'; };
    note.querySelector('a').href = url;
    $('tbtChat').appendChild(note);
    note.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  $('tbtGen').onclick = async function () {
    var btn = $('tbtGen');
    var text = $('tbtText').value.trim();
    if (!text) return;
    if (!workerHasCond && !lastSamples) { setStatus('No voice conditioning — attach a clip or use Lucy first.'); return; }
    btn.disabled = true;
    var genStartedAt = Date.now();
    var bw0 = document.querySelector('#tbtBarWrap'), bb0 = document.querySelector('#tbtBar'), bl0 = document.querySelector('#tbtBarLabel');
    if (bw0 && bb0 && bl0) { bw0.style.display = 'block'; bw0.classList.add('tbt-indeterminate'); bb0.style.width = '35%'; bl0.style.display = 'block'; bl0.textContent = 'Preparing…'; }
    // Heartbeat: the first LM pass (step 0) emits no progress until it finishes,
    // which can take minutes on a phone. Show real elapsed time so a working
    // worker doesn't look dead — and a stuck one is obvious.
    var genTimer = setInterval(function () {
      var el = Math.round((Date.now() - genStartedAt) / 1000);
      var lbl = bl0 ? bl0.textContent : '';
      if (/Encoding|First pass/.test(lbl)) {
        if (bl0) bl0.textContent = 'First pass: ' + (window.__tbt.lastGenStage || 'voice + text') + ' · ' + el + 's elapsed';
        setStatus('Still on the first pass (' + (window.__tbt.lastGenStage || 'LM running') + ') — ' + el + 's elapsed, no speech token yet.\nPrefill can take minutes on a phone GPU. If there is still no token after ~10 min total, it is likely stuck — reload and retry.');
      } else if (bl0 && !/Done|Failed/.test(lbl)) {
        bl0.textContent = lbl.replace(/\s*·\s*\d+s elapsed/g, '').replace(/\s+\d+s elapsed/g, '') + ' · ' + el + 's elapsed';
      }
    }, 1000);
    try {
      var chunks = chunkText(text);
      for (var ci = 0; ci < chunks.length; ci++) {
        setStatus('Generating voice note ' + (ci + 1) + '/' + chunks.length + '…');
        var useSamples = null;
        if (!workerHasCond && lastSamples) {
          var cp = lastSamples.slice();
          useSamples = cp.buffer;
        }
        var transfer = useSamples ? [useSamples] : [];
        var res = await callWorker('generate', {
          text: chunks[ci],
          samples: useSamples,
          temperature: Number($('tbtTemp').value),
          repetitionPenalty: 1.2,
          maxNewTokens: 256,
          condTrimTokens: ($('tbtFastTrim') && $('tbtFastTrim').checked) ? 64 : 0,
          topP: 0.95, topK: 1000, minP: 0, seed: 0
        }, transfer);
        if (!workerHasCond && useSamples) workerHasCond = true;
        appendVoiceNote(new Float32Array(res.waveform));
        window.__tbt.lastTokens = res.tokens; window.__tbt.lastTextIds = res.textIds;
        setStatus('✓ Voice note ' + (ci + 1) + '/' + chunks.length + ' generated in ' + fmtDur(res.ms) + ' (Turbo, background worker).');
        if (bb0 && bl0) { bb0.style.width = '100%'; bl0.textContent = 'Done — voice note generated.'; }
      }
    } catch (e) {
      setStatus('✗ Generate FAILED:\n' + (e && e.message || e));
      if (bb0 && bl0) { bl0.textContent = 'Failed — see status above.'; }
    }
    if (bw0) bw0.classList.remove('tbt-indeterminate');
    clearInterval(genTimer);
    btn.disabled = false;
  };

  // ---------- Boot ----------
  (async function () {
    try {
      var res = await callWorker('check', {});
      window.__tbt.workerCheckOk = true;
      window.__tbt.device = res && res.ortWeb;
      markStep('check', 'done');
      var stored = loadStoredConditioning();
      if (stored) {
        $('tbtLean').disabled = false;
        $('tbtExport').disabled = false;
        setStatus('Worker + ONNX Runtime Web ' + (res && res.ortWeb) + ' OK.\nCached conditioning found (“' + stored.label + '”) — Load FULL, or Lean reload directly.\nNote: Lean reload still downloads narration sessions if not cached.');
      } else {
        setStatus('Worker + ONNX Runtime Web ' + (res && res.ortWeb) + ' OK.\nPress Load FULL Turbo (~1.58 GB q4f16) to download + build sessions.');
      }
    } catch (e) {
      window.__tbt.error = String(e && e.message || e);
      setStatus('✗ Worker check FAILED:\n' + window.__tbt.error);
      markStep('error');
    }
  })();

  return 'chatterbox-turbo-test injected';
})();
