# VietExam relay. Build from the repository root:
#   docker build -f apps/relay/Dockerfile -t vietexam-relay .
# The relay imports only Node built-ins, so nothing is installed. Node runs the TypeScript directly.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

WORKDIR /app
COPY apps/relay/package.json ./
COPY apps/relay/src ./src
# A named volume mounted here inherits this owner.
RUN mkdir /data && chown node:node /data

ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 RELAY_DB=/data/relay.sqlite
USER node
EXPOSE 8787

# A well-formed id that does not exist: 404 proves that the server answers and can read its database.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/v1/sessions/AAAAAAAAAAAAAAAAAAAAAA`).then(r => process.exit(r.status === 404 ? 0 : 1), () => process.exit(1))"]

CMD ["node", "src/main.ts"]
