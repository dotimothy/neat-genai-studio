# Vendored from https://huggingface.co/florianvoss/kokoro-sima (runtime/neat_backend.py)
# at revision 6730338c3e3eb1af2d0c0b70f66ec7809c308916, Apache License 2.0.
# See README.md in this directory for how to refresh it and
# THIRD_PARTY_TTS_MODELS.md for attribution.
# Local changes: falls back to the PyTorch noise
# source when the native helper library cannot be loaded.
"""Kokoro MPK execution through public pyneat APIs and MPK tensor contracts."""
from __future__ import annotations

import json
import logging
from pathlib import Path
import tarfile
import time

import ml_dtypes
import numpy as np


def manifest(path):
    with tarfile.open(path, "r|gz") as archive:
        for entry in archive:
            if entry.name.endswith("_mpk.json"):
                return json.load(archive.extractfile(entry))
    raise ValueError("MPK manifest missing")


class MPKModel:
    def __init__(self, path, route="package", output_memory="zero-copy", profile="vocoder"):
        import pyneat as pn
        self.pn = pn
        if route not in ("package", "mla-only") or profile not in ("albert", "vocoder"):
            raise ValueError("Invalid Neat route/profile")
        self.profile = profile
        start = time.perf_counter()
        mpk = manifest(path)
        plugins = {p["name"]: p for p in mpk["plugins"]}
        mla = [p for p in mpk["plugins"] if p["processor"] == "MLA"]
        if len(mla) != 1:
            raise ValueError("Expected exactly one MLA segment")
        self.order = [plugins[p["name"]]["input_nodes"][0]["name"] for p in mla[0]["input_nodes"]]
        unpack = [p for p in mpk["plugins"]
                  if p.get("config_params", {}).get("kernel") == "unpack_transform"]
        if profile == "vocoder" and len(unpack) != 1:
            raise ValueError("Expected the packaged two-spectrum unpack contract")
        self.packed_shapes = None
        if profile == "vocoder":
            unpack_params = unpack[0]["config_params"]["params"]
            self.packed_shapes = unpack_params["tensor_shapes"]
            if unpack_params["tensor_types"] != ["bfloat16", "bfloat16"]:
                raise ValueError("Unexpected packed spectrum types")
        self.logical_shapes = {}
        for p in mpk["plugins"]:
            params = p.get("config_params", {}).get("params", {})
            if params.get("in_dtype") == "float32" and params.get("out_dtype") == "bfloat16":
                self.logical_shapes[p["input_nodes"][0]["name"]] = params["input_shapes"][0]
        options = pn.ModelOptions()
        terminal = pn.InferenceTerminalPolicy()
        terminal.mla_only = route == "mla-only"
        self.route = route
        self.output_memory = output_memory
        options.inference_terminal = terminal
        self.model = pn.Model(str(path), options)
        self.graph = pn.Graph("kokoro_" + profile)
        ingress = pn.InputOptions()
        ingress.payload_type = pn.PayloadType.Tensor
        ingress.format = pn.Format.FP32 if route == "package" else pn.Format.BF16
        self.graph.add(pn.nodes.input("features", ingress))
        self.graph.add(self.model if route == "package" else self.model.inference())
        self.graph.add(pn.nodes.output("spectra"))
        self.run = None
        self.lease = None
        self.load_seconds = time.perf_counter() - start
        self.build_seconds = None
        self.output_contract = None
        if route == "package":
            self.order = [p["name"] for p in mpk["input_nodes"]]

    def tensors(self, feeds):
        result = []
        for name in self.order:
            value = feeds[name]
            # The package's cast input shapes specify NHWC. Use those metadata
            # contracts to validate the host's logical NCHW input before casting.
            hwc = value.transpose(0, 2, 3, 1)
            if list(hwc.shape) != self.logical_shapes[name]:
                raise ValueError(f"{name}: {hwc.shape} != {self.logical_shapes[name]}")
            if self.route == "package":
                words = np.asarray(hwc[0], dtype=np.float32, order="C")
            else:
                words = np.asarray(hwc[0], dtype=ml_dtypes.bfloat16, order="C").view(np.uint16)
            tensor = self.pn.Tensor.from_numpy(words, copy=True, memory=self.pn.TensorMemory.EV74,
                                               layout=self.pn.TensorLayout.HWC)
            if self.route != "package":
                tensor.dtype = self.pn.TensorDType.BFloat16
            result.append(tensor)
        return result

    def build(self, tensors):
        start = time.perf_counter()
        options = self.pn.RunOptions()
        options.output_memory = (self.pn.OutputMemory.ZeroCopy if self.output_memory == "zero-copy"
                                 else self.pn.OutputMemory.Owned)
        options.startup_preflight = False
        options.queue_depth = 2
        self.run = self.graph.build(tensors, options)
        self.build_seconds = time.perf_counter() - start

    def infer(self, tensors):
        self.lease = None
        if self.run is None:
            self.build(tensors)
        output = self.run.run(tensors, 120000)
        if len(output) not in ((1, 2) if self.profile == "vocoder" else (1,)):
            raise ValueError(f"Expected packed or split spectra, got {len(output)} outputs")
        views, holders, words_list, contracts = [], [], [], []
        for tensor in output:
            if tensor.dtype not in (self.pn.TensorDType.BFloat16, self.pn.TensorDType.UInt8,
                                    self.pn.TensorDType.Float32):
                raise ValueError(f"Expected BF16, got {tensor.dtype}")
            holder = self.pn.Sample()
            holder.tensor = tensor
            words = holder.tensor
            if tensor.dtype == self.pn.TensorDType.BFloat16:
                words.dtype = self.pn.TensorDType.UInt16
            view = words.to_numpy(copy=False)
            if tensor.dtype != self.pn.TensorDType.Float32:
                view = view.view(ml_dtypes.bfloat16)
            contracts.append({"shape": list(tensor.shape), "strides_bytes": list(tensor.strides_bytes),
                              "numpy_shape": list(view.shape), "numpy_strides": list(view.strides),
                              "layout": str(tensor.layout)})
            if self.profile == "albert":
                if view.shape == (1, 768, 1, 480):
                    logical = view
                elif view.shape == (1, 1, 480, 768):
                    logical = view.transpose(0, 3, 1, 2)
                elif view.size == 480 * 768 and view.flags.c_contiguous:
                    logical = view.reshape(1, 1, 480, 768).transpose(0, 3, 1, 2)
                else:
                    raise ValueError(f"Unexpected ALBERT storage: {view.shape}, {view.strides}")
                views.append(logical)
                holders.append(holder)
                words_list.append(words)
                continue
            if len(output) == 1:
                # MLA-only stops before the EV74 unpack. Split the packed
                # backing store into leased views using the MPK's exact shapes.
                expected = sum(int(np.prod(shape)) for shape in self.packed_shapes)
                if view.size != expected or not view.flags.c_contiguous:
                    raise ValueError(f"Unexpected packed spectra storage: {view.shape}, {view.strides}")
                flat = view.reshape(-1)
                offset = 0
                for shape in self.packed_shapes:
                    size = int(np.prod(shape))
                    logical = flat[offset:offset + size].reshape(shape)[..., :11].transpose(0, 3, 1, 2)
                    views.append(logical)
                    offset += size
                holders.append(holder)
                words_list.append(words)
                continue
            # Some Neat versions expose logical NCHW with physical HWC16 strides.
            if view.shape == (1, 11, 1, 57601):
                logical = view
            elif view.shape == (1, 16, 1, 57601):
                logical = view[:, :11]
            elif view.shape == (1, 1, 57601, 11):
                logical = view.transpose(0, 3, 1, 2)
            elif view.shape == (1, 1, 57601, 16):
                logical = view[..., :11].transpose(0, 3, 1, 2)
            elif view.size == 57601 * 16:
                logical = view.reshape(1, 1, 57601, 16)[..., :11].transpose(0, 3, 1, 2)
            else:
                raise ValueError(f"Unexpected spectra shape {view.shape}, strides {view.strides}")
            views.append(logical)
            holders.append(holder)
            words_list.append(words)
        self.output_contract = contracts
        self.lease = (output, holders, words_list, views)
        return views

    def predict(self, feeds):
        return [np.asarray(value, dtype=np.float32) for value in self.infer(self.tensors(feeds))]

    def close(self):
        self.lease = None
        if self.run is not None:
            self.run.close()
            self.run = None


