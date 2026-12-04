# Run guide: NeuraHack 2026 Water Loss Command Platform

## Run the full stack with Docker Compose

The root `docker-compose.yml` reads database credentials and other settings from
the root `.env` file. Compose loads `.env` automatically when run from this
directory. To select the file explicitly, use `--env-file .env`.

If you do not already have a root `.env`, copy the template and set the values:

```powershell
Copy-Item .env.example .env
```

Set `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` in `.env`. The same
database name, username, and password are used by the PostgreSQL container and
the backend. These values are required; Compose will report an error if any are
missing.

For running the backend directly on your computer, keep `DB_USER` and
`DB_PASSWORD` equal to `POSTGRES_USER` and `POSTGRES_PASSWORD`, and use the same
database name in `DB_URL`. The local URL uses `localhost:5432`; Docker publishes
the container on `localhost:5433`. This requires a local PostgreSQL instance
configured with those same credentials and database.

Start the services from the project root:

```powershell
docker compose --env-file .env -f docker-compose.yml up --build -d
```

PostgreSQL listens on port `5432` inside Docker and is published on
`localhost:5433` by default (`5432 + 1`). `POSTGRES_PORT` in `.env` controls the
host port if `5433` is unavailable. The backend connects to the container over
the Compose network at `postgres:5432`; do not change that internal port when
changing the host port.

Useful commands:

```powershell
docker compose --env-file .env -f docker-compose.yml ps
docker compose --env-file .env -f docker-compose.yml logs -f postgres
docker compose --env-file .env -f docker-compose.yml down
```

`down` keeps PostgreSQL data in the `pgdata` volume. To remove the containers
and database volume as well:

```powershell
docker compose --env-file .env -f docker-compose.yml down -v
```

Do not commit `.env` or share its contents; use `.env.example` as the template.
