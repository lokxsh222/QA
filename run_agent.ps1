# PowerShell script to set environment variables and deploy the agent

# Set environment variables
$env:DEFAULT_VERTEXAI_PROJECT = "photon-ai-prj"
$env:DEFAULT_VERTEXAI_LOCATION = "us-central1"
$env:STAGING_BUCKET = "gs://photonaipro"
# $env:OPENAI_API_KEY = "your-api-key-here"  # Set this if needed

Write-Host "Environment variables set:" -ForegroundColor Green
Write-Host "  DEFAULT_VERTEXAI_PROJECT: $env:DEFAULT_VERTEXAI_PROJECT"
Write-Host "  DEFAULT_VERTEXAI_LOCATION: $env:DEFAULT_VERTEXAI_LOCATION"
Write-Host "  STAGING_BUCKET: env:STAGING_BUCKET"
Write-Host ""

# Navigate to project directory    
Set-Location $PSScriptRoot

Write-Host "Deploying agent..." -ForegroundColor Yellow
python deploy_agent.py

