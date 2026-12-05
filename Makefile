.PHONY: dev test iso iso-docker install apk
dev: ; ./scripts/dev.sh
test: ; python3 -m pytest -q
iso: ; sudo ./scripts/build-iso.sh
iso-docker: ; ./scripts/build-iso.sh --docker
install: ; sudo ./scripts/install.sh
apk: ; cd android && ./gradlew assembleRelease
