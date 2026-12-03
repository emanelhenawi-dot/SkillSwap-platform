import json
import os
from pathlib import Path
from typing import Dict, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from .predict import FraudDetector

BASE_DIR = Path(__file__).resolve().parent
METRICS_PATH = BASE_DIR / "metrics.json"
SAMPLES_PATH = BASE_DIR / "samples.json"

router = APIRouter(prefix="/fraud-lab", tags=["Fraud Detection"])

_detector = None


class FraudPredictionRequest(BaseModel):
    transaction: Dict[str, float] = Field(..., description="Credit-card dataset features")


def check_api_key(key: Optional[str]) -> None:
    expected = os.getenv("PLATFORM_KEY", "")
    if not expected or key != expected:
        raise HTTPException(status_code=401, detail="Invalid API key")


def get_detector() -> FraudDetector:
    global _detector
    if _detector is None:
        try:
            _detector = FraudDetector()
        except FileNotFoundError:
            raise HTTPException(status_code=503, detail="Fraud model is not trained yet.")
    return _detector


def read_json(path: Path):
    if not path.exists():
        raise HTTPException(status_code=503, detail="Fraud model is not trained yet.")
    return json.loads(path.read_text(encoding="utf-8"))


@router.get("/health")
def fraud_health(x_api_key: Optional[str] = Header(default=None)):
    check_api_key(x_api_key)
    return {"status": "available", "trained": (BASE_DIR / "fraud_knn.joblib").exists()}


@router.get("/metrics")
def fraud_metrics(x_api_key: Optional[str] = Header(default=None)):
    check_api_key(x_api_key)
    return {"success": True, "data": read_json(METRICS_PATH)}


@router.get("/samples")
def fraud_samples(x_api_key: Optional[str] = Header(default=None)):
    check_api_key(x_api_key)
    return {"success": True, "data": read_json(SAMPLES_PATH)}


@router.post("/predict")
def fraud_predict(body: FraudPredictionRequest, x_api_key: Optional[str] = Header(default=None)):
    check_api_key(x_api_key)
    detector = get_detector()
    try:
        return {"success": True, "data": detector.predict(body.transaction)}
    except (ValueError, TypeError):
        raise HTTPException(status_code=422, detail="Invalid transaction data.")