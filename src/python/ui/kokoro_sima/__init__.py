"""Kokoro v1.0 runtime for SiMa Modalix (vendored; see README.md)."""
import os

# As upstream: before numpy or torch start their thread pools.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
