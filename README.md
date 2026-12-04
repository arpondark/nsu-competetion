# NeuraHack 2026 — Water Loss Investigation Console

The console prioritizes DMA investigations using temporal, hydraulic and citizen-report evidence. Spring Boot handles ingestion and case work, FastAPI runs the CPU-only Python intelligence, and PostgreSQL stores the live timeline, checkpoints and audit history. A human owns each case and confirms any crew assignment.

- [Judge script](docs/judge_demo.md)
- [Submission checklist and rubric](docs/submission_readiness.md)
- [Validation, architecture and load test](docs/final_validation.md)
- [Data history and assumptions](docs/data_note.md)

Keep `DEEPSEEK_API_KEY=` blank. The application uses offline evidence-based explanations. Startup loads the eight sample tables and available boundaries from `Data_Pack/`. The separately bundled Python history has 224 labeled synthetic daily readings. Use a dedicated demo database for scenario resets, which replace the active snapshot and its cases.

## Open the running isolated stack

On the prepared Windows demo host, open [the dashboard](http://127.0.0.1:18210/queue) or [System health](http://127.0.0.1:18210/system). The existing processes already use ports 18210–18213. Use the startup commands below for a fresh session on another host or with unused ports.

## Docker Compose startup

Use Docker with the Compose v2 plugin, a running Linux container engine, access to image and package registries, and writable container storage. From the repository root in PowerShell:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Set `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` and a private `GRAFANA_ADMIN_PASSWORD` in the ignored `.env`. For an existing volume, use the credentials it was initialized with. Leave `DEEPSEEK_API_KEY=` blank in the file and clear any inherited value before starting.

```powershell
$env:DEEPSEEK_API_KEY = ''
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --build --wait
docker compose --env-file .env ps
Invoke-RestMethod http://localhost:8080/actuator/health
Invoke-RestMethod http://localhost:8080/api/v1/system/status | Select-Object intelligence_provider, engine_status, llm
docker compose --env-file .env exec -T ai-service python -c "from urllib.request import urlopen; print(urlopen('http://127.0.0.1:8000/health').read().decode())"
```

Open [Dashboard](http://localhost:3000/queue) and [System health](http://localhost:3000/system). Grafana is at [localhost:3030](http://localhost:3030), and PostgreSQL is published on port 5433 by default. Compose keeps FastAPI internal and mounts `Data_Pack/` read-only. Use `docker compose --env-file .env logs --tail 80 backend ai-service` to inspect startup.

The project configuration passed `docker compose config --quiet`. An earlier core-only Compose check passed for PostgreSQL, FastAPI and Spring Boot. The final full-stack start encountered read-only Docker image storage, and the subsequent Docker Desktop restart timed out. Final full-stack Compose health remains unverified on this host. The isolated local stack was used for the final browser rehearsal.

## Isolated local startup on Windows

Prerequisites are PowerShell 7, PostgreSQL 17 command-line tools on `PATH`, Python 3.12 with the Windows `py` launcher, JDK 21 with `JAVA_HOME` set, Node.js 22 with `npx`, and dependency-registry access for the first install. Use a separate PowerShell window for each service. The commands below use loopback ports 18213 (PostgreSQL), 18212 (FastAPI), 18211 (Spring Boot) and 18210 (Next.js).

**1. Initialize a dedicated database once.** Use a new cluster directory outside the repository. Enter a new local password when prompted by `initdb`, and enter the same password for `createdb` and Spring Boot.

```powershell
$pgData = Join-Path $env:LOCALAPPDATA 'NeuraHack2026\pg-demo'
New-Item -ItemType Directory -Path (Split-Path $pgData) -Force | Out-Null
initdb -D "$pgData" -U neura --auth=scram-sha-256 --pwprompt --encoding=UTF8
pg_ctl -D "$pgData" -l "$pgData\server.log" -o "-h 127.0.0.1 -p 18213" -w start
createdb -h 127.0.0.1 -p 18213 -U neura -W neura_demo
psql -h 127.0.0.1 -p 18213 -U neura -W -d neura_demo -c 'SELECT 1'
```

For a later session with the same cluster, run only the `pg_ctl ... start` command if the cluster is stopped. Use the existing database.

**2. Start FastAPI from the repository root.**

```powershell
$aiVenv = Join-Path $env:LOCALAPPDATA 'NeuraHack2026\ai-venv'
py -3.12 -m venv "$aiVenv"
$aiPython = Join-Path $aiVenv 'Scripts\python.exe'
& $aiPython -m pip install -r ai_service/requirements.txt
$env:DEEPSEEK_API_KEY = ''
$env:AI_SERVICE_ENABLE_FAILURE_SIMULATION = '1'
& $aiPython -B -m uvicorn ai_service.main:app --host 127.0.0.1 --port 18212 --no-access-log
```

**3. Start Spring Boot from the repository root in a new window.**

```powershell
$env:DB_URL = 'jdbc:postgresql://127.0.0.1:18213/neura_demo'
$env:DB_USER = 'neura'
$env:DB_PASSWORD = Read-Host 'Demo PostgreSQL password' -MaskInput
$env:SERVER_ADDRESS = '127.0.0.1'
$env:SERVER_PORT = '18211'
$env:DATA_PACK_DIR = (Resolve-Path Data_Pack).Path
$env:INTELLIGENCE_PROVIDER = 'python'
$env:PYTHON_INTELLIGENCE_URL = 'http://127.0.0.1:18212'
$env:CORS_ORIGINS = 'http://127.0.0.1:18210,http://localhost:18210'
$env:RELOAD_SAMPLES_ON_STARTUP = 'false'
$env:DEEPSEEK_API_KEY = ''
Set-Location NeuraHack2026
.\mvnw.cmd spring-boot:run '-Dspring-boot.run.arguments=--app.deepseek.api-key='
```

Use PowerShell 7 for `Read-Host -MaskInput`. The explicit Spring argument also overrides a key in a local dotenv file.

**4. Start Next.js from the repository root in a new window.**

```powershell
Set-Location drac
$env:BACKEND_URL = 'http://127.0.0.1:18211'
npx --yes bun@1.4.4 install --frozen-lockfile
npx --yes bun@1.4.4 run dev --hostname 127.0.0.1 --port 18210
```

**5. Verify the stack in another window.**

```powershell
Invoke-RestMethod http://127.0.0.1:18212/health
Invoke-RestMethod http://127.0.0.1:18211/actuator/health
Invoke-RestMethod http://127.0.0.1:18210/api/v1/system/status | Select-Object intelligence_provider, engine_status, llm
(Invoke-RestMethod http://127.0.0.1:18210/api/v1/priorities).items | Select-Object rank, dma_id, priority_score
```

Expect `python`, `ok`, `llm.enabled: false`, and eight queue items on a fresh database. Open [the dashboard](http://127.0.0.1:18210/queue). On a fresh baseline, Mohammadpur leads at 73.4594 and Mirpur-10 follows at 71.4042.
