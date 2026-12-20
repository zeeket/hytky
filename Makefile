.PHONY: dev cert rmi prod rmip migrate migrate-reset baseline generate-internal-api-secret sync-calendar logs backup restore help

SHELL := /bin/bash
MYPATH := $(shell pwd)

SSH_KEY = $(HOME)/.ssh/id_rsa
PROD_HOST = dettmann@hytky.org
PROD_COMPOSE = docker/docker-compose.prod.tls-registry.yml
BACKUP_DIR = backups

# Base URL of the local dev environment; override with PLAYWRIGHT_BASE_URL.
DEV_URL := $(shell ./tests/scripts/dev-url.sh)
export PLAYWRIGHT_BASE_URL := $(DEV_URL)

define wait_for_dev
	@echo "Checking dev environment status..."
	@if docker compose -f docker/docker-compose.dev.yml ps --services --filter "status=running" | grep -q "dev"; then \
		echo "Dev environment already running."; \
	else \
		echo "Dev environment not running. Starting it now..."; \
		docker compose -f docker/docker-compose.dev.yml up -d; \
		echo "Waiting for $(DEV_URL) to be ready..."; \
		attempt=0; \
		until curl -k -s -f "$(DEV_URL)" > /dev/null 2>&1; do \
			attempt=$$((attempt + 1)); \
			if [ $$attempt -ge 23 ]; then \
				echo "$(DEV_URL) did not respond within 45 seconds."; \
				exit 1; \
			fi; \
			sleep 2; \
		done; \
		echo "Dev environment is ready!"; \
	fi
endef

# Start the local development environment with hot-reloading. Usage: 'make dev'.
dev:
	docker compose -f docker/docker-compose.dev.yml up --force-recreate

# Generate locally-trusted HTTPS certificates for local.hytky.org. Usage: 'make cert'.
cert:
	@command -v mkcert > /dev/null 2>&1 || { echo "mkcert is not installed: https://github.com/FiloSottile/mkcert#installation"; exit 1; }
	@mkdir -p certs
	mkcert -install
	mkcert -cert-file certs/local.hytky.org.pem -key-file certs/local.hytky.org-key.pem local.hytky.org dev localhost 127.0.0.1
	cp "$$(mkcert -CAROOT)/rootCA.pem" certs/rootCA.pem
	@echo ""
	@echo "Certificates written to certs/. Remaining steps:"
	@echo "  1. Set NEXTAUTH_URL=https://local.hytky.org in .env"
	@echo "  2. Set MAIN_APP_URL=https://dev:443 in .gcalservice.env"
	@echo "  3. Register https://local.hytky.org and"
	@echo "     https://local.hytky.org/api/auth/callback/telegram in @BotFather"
	@echo "     under Bot Settings > Web Login"
	@echo "  4. Run 'make dev'"

# Remove local development images, volumes, and build artifacts. Usage: 'make rmi'.
rmi:
	docker compose -f docker/docker-compose.dev.yml down --rmi=local
	rm -rf .next

.PHONY: check fix typecheck lint lintfix prettier prettierfix test test-unit test-e2e

# Run the same static checks as CI.
check: lint prettier typecheck

# Format after ESLint edits, even when some violations need manual fixes.
fix:
	@status=0; $(MAKE) lintfix || status=$$?; $(MAKE) prettierfix || exit $$?; exit $$status

typecheck:
	pnpm run typecheck
	npm --prefix gcalservice run typecheck

# Run the linter check. Usage: 'make lint'.
lint:
	@if command -v pnpm &> /dev/null; then \
		pnpm run lint; \
	else \
		docker build -t hytky-dev-lint -f docker/Dockerfile.dev . > /dev/null 2>&1; \
		docker run --rm --platform linux/amd64 --env-file .env -v ./:/app -v /app/node_modules/ hytky-dev-lint pnpm run lint; \
	fi

