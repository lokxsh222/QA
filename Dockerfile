# QA-Agent-Frontend — Vite build + nginx (static) on port 8080, app under /frontend/
#
# Build:  docker build -t qa-agent-frontend .
# Run:    docker run -p 8080:8080 -e API_BASE_URL=https://... qa-agent-frontend
#
# Use .dockerignore so host node_modules is not copied into the image (Linux exec bit / tsc).

# ---------- build ----------
FROM node:20-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG ACA_QA_BACKEND_URL=https://qa-agent-backend.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io
ARG VITE_APP_BASE=/qa-agent-frontend/frontend/
ARG VITE_API_BASE=
ARG VITE_BFF_ORIGIN=${ACA_QA_BACKEND_URL}
ARG API_BASE_URL=${ACA_QA_BACKEND_URL}
ENV VITE_APP_BASE=${VITE_APP_BASE} \
    VITE_API_BASE=${VITE_API_BASE} \
    VITE_BFF_ORIGIN=${VITE_BFF_ORIGIN} \
    API_BASE_URL=${API_BASE_URL}

RUN npm run build

# ---------- runtime ----------
FROM nginx:1.27-alpine

ARG API_BASE_URL=https://qa-agent-backend.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io
ENV API_BASE_URL=${API_BASE_URL}

RUN apk add --no-cache curl jq

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN sed -i 's/\r$//' /docker-entrypoint.sh && chmod +x /docker-entrypoint.sh

# Vite base matches ingress path /qa-agent-frontend/frontend/ (see VITE_APP_BASE).
COPY --from=build /app/dist/ /usr/share/nginx/html/qa-agent-frontend/frontend/

ENV RUNTIME_CONFIG_PATH=/usr/share/nginx/html/qa-agent-frontend/frontend/api-runtime-config.json

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/qa-agent-frontend/health || exit 1

EXPOSE 8080

ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
