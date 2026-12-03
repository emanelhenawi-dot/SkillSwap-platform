import math
from pathlib import Path

import joblib
import pandas as pd

MODEL_PATH = Path(__file__).resolve().parent / "fraud_knn.joblib"


class FraudDetector:
    def __init__(self):
        if not MODEL_PATH.exists():
            raise FileNotFoundError("Fraud model is not trained yet.")
        artifact = joblib.load(MODEL_PATH)
        self.model = artifact["model"]
        self.preprocessor = artifact["preprocessor"]
        self.features = artifact["features"]

    def predict(self, transaction):
        if not isinstance(transaction, dict):
            raise ValueError("Transaction must be a dictionary.")
        if set(transaction) != set(self.features):
            raise ValueError("Invalid transaction features.")

        row = {f: float(transaction[f]) for f in self.features}
        if not all(math.isfinite(v) for v in row.values()):
            raise ValueError("Transaction contains non-finite values.")

        values = pd.DataFrame([row], columns=self.features)
        scaled = self.preprocessor.transform(values)
        prediction = int(self.model.predict(scaled)[0])
        probability = float(self.model.predict_proba(scaled)[0][1])

        return {
            "prediction": prediction,
            "status": "fraud" if prediction == 1 else "legitimate",
            "fraud_probability": round(probability, 4),
        }