"""linearml_core — shared foundation for the LinearBits ML hub.

Every service in the hub (pad helpers, resume parsing, news, voice, the ERP
service in ``linear-erp/ml``, plus ad-hoc notebook work) builds on the same
primitives exposed here:

- :mod:`linearml_core.config` — env-driven settings (``LINEAR_ML_*``, ``DATABASE_URL``).
- :mod:`linearml_core.registry` — versioned filesystem artifact store.
- :mod:`linearml_core.evaluation` — time-split, metrics, calibration, baseline rule.
- :mod:`linearml_core.serving` — uniform ``/healthz`` and ``/readyz`` routes.
- :mod:`linearml_core.tracking` — best-effort MLflow experiment tracking + model catalog.
- :mod:`linearml_core.monitoring` — Evidently data-drift (with a numpy fallback).
- :mod:`linearml_core.hpo` — Optuna study helpers with optional MLflow logging.
- :mod:`linearml_core.model_zoo` — CPU-first classical variations.
- :mod:`linearml_core.embeddings` — embedding space IDs and a SentenceTransformer cache.
- :mod:`linearml_core.model_policy` — revision/license gates for remote weights.

Optional frameworks (scikit-learn, sentence-transformers, MLflow, Evidently,
Optuna) are imported lazily inside functions so importing the core stays cheap
for CLIs, tests, and lightweight callers.
"""

__version__ = "0.1.0"