# Run the linter and fix errors. Usage: 'make lintfix'.
lintfix:
	if command -v pnpm &> /dev/null; then \
		pnpm run lint --fix; \
	else \
		docker build -t hytky-dev-lint -f docker/Dockerfile.dev . > /dev/null 2>&1; \
		docker run --rm --platform linux/amd64 --env-file .env -v ./:/app -v /app/node_modules/ hytky-dev-lint pnpm run lint --fix; \
	fi

# Run the code style check. Usage: 'make prettier'.
prettier:
	if command -v pnpm &> /dev/null; then \
		pnpm exec prettier . --check; \
	else \
		docker build -t hytky-dev-lint -f docker/Dockerfile.dev . > /dev/null 2>&1; \
		docker run --rm --platform linux/amd64 --env-file .env -v ./:/app -v /app/node_modules/ hytky-dev-lint pnpm exec prettier . --check; \
	fi

# Run the code style check and fix errors. Usage: 'make prettierfix'.
prettierfix:
	if command -v pnpm &> /dev/null; then \
		pnpm exec prettier . --write; \
	else \
		docker build -t hytky-dev-lint -f docker/Dockerfile.dev . > /dev/null 2>&1; \
		docker run --rm --platform linux/amd64 --env-file .env -v ./:/app -v /app/node_modules/ hytky-dev-lint pnpm exec prettier . --write; \
	fi

# Run all tests (unit + e2e) with coverage reports. Usage: 'make test'.
test:
	$(wait_for_dev)
	@echo ""
	@echo "Running all tests (unit + e2e)..."
	@echo ""
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "1. Running Unit Tests (Server-Side)"
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@pnpm test:unit:coverage
	@echo ""
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "2. Running E2E Tests (Client-Side)"
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@rm -rf .nyc_output coverage
	@pnpm exec playwright test --project=chromium
	@echo ""
	@echo "E2E Coverage Summary:"
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@pnpm exec c8 report --config tests/e2e/.c8rc.json 2>/dev/null || echo "No coverage data collected"
	@echo ""
	@node tests/scripts/uncovered-lines.js
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo ""
	@echo "Coverage Reports:"
	@echo "  - Server-side (unit tests): coverage-jest/index.html"
	@echo "  - Client-side (e2e tests):  coverage/index.html"

# Run the unit tests with coverage report. Usage: 'make test-unit'.
test-unit:
	@pnpm test:unit:coverage

# Run the e2e tests with coverage report. Usage: 'make test-e2e'.
test-e2e:
	$(wait_for_dev)
	@echo ""
	@rm -rf .nyc_output coverage
	@pnpm exec playwright test --project=chromium
	@echo ""
	@echo "Coverage Summary:"
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@pnpm exec c8 report --config tests/e2e/.c8rc.json 2>/dev/null || echo "No coverage data collected"
	@echo ""
	@node tests/scripts/uncovered-lines.js
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "Full HTML report available at: coverage/index.html"

# Run e2e tests with all browsers (chromium, firefox, webkit). Usage: 'make test-all'.
test-all:
	$(wait_for_dev)
	@echo ""
	@rm -rf .nyc_output coverage
	@pnpm exec playwright test --project=chromium --project=firefox --project=webkit
	@echo ""
	@echo "Coverage Summary:"
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@pnpm exec c8 report --config tests/e2e/.c8rc.json 2>/dev/null || echo "No coverage data collected"
	@echo ""
	@node tests/scripts/uncovered-lines.js
	@echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
	@echo "Full HTML report available at: coverage/index.html"

# Start a production-like environment locally. Usage: 'make prod'.
prod:
	docker compose -f docker/docker-compose.prod.yml up --force-recreate

# Start production environment locally using images from the container registry. Usage: 'make regprod'.
regprod:
	docker compose -f docker/docker-compose.prod.from-registry.yml up 

