from fastapi import FastAPI
import sys
import os

# Add the backend directory to sys.path so we can import main
# Assuming this file is in /api/index.py and backend is in /backend
current_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.join(os.path.dirname(current_dir), "backend")
sys.path.append(backend_dir)

_import_error = None
_import_trace = None
_imported_app = None

try:
    from main import app as _imported_app
except Exception as e:
    import traceback
    _import_error = str(e)
    _import_trace = traceback.format_exc()

# Top-level `app` assignment required by Vercel's Python runtime AST check
app = _imported_app if _imported_app is not None else FastAPI()

if _imported_app is None:
    @app.api_route("/{path_name:path}", methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"])
    async def catch_all(path_name: str):
        return {
            "status": "IMPORT_ERROR",
            "error": "Failed to import backend",
            "detail": _import_error,
            "trace": _import_trace,
            "sys_path": sys.path,
            "cwd": os.getcwd(),
            "dir_contents": os.listdir(os.getcwd()) if os.path.exists(os.getcwd()) else "CWD not accessible"
        }
