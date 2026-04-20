import os
import threading
import time
from typing import Optional, Tuple

import py2neo
from py2neo import Graph

_GRAPH: Optional[Graph] = None
_LOCK = threading.RLock()
_LAST_REFRESH_AT: Optional[float] = None
_LAST_ERROR: Optional[str] = None


def _normalize_neo4j_uri(uri: str) -> str:
    if uri.startswith("neo4j+ssc://"):
        return "bolt+ssc://" + uri[len("neo4j+ssc://") :]
    if uri.startswith("neo4j+s://"):
        return "bolt+s://" + uri[len("neo4j+s://") :]
    if uri.startswith("neo4j://"):
        return "bolt://" + uri[len("neo4j://") :]
    return uri


def _new_graph() -> Graph:
    # Prefer LOCAL_NEO4J_* so runtime reads from local English graph by default.
    # Fallback to legacy NEO4J_* for backward compatibility.
    uri = (
        os.getenv("LOCAL_NEO4J_URI") or os.getenv("NEO4J_URI") or "bolt://neo4j:7687"
    ).strip()
    normalized_uri = _normalize_neo4j_uri(uri)
    if normalized_uri != uri:
        # py2neo reads module-level NEO4J_URI during ConnectionProfile init;
        # updating only os.environ is not sufficient.
        os.environ["NEO4J_URI"] = normalized_uri
        try:
            py2neo.NEO4J_URI = normalized_uri
        except Exception:
            pass
        uri = normalized_uri
    user = (os.getenv("LOCAL_NEO4J_USER") or os.getenv("NEO4J_USER") or "neo4j").strip()
    # Never provide a default password in code to avoid leaking credentials.
    password = os.getenv("LOCAL_NEO4J_PASSWORD") or os.getenv("NEO4J_PASSWORD", "")
    return Graph(uri, auth=(user, password))


def get_graph() -> Graph:
    global _GRAPH, _LAST_REFRESH_AT
    if _GRAPH is None:
        with _LOCK:
            if _GRAPH is None:
                _GRAPH = _new_graph()
                _LAST_REFRESH_AT = time.time()
    return _GRAPH


def refresh_graph(reason: str = "") -> None:
    """Force re-create the underlying Graph connection."""
    global _GRAPH, _LAST_REFRESH_AT
    with _LOCK:
        _GRAPH = _new_graph()
        _LAST_REFRESH_AT = time.time()


def neo4j_ping() -> Tuple[bool, Optional[str]]:
    """Run a lightweight ping against Neo4j.

    Returns (ok, error_message).
    """
    global _LAST_ERROR
    try:
        g = get_graph()
        data = g.run("RETURN 1 AS n").data()
        ok = bool(data and data[0].get("n") == 1)
        if ok:
            _LAST_ERROR = None
            return True, None
        _LAST_ERROR = "Ping returned unexpected result"
        return False, _LAST_ERROR
    except Exception as e:
        _LAST_ERROR = str(e)
        return False, _LAST_ERROR


def get_diagnostics() -> dict:
    return {
        "last_refresh_at": _LAST_REFRESH_AT,
        "last_error": _LAST_ERROR,
    }


def start_keepalive(interval_seconds: int = 300) -> None:
    """Start a background thread to keep the connection warm and auto-recover.

    - Pings periodically; if it fails, re-creates the Graph and retries later.
    """

    def _loop():
        global _LAST_ERROR
        while True:
            try:
                ok, _ = neo4j_ping()
                if not ok:
                    # Attempt refresh and retry shortly afterwards.
                    try:
                        refresh_graph("keepalive")
                    except Exception as e:
                        _LAST_ERROR = str(e)
                    time.sleep(min(60, max(1, interval_seconds // 5)))
                else:
                    time.sleep(max(5, interval_seconds))
            except Exception as e:
                _LAST_ERROR = str(e)
                time.sleep(min(60, max(1, interval_seconds // 5)))

    # Only start one keepalive thread
    attr = "_KEEPALIVE_STARTED"
    if getattr(start_keepalive, attr, False):
        return
    setattr(start_keepalive, attr, True)

    t = threading.Thread(target=_loop, name="neo4j-keepalive", daemon=True)
    t.start()
