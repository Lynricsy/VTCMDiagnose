# pyright: reportMissingImports=false, reportMissingModuleSource=false, reportAttributeAccessIssue=false, reportOptionalSubscript=false, reportOptionalMemberAccess=false, reportArgumentType=false

from flask import Flask, request, jsonify
from graph_echart import draw_network_graph
from pyecharts.globals import ThemeType
from multi_algorithm import DiagnosticSystem
from system import (
    query_knowledge_base,
    system_main,
    extract_and_normalize_symptoms,
    warmup_symptom_kb,
)
from flask_cors import CORS
from flask import Response
import uuid
import threading
import os
import logging
import re
from typing import Any, Dict, Optional, Set
from db import get_graph, neo4j_ping, refresh_graph, start_keepalive, get_diagnostics


"""
Neo4j connection is managed centrally in db.py to avoid leaking drivers
and to enable keepalive + auto-reconnect after network hiccups.
"""
# Use get_graph() at call sites to always pick up refreshed connections

logger = logging.getLogger(__name__)
_CJK_PATTERN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")


def _contains_cjk(text: str) -> bool:
    return bool(_CJK_PATTERN.search(text or ""))


def _is_string_list(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def _validate_english_list(name: str, values: Any) -> Optional[str]:
    if not _is_string_list(values):
        return f"{name} must be a list of strings"
    for item in values:
        if not item.strip():
            return f"{name} contains empty symptom"
        if _contains_cjk(item):
            return f"{name} must contain English symptom keys only"
    return None


def _build_next_question(next_symptoms: Set[str]) -> str:
    sorted_symptoms = sorted(next_symptoms)
    if not sorted_symptoms:
        return "Do you have any additional symptoms?"
    return f"Do you have any of these symptoms: {', '.join(sorted_symptoms)}?"


def _safe_numeric(value: Any, default: float) -> float:
    try:
        return float(value)
    except Exception:
        return float(default)


def _classify_graph_node(node: Any) -> int:
    labels = {str(label) for label in list(getattr(node, "labels", []))}
    if "Symptom" in labels:
        return 0
    if "TCMPattern" in labels:
        return 1
    return 2


app = Flask(__name__)
# Allow any origin and handle credentials; add robust headers for all routes
CORS(app, resources={r"/*": {"origins": "*"}}, supports_credentials=True)


# Universal CORS headers (covers JSON and HTML responses)
@app.after_request
def add_cors_headers(response):
    try:
        origin = request.headers.get("Origin")
        if origin:
            # Reflect the request origin when credentials are allowed
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
        else:
            response.headers["Access-Control-Allow-Origin"] = "*"

        response.headers["Access-Control-Allow-Methods"] = (
            "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        )
        response.headers["Access-Control-Allow-Headers"] = request.headers.get(
            "Access-Control-Request-Headers",
            "Authorization, Content-Type, X-Requested-With",
        )
        response.headers["Access-Control-Expose-Headers"] = (
            "Content-Disposition, Content-Type"
        )
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Access-Control-Max-Age"] = "86400"
    except Exception:
        # Fail open on CORS header decoration
        pass
    return response


# Fast path for CORS preflight
@app.before_request
def handle_preflight():
    if request.method == "OPTIONS":
        resp = app.make_response("")
        return add_cors_headers(resp)


# Start background keepalive (configurable via env)
try:
    keepalive_sec = int(os.getenv("NEO4J_KEEPALIVE_SEC", "300"))
except ValueError:
    keepalive_sec = 300
start_keepalive(keepalive_sec)

try:
    warmup_symptom_kb(get_graph())
except Exception as e:
    logger.warning("Symptom KB warmup failed: %s", e)


def run_extract_task(task_id: str, patient_description: str) -> None:
    try:
        symptom_list = extract_and_normalize_symptoms(
            patient_description, graph=get_graph()
        )
        tasks[task_id]["status"] = "finished"
        tasks[task_id]["result"] = {"symptom_list": symptom_list}
    except Exception as e:
        logger.exception("Extract task failed task_id=%s", task_id)
        tasks[task_id]["status"] = "error"
        tasks[task_id]["result"] = {"error": str(e)}


@app.route("/extract", methods=["GET", "POST"])
def extract():
    # Support both GET (legacy / direct) and POST (async mode)
    if request.method == "POST" and request.is_json:
        payload = request.get_json(silent=True) or {}
        patient_description = payload.get("patient_description")
    else:
        patient_description = request.args.get("patient_description")
        if patient_description is None and request.is_json:
            payload = request.get_json(silent=True) or {}
            patient_description = payload.get("patient_description")

    if not isinstance(patient_description, str) or not patient_description.strip():
        return jsonify({"error": "Missing patient_description parameter"}), 400
    if _contains_cjk(patient_description):
        return (
            jsonify(
                {
                    "error": (
                        "patient_description must be English text; "
                        "Chinese input is not supported in native-English mode"
                    )
                }
            ),
            400,
        )

    # Async mode: POST requests return a task_id for polling
    if request.method == "POST":
        task_id = str(uuid.uuid4())
        tasks[task_id] = {"status": "pending", "result": None}

        thread = threading.Thread(
            target=run_extract_task,
            args=(task_id, patient_description.strip()),
            daemon=True,
        )
        thread.start()

        return jsonify({"task_id": task_id, "status": "pending"}), 202

    # Sync mode: GET requests for backward compatibility
    try:
        symptom_list = extract_and_normalize_symptoms(
            patient_description, graph=get_graph()
        )
        return jsonify(symptom_list)
    except Exception as e:
        logger.exception("/extract failed")
        return jsonify({"error": str(e)}), 500


# Global task storage
tasks = {}


def run_symptom_task(
    task_id, current_symptoms, denied_symptoms, user_input, last_question
):
    try:
        disease_symptoms: Dict[str, Set[str]] = {}
        graph = get_graph()

        # ========== First consultation round ==========
        if not last_question:
            disease_symptoms, initial_symptoms = system_main(user_input)
            current_symptoms.update(initial_symptoms)

        # ========== Second round onwards ==========
        else:
            extracted_symptoms = set(
                extract_and_normalize_symptoms(user_input, graph=graph)
            )
            current_symptoms.update(extracted_symptoms)

            # Symptoms asked previously but not mentioned in latest input are considered denied.
            last_denied_symptoms = last_question - extracted_symptoms
            denied_symptoms.update(last_denied_symptoms)

            # Query candidate syndromes (reuse global Graph to avoid connection leak)
            disease_symptoms_raw = query_knowledge_base(current_symptoms, graph)
            disease_symptoms = {
                key: set(values) for key, values in disease_symptoms_raw.items()
            }

        # ========== Diagnostic system ==========
        system = DiagnosticSystem(disease_symptoms)

        # Calculate next round of questions
        next_symptoms = system.calculate_next_n_symptoms(
            current_symptoms=current_symptoms,
            n=5,
            method="greedy",
            denied_symptoms=denied_symptoms,
        )
        next_question = _build_next_question(next_symptoms)

        scores = system.get_disease_match_scores(current_symptoms)

        # Store results
        tasks[task_id]["status"] = "finished"
        tasks[task_id]["result"] = {
            "next_symptoms": sorted(next_symptoms),
            "next_question": next_question,
            "current_symptoms": sorted(current_symptoms),
            "denied_symptoms": sorted(denied_symptoms),
            "scores": scores,
        }
    except Exception as e:
        logger.exception("Symptom task failed task_id=%s", task_id)
        tasks[task_id]["status"] = "error"
        tasks[task_id]["result"] = {"error": str(e)}


@app.route("/submit_symptoms", methods=["POST"])
def submit_symptoms():
    if not request.is_json:
        return jsonify({"error": "Request must use application/json"}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    current_symptoms_raw = data.get("current_symptoms", [])
    denied_symptoms_raw = data.get("denied_symptoms", [])
    last_question_raw = data.get("last_question", [])
    user_input = data.get("user_input", "")

    for field_name, field_value in (
        ("current_symptoms", current_symptoms_raw),
        ("denied_symptoms", denied_symptoms_raw),
        ("last_question", last_question_raw),
    ):
        error = _validate_english_list(field_name, field_value)
        if error:
            return jsonify({"error": error}), 400

    if not isinstance(user_input, str) or not user_input.strip():
        return jsonify({"error": "user_input is required and must be a string"}), 400
    if _contains_cjk(user_input):
        return (
            jsonify(
                {
                    "error": (
                        "user_input must be English text; "
                        "Chinese input is not supported in native-English mode"
                    )
                }
            ),
            400,
        )

    current_symptoms = set(current_symptoms_raw)
    denied_symptoms = set(denied_symptoms_raw)
    last_question = set(last_question_raw) if last_question_raw else None

    task_id = str(uuid.uuid4())
    tasks[task_id] = {"status": "pending", "result": None}

    thread = threading.Thread(
        target=run_symptom_task,
        args=(task_id, current_symptoms, denied_symptoms, user_input, last_question),
        daemon=True,
    )
    thread.start()

    return jsonify({"task_id": task_id, "status": "pending"})


@app.route("/task_status/<task_id>", methods=["GET"])
def task_status(task_id):
    if task_id not in tasks:
        return jsonify({"error": "task_id not found"}), 404

    status = tasks[task_id].get("status")
    payload = {"task_id": task_id, "status": status}

    if status == "error":
        result = tasks[task_id].get("result") or {}
        if isinstance(result, dict) and result.get("error"):
            payload["error"] = result.get("error")

    return jsonify(payload)


@app.route("/task_result/<task_id>", methods=["GET"])
def task_result(task_id):
    if task_id not in tasks:
        return jsonify({"error": "task_id not found"}), 404
    if tasks[task_id]["status"] != "finished":
        return jsonify({"status": tasks[task_id]["status"]})
    return jsonify(tasks[task_id]["result"])


@app.route("/graph", methods=["POST"])
def graph_echart():
    try:
        if not request.is_json:
            return jsonify({"error": "Request must use application/json"}), 400

        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"error": "Invalid JSON payload"}), 400

        current_symptoms = data.get("current_symptoms", [])

        error = _validate_english_list("current_symptoms", current_symptoms)
        if error:
            return jsonify({"error": error}), 400
        if len(current_symptoms) == 0:
            return jsonify({"error": "Non-empty symptom list required"}), 400

        graph = get_graph()
        primary_query = """
        UNWIND $symptoms AS symptom_name
        MATCH (n:Symptom {name: symptom_name})-[r]-(m)
        RETURN n, r, m
        """

        records = list(graph.run(primary_query, symptoms=current_symptoms))

        nodes_dict: Dict[str, Dict[str, Any]] = {}
        edges_dict: Dict[str, Dict[str, Any]] = {}
        categories = {
            0: {"name": "symptom", "itemStyle": {"color": "#FF6B6B"}},
            1: {"name": "pattern", "itemStyle": {"color": "#4ECDC4"}},
            2: {"name": "related", "itemStyle": {"color": "#8892B0"}},
        }

        for record in records:
            start_node = record["n"]
            end_node = record["m"]

            start_name = str(start_node.get("name", "")).strip()
            end_name = str(end_node.get("name", "")).strip()
            if not start_name or not end_name:
                continue
            if _contains_cjk(start_name) or _contains_cjk(end_name):
            continue

            start_id = str(start_node.identity)
            end_id = str(end_node.identity)

            nodes_dict[start_id] = {
                "id": start_id,
                "name": start_name,
                "value": _safe_numeric(start_node.get("value", 50), 50),
                "category": _classify_graph_node(start_node),
            }
            nodes_dict[end_id] = {
                "id": end_id,
                "name": end_name,
                "value": _safe_numeric(end_node.get("value", 30), 30),
                "category": _classify_graph_node(end_node),
            }

            rel = record["r"]
            source = str(rel.start_node.identity)
            target = str(rel.end_node.identity)
            edge_key = f"{source}->{target}:{rel.__class__.__name__}"
            edges_dict[edge_key] = {
                "source": source,
                "target": target,
                "value": _safe_numeric(rel.get("value", 5), 5),
                "label": rel.__class__.__name__,
            }

        nodes = sorted(nodes_dict.values(), key=lambda item: item["id"])
        edges = sorted(
            edges_dict.values(), key=lambda item: (item["source"], item["target"])
        )

        graph_categories = list(categories.values())

        draw_network_graph(
            nodes=nodes,
            edges=edges,
            categories=graph_categories,
            output_file="sample_network.html",
            title="Symptom Relationship Graph",
            theme=ThemeType.LIGHT,
            node_size="auto",
            label_position="inside",
            # Use stable single-value force parameters for consistent rendering.
            force_repulsion=110,
            force_gravity=0.06,
            edge_length=95,
            auto_open=False,
        )

        with open("sample_network.html", "r", encoding="utf-8") as f:
            html_content = f.read()

        if _contains_cjk(html_content):
            return (
                jsonify(
                    {
                        "error": (
                            "Graph HTML contains non-English content; "
                            "ensure local English graph data is loaded"
                        )
                    }
                ),
                500,
            )

        return Response(html_content, mimetype="text/html")

    except Exception as e:
        logger.exception("/graph failed")
        return jsonify({"error": str(e)}), 500

@app.route("/health", methods=["GET"])
def health():
    health_status = {
        "status": "healthy",
        "timestamp": None,
        "services": {"flask": "ok", "neo4j": "unknown"},
        "details": {},
    }

    from datetime import datetime

    health_status["timestamp"] = datetime.utcnow().isoformat() + "Z"

    ok, err = neo4j_ping()
    if not ok:
        try:
            refresh_graph("health-check")
        except Exception as e:
            ok = False
            err = str(e)
        else:
            ok, err = neo4j_ping()

    if ok:
        health_status["services"]["neo4j"] = "ok"
        try:
            symptom_query = "MATCH (n:`Symptom`) RETURN count(n) as symptom_count"
            symptom_result = get_graph().run(symptom_query).data()
            health_status["details"]["symptom_nodes"] = (
                symptom_result[0]["symptom_count"] if symptom_result else 0
            )
        except Exception as e:
            health_status["details"]["neo4j_warn"] = str(e)
    else:
        health_status["services"]["neo4j"] = "error"
        health_status["status"] = "unhealthy"
        if err:
            health_status["details"]["neo4j_error"] = err

    health_status["details"].update(
        {
            "neo4j_last_refresh_at": get_diagnostics().get("last_refresh_at"),
            "neo4j_last_error": get_diagnostics().get("last_error"),
        }
    )

    if health_status["status"] == "healthy":
        return jsonify(health_status), 200
    elif health_status["status"] == "degraded":
        return jsonify(health_status), 200
    else:
        return jsonify(health_status), 503


if __name__ == "__main__":
    app.run(debug=False)