class Vocoder(MPKModel):
    pass


class Albert(MPKModel):
    def __init__(self, path, route="package", output_memory="zero-copy"):
        super().__init__(path, route, output_memory, profile="albert")


from .pipeline import CPUBackend
from .cpu_optimizations import CPUHelpers


class ModalixBackend(CPUBackend):
    """Compiled ALBERT/vocoder with the optimized CPU ONNX and DSP stages."""
    compiled_MLA_execution = True

    def __init__(self, root, threads=16):
        super().__init__(root, threads)
        self.options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.options.add_session_config_entry("session.inter_op.allow_spinning", "0")
        noise_library = self.root / "compiled/libkokoro_cpu.so"
        try:
            self.cpu_helpers = CPUHelpers(self.root, noise_library=noise_library, noise_threads=threads)
        except OSError as error:
            # The helper only speeds up the noise source; PyTorch draws the same samples.
            logging.warning("Kokoro native noise helper unavailable (%s); using PyTorch", error)
            self.cpu_helpers = CPUHelpers(self.root)
        self.istft_block = 4096
        self.timings = {}
        self.albert = None
        self.vocoder = None
        try:
            self.albert = Albert(self.root / "compiled/kokoro_albert_s480_l12_mpk.tar.gz", "mla-only")
            self.vocoder = Vocoder(self.root / "compiled/kokoro_decoder_t480_bf16_mpk.tar.gz", "package")
        except BaseException:
            self.close()
            raise

    def add_timing(self, name, seconds):
        self.timings[name] = self.timings.get(name, 0.0) + seconds

    def run(self, stage, feeds):
        start = time.perf_counter()
        result = super().run(stage, feeds)
        self.add_timing(stage, time.perf_counter() - start)
        return result

    def run_albert(self, feeds):
        if self.albert is None:
            raise RuntimeError("ALBERT is closed")
        start = time.perf_counter()
        result = self.albert.predict(feeds)
        self.add_timing("albert_mla", time.perf_counter() - start)
        return result

    def run_vocoder(self, feeds):
        start = time.perf_counter()
        result = self.vocoder.predict(feeds)
        self.add_timing("vocoder_mla", time.perf_counter() - start)
        return result

    def run_affine(self, style):
        return self.cpu_helpers.affine(self, style)

    def close(self):
        if self.albert is not None:
            self.albert.close()
        if self.vocoder is not None:
            self.vocoder.close()
        self.sessions.clear()
