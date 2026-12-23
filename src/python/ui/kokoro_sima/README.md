# Kokoro v1.0 runtime (vendored)

The Studio's Kokoro text-to-speech engine: ALBERT and the vocoder run on the MLA
in BF16, the phonemizer and the remaining stages on the CPU. Vendored from
<https://huggingface.co/florianvoss/kokoro-sima> at revision
`6730338c3e3eb1af2d0c0b70f66ec7809c308916` (Apache License 2.0; `LICENSE` and
`NOTICE` are upstream's).

- Unchanged: `albert_inputs.py`, `cpu_optimizations.py`, `streaming_istft.py`,
  `text.py`.
- Small local changes, listed in each header: `pipeline.py`, `neat_backend.py`.
- Reduced to what the worker needs: `engine.py`.
- Written here: `errors.py`, `__init__.py`, `model_assets.json`.

Upstream's `serve.py`, `synthesize.py`, web page and request validation are left
out; the Studio has its own speech API and UI. The source of the prebuilt
`libkokoro_cpu.so` (an optional faster noise source) is upstream, under
`runtime/native/`.

It runs only inside `kokoro_worker.py`, in the `.venv-kokoro` environment that
`INSTALL_KOKORO=1 ./setup.sh` builds. The Studio UI process never imports it.
`model_assets.json` pins the model repository, its revision and the SHA-256 of
every model file; `setup.sh` downloads and verifies against it.

## Refreshing from upstream

1. Pick the upstream revision and review its diff against the vendored copy.
2. Copy the files, keep the headers, re-apply the local changes, and update the
   revision in the headers, here and in `THIRD_PARTY_TTS_MODELS.md`.
3. Update the revision and checksums in `model_assets.json`, and the pins in
   `src/python/requirements-kokoro.txt`.
4. Run the unit suite, then speak a sentence in each language on a DevKit.
