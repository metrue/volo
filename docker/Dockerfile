# An agent, or the Slack bot, in a container: volo with Claude Code and Codex. Build it from the repo root:
#   docker build -f docker/Dockerfile -t volo .
# Then run "docker run volo claude --agent qa --slack http://bot:8787", "docker run volo slack --mailbox 8787", and so on:
# see docs/agent-team.md.
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY cli/package.json cli/
RUN npm ci
COPY LICENSE ./
COPY protocol protocol
COPY server server
COPY cli cli
RUN npm pack -w cli --pack-destination /tmp

FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates ripgrep \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force
COPY --from=build /tmp/metrue-volo-*.tgz /tmp/
RUN npm install -g /tmp/metrue-volo-*.tgz && rm /tmp/metrue-volo-*.tgz && npm cache clean --force
# The harnesses run as a user of their own; a repo mounted from the host belongs to someone else, which git allows here.
RUN useradd --create-home agent && mkdir /work && chown agent /work \
  && su agent -c "git config --global --add safe.directory '*'"
USER agent
WORKDIR /work
ENV DISABLE_AUTOUPDATER=1
ENTRYPOINT ["volo"]
