# Compile only the relay and its fixed workspace endpoints. Resolve the four
# build/runtime dependencies from the server's committed lock, without H5P,
# database initialization, credentials or the main application.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN node -e 'const p = require("./package.json"); \
  const {fastify, zod} = p.dependencies; const {typescript, "@types/node": types} = p.devDependencies; \
  require("fs").writeFileSync("package.json", JSON.stringify({type:"module",dependencies:{fastify,zod},devDependencies:{typescript,"@types/node":types}}))' \
  && npm ci --ignore-scripts --no-audit --no-fund
COPY src/relay/edge.ts src/relay/standalone.ts src/relay/protocol.ts src/relay/portal.ts ./src/relay/
RUN ./node_modules/.bin/tsc --strict --skipLibCheck --target ES2022 --module NodeNext \
  --rootDir src --outDir dist src/relay/standalone.ts \
  && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production SET_RELAY_BIND=0.0.0.0 SET_RELAY_DATA=/app/data
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
RUN mkdir -m 700 data && chown node:node data
USER node
CMD ["node", "dist/relay/standalone.js", "serve"]
