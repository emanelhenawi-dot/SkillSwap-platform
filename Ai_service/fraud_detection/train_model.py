import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.metrics import (
    accuracy_score, confusion_matrix, f1_score,
    precision_score, recall_score, roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.neighbors import KNeighborsClassifier
from sklearn.preprocessing import StandardScaler

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "fraud_knn.joblib"
METRICS_PATH = BASE_DIR / "metrics.json"
SAMPLES_PATH = BASE_DIR / "samples.json"
DEFAULT_CSV = BASE_DIR.parent / "creditcard.csv"

RANDOM_STATE = 2
TEST_SIZE = 0.20
N_NEIGHBORS = 3


def load_dataset(csv_path):
    csv_path = Path(csv_path)
    if not csv_path.exists():
        raise FileNotFoundError(
            f"Dataset not found: {csv_path}\n"
            "Run:  python -m fraud_detection.download_dataset"
        )
    df = pd.read_csv(csv_path)

    required = {"Class", "Time", "Amount", *[f"V{i}" for i in range(1, 29)]}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Missing columns: {sorted(missing)}")

    print("Original shape:", df.shape)
    df = df.drop_duplicates().copy()
    print("Shape after removing duplicates:", df.shape)

    X = df.drop(columns=["Class", "Time"])
    y = df["Class"].astype(int)
    print("\nClass distribution:")
    print(y.value_counts())
    return X, y


def build_samples(X_test, y_test, per_class=3):
    """A few real test rows (fraud + legitimate) so the admin can try the model with one click."""
    rows = []
    for label in (1, 0):
        subset = X_test[y_test == label]
        picked = subset.sample(n=min(per_class, len(subset)), random_state=RANDOM_STATE)
        for _, row in picked.iterrows():
            rows.append({
                "id": f"{'fraud' if label == 1 else 'legit'}-{len(rows) + 1}",
                "actual_class": int(label),
                "features": {k: float(v) for k, v in row.items()},
            })
    return rows


def train_model(csv_path, weights):
    X, y = load_dataset(csv_path)

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=TEST_SIZE, stratify=y, random_state=RANDOM_STATE
    )

    # Scale Amount only; V1..V28 are already PCA outputs.
    preprocessor = ColumnTransformer(
        transformers=[("amount_scaler", StandardScaler(), ["Amount"])],
        remainder="passthrough",
    )
    X_train_s = preprocessor.fit_transform(X_train)
    X_test_s = preprocessor.transform(X_test)

    model = KNeighborsClassifier(n_neighbors=N_NEIGHBORS, weights=weights)
    model.fit(X_train_s, y_train)

    pred = model.predict(X_test_s)
    proba = model.predict_proba(X_test_s)[:, 1]
    tn, fp, fn, tp = confusion_matrix(y_test, pred, labels=[0, 1]).ravel()

    metrics = {
        "algorithm": "KNeighborsClassifier",
        "n_neighbors": N_NEIGHBORS,
        "weights": weights,
        "train_rows": int(len(X_train)),
        "test_rows": int(len(X_test)),
        "fraud_rows_total": int(y.sum()),
        "accuracy": round(float(accuracy_score(y_test, pred)), 4),
        "precision": round(float(precision_score(y_test, pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_test, pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_test, pred, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_test, proba)), 4),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }

    print("\n========== MODEL EVALUATION ==========")
    for k in ("accuracy", "precision", "recall", "f1", "roc_auc"):
        print(f"{k:>10}: {metrics[k]}")
    print("Confusion matrix:", metrics["confusion_matrix"])

    joblib.dump(
        {"model": model, "preprocessor": preprocessor, "features": list(X.columns)},
        MODEL_PATH, compress=3,
    )
    METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    SAMPLES_PATH.write_text(json.dumps(build_samples(X_test, y_test)), encoding="utf-8")
    print("\nSaved:", MODEL_PATH.name, METRICS_PATH.name, SAMPLES_PATH.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train the SkillSwap fraud lab model.")
    parser.add_argument("--csv", default=str(DEFAULT_CSV), help="Path to creditcard.csv")
    parser.add_argument("--weights", choices=["uniform", "distance"], default="uniform",
                        help="uniform = plain KNN, distance = weighted KNN")
    args = parser.parse_args()
    train_model(args.csv, args.weights)