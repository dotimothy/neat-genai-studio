# Vendored from https://huggingface.co/florianvoss/kokoro-sima (runtime/pipeline.py)
# at revision 6730338c3e3eb1af2d0c0b70f66ec7809c308916, Apache License 2.0.
# See README.md in this directory for how to refresh it and
# THIRD_PARTY_TTS_MODELS.md for attribution.
# Local changes: the models directory is always
# supplied by the caller; an over-long sentence raises SentenceTooLong.
"""Kokoro CPU stages and synthesis orchestration for the Modalix runtime."""

import json
import math
from pathlib import Path
import time

import numpy as np
import onnxruntime as ort
import torch
from .streaming_istft import streaming_istft
from .albert_inputs import prepare_inputs as prepare_albert_inputs, unpack_output as unpack_albert_output
from .errors import SentenceTooLong


class CPUBackend:
    """Replace run_albert and run_vocoder for Modalix execution."""

    def __init__(self, root, threads=16):
        self.root, self.sessions = Path(root), {}
        self.frontend = "MLA ALBERT S480"
        self.text_capacity = 480
        self.albert_embeddings = None
        self.frontend_timings = {}
        self.options = ort.SessionOptions()
        self.options.intra_op_num_threads = threads
        self.options.inter_op_num_threads = 1
        self.options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

    def run(self, stage, feeds):
        if stage not in self.sessions:
            path = self.root / "onnx" / (stage + ".onnx")
            self.sessions[stage] = ort.InferenceSession(str(path), self.options,
                                                       providers=["CPUExecutionProvider"])
        return self.sessions[stage].run(None, {k: np.ascontiguousarray(v) for k, v in feeds.items()})

    def run_vocoder(self, feeds):
        raise NotImplementedError("The compiled Neat vocoder is required")

    def run_albert(self, feeds):
        """Logical FP32 NCHW inputs/outputs; runtime adapters own MPK conversion."""
        raise NotImplementedError("The compiled Neat ALBERT is required")

    def run_affine(self, style):
        return self.run("host_affine", {"style": style[:, :128]})[0]

    def run_text_frontend(self, input_ids, style):
        started = time.monotonic()
        if self.albert_embeddings is None:
            with np.load(self.root / "cpu_albert_embeddings.npz", allow_pickle=False) as arrays:
                self.albert_embeddings = {name: arrays[name].copy() for name in ("word", "position", "type")}
        feeds = prepare_albert_inputs(input_ids[0], self.albert_embeddings, capacity=self.text_capacity)
        embedded = time.monotonic()
        padded_hidden = self.run_albert(feeds)[0]
        if padded_hidden.shape != (1, 768, 1, self.text_capacity) or padded_hidden.dtype != np.float32:
            raise ValueError("run_albert must return logical FP32 hidden_states [1,768,1,480]; convert MPK buffers in the adapter")
        hidden = unpack_albert_output(padded_hidden, input_ids.shape[1])
        encoded = time.monotonic()
        outputs = self.run("text_frontend_after_albert", {
            "hidden_states": hidden, "input_ids": input_ids, "style": style})
        self.frontend_timings = {"embedding_lookup_seconds": embedded - started,
                                 "albert_seconds": encoded - embedded,
                                 "cpu_remainder_seconds": time.monotonic() - encoded}
        return outputs


def make_mask(maximum, valid):
    if not 0 < valid <= maximum:
        raise ValueError(f"Invalid width {valid}; maximum is {maximum}")
    binary = np.zeros((1, 1, 1, maximum), dtype=np.float32)
    binary[..., :valid] = 1
    fraction = valid / maximum
    return np.concatenate([binary, binary / np.float32(fraction),
                           binary / np.float32(math.sqrt(fraction)),
                           binary * np.float32(math.sqrt(fraction))], axis=1)


def pad(value, width):
    if value.shape[-1] > width:
        raise ValueError(f"Input length {value.shape[-1]} exceeds capacity {width}")
    return np.pad(value, [(0, 0)] * (value.ndim - 1) + [(0, width - value.shape[-1])])


