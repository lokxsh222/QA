# # QA-Agent-Frontend — Vite + React static build served by nginx
# #
# # Build:
# #   docker build -t qa-agent-frontend .
# # With API origin baked in (typical production):
# #   docker build -t qa-agent-frontend \
# #     --build-arg VITE_API_BASE=https://your-bff.example.com \
# #     --build-arg VITE_BFF_ORIGIN=https://your-bff.example.com .
# #
# # Run:
# #   docker run -p 8080:8080 qa-agent-frontend
# #
# # App is served under http://localhost:8080/frontend/ (matches vite.config.ts base).
# #
# # `npm ci` runs after `COPY . .` so any host node_modules in the context is removed
# # before install (avoids Linux "Permission denied" on tsc when Windows bins were copied).

# FROM node:22-alpine AS build

# WORKDIR /app

# ARG VITE_API_BASE=
# ARG VITE_BFF_ORIGIN=
# ARG VITE_PROXY_TARGET=

# ENV VITE_API_BASE=${VITE_API_BASE} \
#     VITE_BFF_ORIGIN=${VITE_BFF_ORIGIN} \
#     VITE_PROXY_TARGET=${VITE_PROXY_TARGET}

# COPY package.json package-lock.json ./
# COPY . .

# RUN npm ci && npm run build

# FROM nginx:1.27-alpine

# COPY nginx.conf /etc/nginx/conf.d/default.conf

# COPY --from=build /app/dist /usr/share/nginx/html/frontend

# EXPOSE 8080

# HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
#     CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

# CMD ["nginx", "-g", "daemon off;"]


# ---------- Build Stage ----------
# FROM node:22-alpine AS build

# WORKDIR /app

# # Copy only dependency files first (for caching)
# COPY package.json package-lock.json ./

# # Install dependencies
# RUN npm ci --unsafe-perm

# # Copy remaining source code
# COPY . .

# # Fix binary permissions (tsc issue)
# RUN chmod -R 755 node_modules/.bin

# # Build the app
# RUN npm run build


# # ---------- Runtime Stage ----------
# FROM nginx:1.27-alpine

# # Copy nginx config
# COPY nginx.conf /etc/nginx/conf.d/default.conf

# # Copy built app from build stage
# COPY --from=build /app/dist /usr/share/nginx/html/frontend

# # Expose port
# EXPOSE 8080

# # Health check
# HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
#     CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

# # Start nginx
# CMD ["nginx", "-g", "daemon off;"]

FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    BASE_PATH=/

RUN apk add --no-cache curl

COPY package.json ./

RUN npm install --production=false

COPY . .

RUN chmod +x docker-entrypoint.sh

# Baked into the client by Vite during this step. Override per env: docker build --build-arg API_BASE_URL=https://other-backend... .
# On Azure Container Apps, runtime env `API_BASE_URL` still overrides this for api-runtime-config.json (see docker-entrypoint.sh).
ARG API_BASE_URL=https://qa-agent-backend.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io
ARG VITE_API_BASE_URL=
ENV API_BASE_URL=${API_BASE_URL} \
    VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

# App is served under /frontend/ (vite.config.ts base). Hitting / returns 404 and fails `curl -f`, which kills the task.
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/frontend/ || exit 1

EXPOSE 8080

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["npm", "run", "serve"]
