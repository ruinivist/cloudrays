# Local development after npm ci
#
#   make test / build -> npm scripts -> tests / dry run
#
#   make fmt -> local Prettier -> supported project files
# Plain make runs tests. Builds never deploy.

.PHONY: test build fmt

test:
	npm test

build:
	npm run build

fmt:
	./node_modules/.bin/prettier --write .
