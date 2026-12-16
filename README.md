<div align="center">

# RepoLens 
### Evidence-First GitHub Issue & Pull Request Triage Engine

[![Next.js](https://img.shields.io/badge/Next.js-16.5-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15%2B_with_pgvector-336791?style=flat-square&logo=postgresql)](https://www.postgresql.org/)
[![Prisma ORM](https://img.shields.io/badge/Prisma_ORM-v8-2D3748?style=flat-square&logo=prisma)](https://www.prisma.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Redis-DC382D?style=flat-square&logo=redis)](https://bullmq.io/)

*Combines dense semantic vectors (`pgvector`) and full-text keyword ranking (`tsvector`) via Reciprocal Rank Fusion (RRF) to ground LLM-synthesized triage briefs in verified repository history—eliminating hallucinations.*

</div>

---

## Architecture & Core Components

RepoLens is structured as a full-stack Next.js 16 application backed by PostgreSQL, `pgvector`, Redis, and BullMQ workers.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Next.js App Router (UI)                         │
│   Landing Hero ──> Facet Sidebar ──> Evidence Cards ──> Triage Briefs   │
└───────────────────┬────────────────────────────────┬───────────────────┘
                    │                                │
        POST /api/search & /triage          POST /api/repos / Webhooks
                    ▼                                ▼
┌──────────────────────────────────────┐    ┌────────────────────────────┐
│      Hybrid Retrieval Engine         │    │      BullMQ Ingest         │
│  - Dense Semantic Search (pgvector)  │    │      & Delta Workers       │
│  - Full-Text Keyword Search (tsvector)│   │  - GitHub API P0 Fetcher   │
│  - Reciprocal Rank Fusion (RRF)      │    │  - HuggingFace Embeddings  │
└──────────────────────────────────────┘    └────────────────────────────┘
                    │                                │
                    └───────────────┬────────────────┘
                                    ▼
                     ┌──────────────────────────────┐
                     │    PostgreSQL Database       │
                     │  - repos & repo_items tables │
                     │  - vector(384) embeddings    │
                     └──────────────────────────────┘
```

### 1. Hybrid Retrieval Pipeline (`lib/retrieval.ts`)
RepoLens rejects pure semantic search in favor of a robust **Hybrid RRF Architecture**:
* **Semantic Vector Search**: Generates 384-dimensional embeddings using HuggingFace Transformers (`Xenova/bge-small-en-v1.5`) running locally, matched against cosine distance (`<=>`) in PostgreSQL via `pgvector`.
* **Full-Text Keyword Search**: Leverages PostgreSQL `tsvector` and `ts_rank_cd` with query stemming and stop-word filtering.
* **Reciprocal Rank Fusion (RRF)**: Merges semantic and keyword rankings to surface the most relevant issues and PRs.
* **Match Tier Guardrails**: Calibrated similarity thresholds (`strong` vs. `moderate`) discard irrelevant matches before context is sent to the LLM, guaranteeing zero hallucinated duplicates.

### 2. Background Ingestion Worker (`worker/ingest.worker.ts`)
* Powered by **BullMQ** and **IORedis**.
* Performs fast **P0 Indexing** of recent issues and pull requests, fetching exact changed file lists for pull requests to boost duplicate and symptom matching.
* Streams real-time progress updates to clients via Server-Sent Events (SSE) over Redis pub/sub (`repo:progress:{repoId}`).
* Automatically triggers delta-syncs if repository indexes are stale (> 1 hour old).

### 3. Grounded LLM Triage (`app/api/triage/route.ts`)
* Streams grounded briefs from Groq (`openai/gpt-oss-120b`) with strict citation rules (`[SRC-1]`, `[SRC-2]`).
* Generates GitHub-ready markdown comments for maintainers to post directly on open issues.

---

## Tech Stack

* **Framework:** Next.js 16 (App Router, Turbopack, Server-Sent Events)
* **Language:** TypeScript 5.x
* **Database & Vector Search:** PostgreSQL 15+ with `pgvector` (`vector(384)`)
* **ORM & Data Contracts:** Prisma ORM v8 (`@prisma/orm-postgres`, `@prisma/orm-extension-pgvector`)
* **Queue & Background Workers:** BullMQ & IORedis
* **Embeddings:** `@huggingface/transformers` (`Xenova/bge-small-en-v1.5`)
* **Styling & UI:** Tailwind CSS v4, Lucide React icons

---

## Getting Started

### Prerequisites

* **Node.js** >= 18.x
* **PostgreSQL** >= 15 with the `vector` extension enabled (`CREATE EXTENSION IF NOT EXISTS vector;`)
* **Redis** instance (local or remote URL)
* **GitHub Personal Access Token** (optional, recommended for higher rate limits)
* **Groq API Key** (required for LLM triage synthesis)

### 1. Environment Setup

Create a `.env` file in the root directory:

```env
DATABASE_URL="postgresql://user:password@localhost:5432/repolens?sslmode=require"
REDIS_URL="redis://localhost:6379"
GITHUB_TOKEN="ghp_your_github_personal_access_token"
GROQ_API_KEY="gsk_your_groq_api_key_here"
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Database Migration & Setup

Initialize your Prisma data contract and verify database connection:

```bash
npx prisma contract emit
npx prisma db init
```

### 4. Run Development Server & Worker

In two separate terminal windows, start the Next.js frontend/API server and the BullMQ background ingestion worker:

```bash
# Terminal 1: Next.js dev server
npm run dev

# Terminal 2: BullMQ worker for repository ingestion
npm run worker
```

Open [http://localhost:3000](http://localhost:3000) in your browser to access the RepoLens workbench.

---

## Scripts Reference

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the Next.js development server with Turbopack |
| `npm run build` | Builds the Next.js application for production |
| `npm run start` | Starts the production Next.js server |
| `npm run worker` | Starts the BullMQ background ingestion worker via `tsx watch` |
| `npm run contract:emit` | Updates Prisma contract definitions (`contract.json` & `contract.d.ts`) |
| `npx tsx scripts/test-search.ts` | Test script for executing hybrid retrieval searches directly in CLI |
| `npx tsx scripts/test-ingest.ts` | Test script for enqueuing repository P0 indexing jobs |