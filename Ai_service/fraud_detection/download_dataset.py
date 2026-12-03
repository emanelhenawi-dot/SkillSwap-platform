"""Downloads creditcard.csv from Kaggle into Ai_service/."""
import shutil
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")  # must run before kagglehub so the Kaggle keys are visible

import kagglehub  # noqa: E402

TARGET = ROOT / "creditcard.csv"


def main():
    if TARGET.exists():
        print("creditcard.csv already exists:", TARGET)
        return
    folder = Path(kagglehub.dataset_download("mlg-ulb/creditcardfraud"))
    source = next(folder.rglob("creditcard.csv"), None)
    if source is None:
        raise SystemExit(f"creditcard.csv was not found inside {folder}")
    shutil.copyfile(source, TARGET)
    print("Saved dataset to:", TARGET)


if __name__ == "__main__":
    main()