# Remove local production-like images and volumes. Usage: 'make rmip'.
rmip:
	docker compose -f docker/docker-compose.prod.yml down --rmi=local

# Create a databse migration. Use when making changes to the prisma/schema.prisma file. Usage: 'make migrate' or 'make migrate NAME=add_feature'.
migrate:
	docker build -f docker/Dockerfile.dbsync --platform linux/amd64 -t hytky-dbsync .
	@if [ -t 0 ]; then \
		docker run --env-file ./.env --network docker_default -v $(MYPATH)/prisma:/app/prisma --platform linux/amd64 -it hytky-dbsync pnpm exec prisma migrate dev $(if $(NAME),--name $(NAME),); \
	else \
		docker run --env-file ./.env --network docker_default -v $(MYPATH)/prisma:/app/prisma --platform linux/amd64 -i hytky-dbsync pnpm exec prisma migrate dev $(if $(NAME),--name $(NAME),); \
	fi

# Reset the dev database and re-apply all migrations. DESTROYS ALL DATA. Usage: 'make migrate-reset'.
migrate-reset:
	docker build -f docker/Dockerfile.dbsync --platform linux/amd64 -t hytky-dbsync .
	@if [ -t 0 ]; then \
		docker run --env-file ./.env --network docker_default -v $(MYPATH)/prisma:/app/prisma --platform linux/amd64 -it hytky-dbsync pnpm exec prisma migrate reset; \
	else \
		docker run --env-file ./.env --network docker_default -v $(MYPATH)/prisma:/app/prisma --platform linux/amd64 -i hytky-dbsync pnpm exec prisma migrate reset --force; \
	fi

# Create a baseline migration. You should probably never use this. Usage: 'make baseline'.
baseline:
	mkdir -p prisma/migrations/0_init
	docker build -f docker/Dockerfile.dbsync --platform linux/amd64 -t hytky-dbsync .
	docker run --network docker_default -v $(MYPATH)/prisma:/app/prisma --platform linux/amd64 --env-file ./.env -it --entrypoint /bin/sh hytky-dbsync -c "pnpx prisma db pull && \
	pnpx prisma migrate diff \
	--from-empty \
	--to-schema-datamodel prisma/schema.prisma \
	--script > prisma/migrations/0_init/migration.sql && \
	pnpx prisma migrate resolve --applied 0_init"

# Seed the (production) database. This should only be required after 'make prod'. Usage: 'make seed'.
seed:
	docker build -f docker/Dockerfile.dbsync --platform linux/amd64 -t hytky-dbsync .
	docker run --network docker_default --platform linux/amd64 --env-file ./.env -it --entrypoint "node" hytky-dbsync prisma/seed.ts

# Generate a secure INTERNAL_API_SECRET. Usage: 'make generate-internal-api-secret'.
generate-internal-api-secret:
	@echo "Generated INTERNAL_API_SECRET:"
	@openssl rand -hex 32

# Trigger a manual calendar sync. Usage: 'make sync-calendar'.
sync-calendar:
	@echo "Triggering calendar sync..."
	@curl -X POST http://localhost:3002/sync -H "Content-Type: application/json" || \
		(docker compose -f docker/docker-compose.dev.yml exec -T gcalservice curl -X POST http://localhost:3002/sync -H "Content-Type: application/json" || \
		echo "Failed to trigger sync. Make sure gcalservice is running.")

# Back up production SQL locally. Use an encrypted disk. The gzip itself is unencrypted.
backup:
	@set -euo pipefail; umask 077; \
	mkdir -p "$(BACKUP_DIR)"; \
	file="$(BACKUP_DIR)/hytky-$$(date +%Y%m%d-%H%M%S).sql.gz"; \
	tmp=$$(mktemp "$$file.tmp.XXXXXX"); trap 'rm -f "$$tmp"' EXIT; \
	ssh -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) \
		"cd /opt/webapp && docker compose --env-file .env -f $(PROD_COMPOSE) exec -T postgres pg_dump -U postgres --clean --if-exists postgres" \
		| gzip > "$$tmp"; \
	gzip -t "$$tmp"; \
	ln "$$tmp" "$$file"; echo "Backup saved: $$file"

