"""Internal readiness check. Excel imports and database writes stay CLI-only."""
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

from label_etl import classify_label_parity


async def health(request):
    # Synthetic parser check, no user files or credentials required.
    ok = classify_label_parity("ATLL", "not ready")[0] == "P"
    return JSONResponse({"ok": ok}, status_code=200 if ok else 503)


app = Starlette(routes=[Route("/healthz", health, methods=["GET"])])