def harmonic_features(f0, backend, seed):
    return backend.cpu_helpers.harmonic_features(f0, backend, seed)


def prepare(backend, input_ids, style, speed=1.0, seed=1234):
    if input_ids.ndim != 2 or input_ids.shape[0] != 1 or not 2 <= input_ids.shape[1] <= backend.text_capacity:
        raise ValueError(f"Expected batch one and 2..{backend.text_capacity} tokens including boundary tokens")
    started = time.monotonic()
    duration, features, text = backend.run_text_frontend(input_ids, style)
    duration = np.maximum(np.rint(duration / np.float32(speed)), 1).astype(np.int64)
    frames = int(duration.sum())
    if frames > 480:
        raise SentenceTooLong(f"Predicted {frames / 40:.2f}s ({frames} frames), exceeding the 12s profile; split the text into shorter clauses. Audio is never truncated.")
    indices = np.repeat(np.arange(input_ids.shape[1]), duration.flatten())
    f0, noise = backend.run("prosody", {"expanded_features": features[:, :, indices],
                                       "style": style[:, 128:]})
    parameters = backend.run_affine(style)
    harmonic = harmonic_features(f0, backend, seed)
    feeds = {"asr": pad(text[:, :, indices], 480)[:, :, None, :],
             "f0_curve": pad(f0, 960)[:, None, None, :],
             "noise": pad(noise, 960)[:, None, None, :],
             "adain_parameters": parameters,
             "harmonic_features": pad(harmonic, 57601)[:, :, None, :],
             "mask_t_bundle": make_mask(480, frames),
             "mask_2t_bundle": make_mask(960, 2 * frames),
             "mask_20t_bundle": make_mask(9600, 20 * frames),
             "mask_120t1_bundle": make_mask(57601, 120 * frames + 1)}
    if not all(np.isfinite(value).all() for value in feeds.values()):
        raise ValueError("Nonfinite decoder input")
    return feeds, {"frames": frames, "audio_seconds": frames / 40,
                   "durations": duration.flatten().tolist(),
                   "text_frontend": backend.frontend,
                   "text_frontend_stage_seconds": dict(backend.frontend_timings),
                   "frontend_host_seconds": time.monotonic() - started}


def synthesize(backend, input_ids, style, speed=1.0, seed=1234, *, on_audio_chunk=None):
    request_started = time.monotonic()
    feeds, report = prepare(backend, input_ids, style, speed, seed)
    started = time.monotonic()
    magnitude, phase = backend.run_vocoder(feeds)
    report["vocoder_onnx_host_seconds"] = time.monotonic() - started
    count = 120 * report["frames"] + 1
    magnitude, phase = [torch.from_numpy(x).squeeze(2)[..., :count] for x in (magnitude, phase)]
    def spectra_chunks():
        position, block = 0, 64
        while position < count:
            yield magnitude[..., position:position + block], phase[..., position:position + block]
            position += block
            block = backend.istft_block
    started = time.monotonic()
    chunks = []
    for chunk in streaming_istft(spectra_chunks(), total_frames=count):
        if not chunks:
            report["time_to_first_pcm_seconds"] = time.monotonic() - request_started
        if on_audio_chunk is not None:
            on_audio_chunk(chunk.squeeze(0).numpy())
        chunks.append(chunk)
    audio = torch.cat(chunks, dim=-1).squeeze(0).numpy()
    report["istft_host_seconds"] = time.monotonic() - started
    report["synthesis_host_seconds"] = time.monotonic() - request_started
    if audio.shape != (600 * report["frames"],) or not np.isfinite(audio).all():
        raise ValueError("Invalid synthesized waveform")
    report.update(samples=len(audio), sample_rate=24000, peak=float(np.max(np.abs(audio))),
                  backend=("Neat compiled BF16 MLA + CPU ONNX/DSP" if getattr(backend, "compiled_MLA_execution", False)
                           else "All learned components: ONNX Runtime CPU FP32; host DSP: PyTorch"),
                  compiled_MLA_execution=getattr(backend, "compiled_MLA_execution", False))
    return audio, report
