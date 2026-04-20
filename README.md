# Visual TCM Diagnosis System

This project is a full-stack visual diagnosis system for Traditional Chinese Medicine scenarios. It combines symptom extraction, knowledge-graph querying, and visual presentation to support structured consultation and result interpretation.

## Features

- Extracts and structures symptom descriptions from user input.
- Queries TCM patterns, symptoms, and related entities from a Neo4j knowledge graph.
- Presents the consultation flow, graph view, and diagnosis result pages in the frontend.
- Includes an acupoint-related module and personalized recommendation capability.

## Project Structure

- `data/`: public de-identified sample dataset referenced in the paper.
- `frontend/`: frontend built with Next.js 15, React 19, and TypeScript.
- `backend/`: backend built with Flask, Neo4j, and LLM integrations.
- `docker-compose.yml`: unified startup file for frontend, backend, and local Neo4j.
- `.env.example`: environment variable template.

## Dataset

- `data/public_dataset.json` contains 160 de-identified TCM electronic medical record sample cases.
- The file preserves the original Chinese clinical text so syndrome descriptions, symptom wording, and prescriptions remain faithful to the source records.
- Each record includes case metadata, raw condition text, syndrome analysis, syndrome label, prescription text, and extracted clinical features.

## Quick Start

1. Copy the environment template:

```bash
cp .env.example .env
```

2. Fill in the required variables:

- `NEO4J_URI`
- `NEO4J_PASSWORD`
- `VOLC_ARK_API_KEY`

3. Start the services:

```bash
docker compose up -d --build
```

The application is available at `http://localhost:3000` by default.

## Configuration

- `NEO4J_*`: knowledge graph database settings.
- `VOLC_ARK_API_KEY` and `ARK_*`: backend model settings.
- `NEXT_PUBLIC_TRANSLATION_*`: frontend mention-extraction settings.
- `GEMINI_API_BASE_URL`, `GEMINI_API_KEY`, and `EXA_API_KEY`: personalized recommendation settings.

## Notes

- The frontend communicates with the backend through `/api`.
- The backend connects to the local Neo4j container by default.
- If personalized recommendation variables are not configured, that feature is unavailable, but the core diagnosis and graph flow still work.
