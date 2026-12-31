# compose.yaml の db。
COMPOSE_DATABASE_URL := postgres://liftplan:liftplan@127.0.0.1:5433/liftplan
DATABASE_URL ?= $(COMPOSE_DATABASE_URL)

DB_UP := docker compose up -d --wait db

# make run でそのままログイン済みとして通るトークン。
# インメモリ構成でしか効かない（Postgres に繋ぐとサーバーが無視する）。
DEV_SESSION_TOKEN ?= dev-token-0123456789abcdef0123456789ab

# 画面（pnpm dev）のオリジン。未設定だとサーバーが起動しない。
ALLOWED_ORIGINS ?= http://localhost:5173

# make docker-run が .env（または環境変数）から受け取るもの。
DOCKER_RUN_ENV := API_ORIGIN WEB_ORIGIN ALLOWED_ORIGINS \
	GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET \
	GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET

.PHONY: test test-db db-up db-down run docker-run releases

# DB を必要としないテスト。ドメインの検証はここで完結する。
test:
	go test ./...

# Postgres 実装を含む全テスト。
test-db: db-up
	TEST_DATABASE_URL='$(DATABASE_URL)' go test ./...

db-up:
	$(DB_UP)

db-down:
	docker compose down -v

# インメモリで動かす。外部の設定は要らない。止めると記録は消える。
#
# DATABASE_URL を空で上書きするのは、シェルに残っていると Postgres 構成に
# なり、DEV_SESSION_TOKEN が無視されて入れなくなるため。
# OAuth の4つは起動の条件なので値だけ入れる（本物のログインは通らない）。
run:
	DATABASE_URL= DEV_SESSION_TOKEN='$(DEV_SESSION_TOKEN)' \
		API_ORIGIN=http://localhost:8080 WEB_ORIGIN=http://localhost:5173 \
		ALLOWED_ORIGINS='$(ALLOWED_ORIGINS)' \
		GITHUB_CLIENT_ID=dev GITHUB_CLIENT_SECRET=dev \
		GOOGLE_CLIENT_ID=dev GOOGLE_CLIENT_SECRET=dev \
		go run ./cmd/api

# 画面。サーバーとは別のターミナルで動かす。
.PHONY: web
web:
	cd web && pnpm dev

# 本番と同じイメージを Postgres に繋いで動かす。本物の OAuth の設定が要る。
#
# DATABASE_URL を使わないのは、シェルに本番の接続先が残っていると、起動時の
# マイグレーションが本番に当たるため。必ず compose の DB に繋ぐ。
# db-up を依存に書かないのは、設定が足りないときに DB を立てる前に止めるため。
# make を呼び直さないのは、make -n でもこのレシピが実行されてしまうため。
# .env を Makefile に include しないのは、make run や test-db にまで値が漏れ、
# 値の中の $ や # を make が解釈してしまうため。
# -e に値を書かないのは、シークレットを画面とプロセス一覧に出さないため。
docker-run:
	@set -a; if [ -f .env ]; then . ./.env; fi; set +a; \
	missing=; \
	for name in $(DOCKER_RUN_ENV); do \
		eval "value=\$${$$name:-}"; \
		[ -n "$$value" ] || missing="$$missing $$name"; \
	done; \
	if [ -n "$$missing" ]; then \
		echo "make docker-run に必要な設定が足りない:" >&2; \
		for name in $$missing; do echo "  $$name" >&2; done; \
		[ -f .env ] || echo ".env が無い。cp .env.example .env で作る。" >&2; \
		echo "値の用意のしかたは docs/deploy.md の「ローカルで本番と同じイメージを動かす」。" >&2; \
		echo "OAuth の設定なしで動かすだけなら make run。" >&2; \
		exit 1; \
	fi; \
	$(DB_UP) && \
	docker build -t liftplan-server . && \
	docker run --rm --network host \
		-e DATABASE_URL='$(COMPOSE_DATABASE_URL)' \
		$(addprefix -e ,$(DOCKER_RUN_ENV)) \
		liftplan-server

# 何がいつ出たかを一覧する。
releases:
	@./scripts/releases.sh
