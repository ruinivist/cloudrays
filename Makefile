# Local development after npm ci
#
#   make test / build -> npm scripts -> tests / dry run
#   make deploy       -> local Wrangler -> live Worker
#
# Plain make runs tests. Only deploy publishes with your Cloudflare login.

.PHONY: test build deploy

test:
	npm test

build:
	npm run build

deploy:
	./node_modules/.bin/wrangler deploy