IDENTITY ?= $(HOME)/.config/hytky-backup/identity.age
.PHONY: restore-latest
# Restore the latest encrypted Drive backup to a newly provisioned production host.
restore-latest: export DRIVE_ID := $(value DRIVE_ID)
restore-latest: export IDENTITY := $(IDENTITY)
restore-latest:
	@bash ops/restore-latest "$(SSH_KEY)" "$(PROD_HOST)"

# Restore a backup to production. Defaults to latest in backups/. Usage: 'make restore' or 'make restore FILE=backups/hytky-20240101-120000.sql.gz'.
restore:
	@set -eo pipefail; \
	if [ -z "$(FILE)" ]; then \
		FILE=$$(ls -t $(BACKUP_DIR)/*.sql.gz 2>/dev/null | head -1); \
		if [ -z "$$FILE" ]; then \
			echo "No backup files found in $(BACKUP_DIR)/. Run 'make backup' first."; exit 1; \
		fi; \
		echo "Restoring from latest backup: $$FILE"; \
	else \
		FILE="$(FILE)"; \
		echo "Restoring from: $$FILE"; \
	fi; \
	echo "WARNING: This will overwrite the production database. Press Ctrl+C to abort, Enter to continue."; \
	read -r CONFIRM; \
	gzip -t "$$FILE"; \
	gunzip -c "$$FILE" | \
	ssh -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) \
		"cd /opt/webapp && docker compose --env-file .env -f $(PROD_COMPOSE) exec -T postgres psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 --single-transaction -f -" && \
	echo "Restore complete."

# Show live logs of all containers on production. Usage: 'make logs'.
logs:
	ssh -t -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) "cd /opt/webapp && docker compose --env-file .env -f $(PROD_COMPOSE) logs -f"

# Show this help. Usage: 'make help'.
help:
	@echo "Usage: make <target>"
	@echo ""
	@echo "Targets:"
	@grep -E '^[a-zA-Z]+:' Makefile | grep -v '^\.PHONY:' | sed -e 's/:.*//' -e 's/^/  /' -e 's/^/ /'
	@echo ""
	@grep -E '^#.*' Makefile | sed -e 's/^# //' -e 's/^/  /' -e 's/^/ /'

.PHONY: backup-drive backup-status backup-list backup-restore-local backup-retention test-backup
backup-restore-local: export FILE := $(value FILE)
backup-restore-local: export IDENTITY := $(IDENTITY)

# Create or retry today's encrypted production backup.
backup-drive:
	ssh -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) 'cd /opt/webapp/docker && python3 ../ops/backup.py manual'

# Show pending backups and recent verified uploads.
backup-status:
	ssh -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) 'cd /opt/webapp/docker && systemctl is-active hytky-backup.timer && python3 ../ops/backup.py status'

# List encrypted backups visible to the Drive uploader.
backup-list:
	ssh -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) 'cd /opt/webapp/docker && python3 ../ops/backup.py list'

# Review the 30 daily and 12 monthly recovery points without deleting files.
backup-retention:
	ssh -o StrictHostKeyChecking=yes -i "$(SSH_KEY)" $(PROD_HOST) 'cd /opt/webapp/docker && python3 ../ops/backup.py retention'

# Restore a downloaded .dump.age archive into an isolated, disposable PostgreSQL.
backup-restore-local:
	bash ops/restore-local "$$FILE" "$$IDENTITY"

# Run isolated backup tests with local age, Docker and gcalservice dependencies.
test-backup:
	python3 -m unittest discover -s ops
	cd gcalservice && npm run build && node --import tsx --test tests/*.test.mjs
	bash ops/test-backup-restore
