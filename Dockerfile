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
FROM node:22-alpine AS build

WORKDIR /app

# Copy only dependency files first (for caching)
COPY package.json package-lock.json ./

# Install dependencies
RUN npm ci --unsafe-perm

# Copy remaining source code
COPY . .

# Fix binary permissions (tsc issue)
RUN chmod -R 755 node_modules/.bin

# Build the app
RUN npm run build


# ---------- Runtime Stage ----------
FROM nginx:1.27-alpine

# Copy nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy built app from build stage
COPY --from=build /app/dist /usr/share/nginx/html/frontend

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

# Start nginx
CMD ["nginx", "-g", "daemon off;"]