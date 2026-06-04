# qa-agent-frontend Helm chart

Copy this folder to the GitOps repo at `helm/azure/qa-agent-frontend/` (see Jenkins `GITOPS_REPO_URL`).

## Critical ingress rule

Route the **entire** prefix `/qa-agent-frontend` to this service. Do not send `/qa-agent-frontend/frontend/` to a separate default-nginx backend while only `/qa-agent-frontend/health` hits this app—that causes the stock "Welcome to nginx!" page.

## App URL

`https://az-qa-aks.phtn.ai/qa-agent-frontend/frontend/` (login loads at SPA root)

## Service port

Container and Service **targetPort must be 8080** (nginx in the Docker image).
