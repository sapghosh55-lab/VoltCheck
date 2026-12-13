"""Machine learning dataset generation, training, and SHAP inference module."""

from typing import Any

from app.ml.dataset_builder import (
    FEATURE_COLUMNS,
    NasaCalibrationProfile,
    generate_synthetic_ev_dataset,
    load_nasa_pcoe_calibration,
)
from app.ml.predictor import BatteryHealthPredictor, evaluate_battery, get_predictor

__all__ = [
    "BatteryHealthPredictor",
    "FEATURE_COLUMNS",
    "NasaCalibrationProfile",
    "evaluate_battery",
    "generate_synthetic_ev_dataset",
    "get_predictor",
    "load_nasa_pcoe_calibration",
    "train_soh_pipeline",
]


def __getattr__(name: str) -> Any:
    """Lazily expose `train_soh_pipeline` so `python -m app.ml.train` emits no runpy warning."""
    if name == "train_soh_pipeline":
        from app.ml.train import train_soh_pipeline

        return train_soh_pipeline
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
