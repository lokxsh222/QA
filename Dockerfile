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

ARG ACA_QA_BACKEND_URL=https://az-qa-aks.phtn.ai
ARG ACA_QA_BFF_UPSTREAM=https://qa-agent-backend.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io
ARG VITE_BASE=/qa-agent-frontend/frontend/
ARG VITE_API_BASE=
# Production: empty — browser calls /api/qa/... at gateway root; nginx proxies to BFF_UPSTREAM_URL.
ARG VITE_API_ROOT_PATH=
ARG VITE_BFF_ORIGIN=${ACA_QA_BACKEND_URL}
ARG API_BASE_URL=${ACA_QA_BACKEND_URL}
# Default ACA BFF (current QA); set to http://qa-agent-backend:8080 when AKS in-cluster BFF is current.
ARG BFF_UPSTREAM_URL=${ACA_QA_BFF_UPSTREAM}
ENV VITE_BASE=${VITE_BASE} \
    VITE_API_BASE=${VITE_API_BASE} \
    VITE_API_ROOT_PATH=${VITE_API_ROOT_PATH} \
    VITE_BFF_ORIGIN=${VITE_BFF_ORIGIN} \
    API_BASE_URL=${API_BASE_URL}

RUN npm run build

# ---------- runtime ----------
FROM nginx:1.27-alpine

ARG API_BASE_URL=https://az-qa-aks.phtn.ai
ARG ACA_QA_BFF_UPSTREAM=https://qa-agent-backend.wonderfulmeadow-636ac82e.centralus.azurecontainerapps.io
ARG BFF_UPSTREAM_URL=${ACA_QA_BFF_UPSTREAM}
ENV API_BASE_URL=${API_BASE_URL} \
    BFF_UPSTREAM_URL=${BFF_UPSTREAM_URL}

RUN apk add --no-cache curl jq gettext

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx/bff-proxy.conf.template /etc/nginx/templates/bff-proxy.conf.template
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh \
    && mkdir -p /etc/nginx/snippets

# Remove stock nginx welcome page so misrouted try_files cannot serve it.
RUN rm -f /usr/share/nginx/html/index.html /usr/share/nginx/html/50x.html

# Built assets use VITE_BASE (default /qa-agent-frontend/frontend/); files live under html/frontend/.
COPY --from=build /app/dist/ /usr/share/nginx/html/frontend/
RUN test -f /usr/share/nginx/html/frontend/index.html

ENV RUNTIME_CONFIG_PATH=/usr/share/nginx/html/frontend/api-runtime-config.json

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/qa-agent-frontend/health || exit 1

EXPOSE 8080

ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
