# SET frontend (built static bundle served by nginx)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY . .
# vite build exceeds Node's default ~2 GB heap on hosts with modest RAM; be explicit.
ENV NODE_OPTIONS=--max-old-space-size=4096
RUN npm run build:docker

FROM nginx:1.27-alpine
# SET_TLS generates certificates at startup; nginx ships libssl, not its CLI.
RUN apk add --no-cache openssl
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-tls.conf /etc/nginx/nginx-tls.conf
COPY docker-entrypoint.sh /docker-entrypoint.d/40-set-tls.sh
RUN chmod +x /docker-entrypoint.d/40-set-tls.sh
EXPOSE 80 443
