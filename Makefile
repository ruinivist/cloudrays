# Local development after npm ci
#
#   make test / build -> npm scripts -> tests / dry run
#
# Plain make runs tests. Builds never deploy.

.PHONY: test build

test:
	npm test

build:
	npm run build
