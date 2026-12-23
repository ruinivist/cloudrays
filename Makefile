# Local development after npm ci
#
#   make test / build -> npm scripts -> tests / dry run
#
# Plain make runs tests. The local Worker stays on loopback.

.PHONY: test build

test:
	npm test

build:
	npm run build
