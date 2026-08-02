# Build stage — pin Node 22 LTS (newer npm; fewer bundled CVEs in base image)
FROM node:22-alpine AS builder

RUN apk upgrade --no-cache

WORKDIR /app

# Copy package files
COPY package.json package-lock.json* ./

# Install all dependencies (including devDependencies for build)
RUN npm ci

# Copy source code
COPY . .

# Bake /sdlc-frontend asset paths into Vite build (must match ingress + runtime BASE_PATH)
ARG BASE_PATH=/sdlc-frontend
ENV NODE_ENV=production
ENV BASE_PATH=${BASE_PATH}

# Build client (Vite) and server (esbuild)
RUN npm run build

# Production stage — runtime only (no npm CLI; Trivy scans npm's bundled tar/glob/sigstore otherwise)
FROM node:22-alpine AS runner

RUN apk upgrade --no-cache

WORKDIR /app

# Copy package files
COPY package.json package-lock.json* ./

# Install production dependencies only, then remove npm (not needed at runtime; reduces Trivy findings)
RUN npm ci --omit=dev \
    && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules/npm /root/.npm

# Copy built output from builder
COPY --from=builder /app/dist ./dist

# Runtime config (DATABASE_URL, AGENT_*_URL, etc.) is injected by AKS/Helm env vars — not baked into the image.

# Application listens on PORT (default 8080 in container)
ENV NODE_ENV=production
ENV PORT=8080
ENV BASE_PATH=/sdlc-frontend

EXPOSE 8080

# Run the production server
CMD ["node", "dist/index.cjs"]
