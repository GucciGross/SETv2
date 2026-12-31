# Compile the optional Windows helper from source. No compiler in the web image.
FROM debian:bookworm-slim AS memory
RUN apt-get update && apt-get install -y --no-install-recommends mono-devel
COPY desktop/Memory.cs /Memory.cs
RUN mcs -sdk:4.7.2 -target:winexe -out:/SET-Memory.exe -r:System.Security -r:System.Web.Extensions -r:System.Net.Http -r:System.Windows.Forms -r:System.Drawing -r:Microsoft.CSharp ./Memory.cs

# SET frontend (built static bundle served by nginx)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# vite build exceeds Node's default ~2 GB heap on hosts with modest RAM; be explicit.
ENV NODE_OPTIONS=--max-old-space-size=4096
RUN npm run build:docker

FROM nginx:1.27-alpine
# SET_TLS generates certificates at startup; nginx ships libssl, not its CLI.
RUN apk add --no-cache openssl
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=memory /SET-Memory.exe /usr/share/nginx/html/SET-Memory.exe
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-tls.conf /etc/nginx/nginx-tls.conf
COPY docker-entrypoint.sh /docker-entrypoint.d/40-set-tls.sh
# Vite preserves public file modes from private checkouts (umask 077).
RUN chmod +x /docker-entrypoint.d/40-set-tls.sh && chmod -R a+rX /usr/share/nginx/html
EXPOSE 80 443
