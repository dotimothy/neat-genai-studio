# Vendored from https://huggingface.co/florianvoss/kokoro-sima (runtime/streaming_istft.py)
# at revision 6730338c3e3eb1af2d0c0b70f66ec7809c308916, Apache License 2.0.
# See README.md in this directory for how to refresh it and
# THIRD_PARTY_TTS_MODELS.md for attribution.
# Local changes: none.
"""Bounded-buffer CPU iSTFT for Kokoro's centered n_fft=20, hop=5 output.

Consumes consecutive magnitude/phase chunks. The caller supplies the valid
frame count (known from predicted durations), so center padding is removed only
at the actual utterance boundaries. This does not remove decoder AdaIN barriers.
"""

from collections.abc import Iterable, Iterator

import torch
from torch.nn import functional as F


def streaming_istft(
    chunks: Iterable[tuple[torch.Tensor, torch.Tensor]], *, total_frames: int
) -> Iterator[torch.Tensor]:
    """Yield [batch, samples] chunks; retain 15 samples of overlap between calls.

    Inputs are real FP32 [batch, 11, frames] magnitudes and phases in radians,
    matching TorchSTFT.inverse in the original Kokoro checkpoint. Spectral
    chunks must be contiguous, without duplicated halo frames.
    """
    if total_frames < 2:
        raise ValueError("At least two spectral frames are required")
    n_fft, hop, center = 20, 5, 10
    seen, sample_offset = 0, 0
    tail = envelope_tail = window = None
    valid_end = (total_frames - 1) * hop + center
    batch = None
    for magnitude, phase in chunks:
        if magnitude.ndim != 3 or magnitude.shape[1] != 11 or magnitude.shape[-1] == 0:
            raise ValueError("Expected nonempty [batch, 11, frames] spectra")
        if magnitude.shape != phase.shape or magnitude.dtype != torch.float32 or phase.dtype != torch.float32:
            raise ValueError("Magnitude and phase must have matching FP32 shapes")
        if phase.device != magnitude.device:
            raise ValueError("Magnitude and phase must use the same device")
        count = magnitude.shape[-1]
        if seen + count > total_frames:
            raise ValueError("Received more frames than total_frames")
        if window is None:
            batch = magnitude.shape[0]
            window = torch.hann_window(n_fft, device=magnitude.device, dtype=magnitude.dtype)
            tail = magnitude.new_zeros(batch, n_fft - hop)
            envelope_tail = magnitude.new_zeros(1, n_fft - hop)
        elif magnitude.shape[0] != batch or magnitude.device != window.device:
            raise ValueError("Batch size and device must stay fixed across chunks")
        spectrum = torch.polar(magnitude, phase)
        frames = torch.fft.irfft(spectrum, n=n_fft, dim=1) * window[None, :, None]
        width = (count - 1) * hop + n_fft
        signal = F.fold(frames, (1, width), (1, n_fft), stride=(1, hop)).reshape(batch, width)
        envelope = F.fold(
            window.square()[None, :, None].expand(1, n_fft, count),
            (1, width), (1, n_fft), stride=(1, hop),
        ).reshape(1, width)
        signal[:, :n_fft - hop] += tail
        envelope[:, :n_fft - hop] += envelope_tail
        ready = count * hop
        a = max(0, center - sample_offset)
        b = min(ready, valid_end - sample_offset)
        if a < b:
            yield signal[:, a:b] / envelope[:, a:b]
        # clone: retaining views would keep the entire preceding block alive.
        tail = signal[:, ready:].clone()
        envelope_tail = envelope[:, ready:].clone()
        seen += count
        sample_offset += ready
    if seen != total_frames:
        raise ValueError(f"Expected {total_frames} frames, received {seen}")
    a = max(0, center - sample_offset)
    b = min(n_fft - hop, valid_end - sample_offset)
    if a < b:
        yield tail[:, a:b] / envelope_tail[:, a:b]
