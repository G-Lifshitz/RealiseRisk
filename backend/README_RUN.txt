# backend/README_RUN.txt
Run (Python 3.11):

1) Create venv and install deps:
   python -m venv .venv
   . .venv/bin/activate
   pip install -r backend/requirements.txt

2) Set env for OpenAI-compatible endpoint:
   export OPENAI_API_KEY=""
   export OPENAI_BASE_URL="https://api.openai.com"
   export OPENAI_MODEL="gpt-4o-mini"
   export SERPAPI_KEY=""         

3) Start server:
   uvicorn backend.app:app --reload --host 0.0.0.0 --port 8000

4) Test:
   python backend/tests/sample_requests.py --mode text --base http://127.0.0.1:8000

OCR install notes (system dependency):
- macOS: brew install tesseract
- Debian/Ubuntu: sudo apt-get update && sudo apt-get install -y tesseract-ocr
- For Spanish OCR: sudo apt-get install -y tesseract-ocr-spa
"""
