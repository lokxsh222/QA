pipeline {
    agent any
      
    // Environment variables - Configure these in Jenkins credentials store
    environment {
        // Bitbucket Configuration
        BITBUCKET_REPO_URL = 'https://muthukumarsadhasivam@bitbucket.org/photonint/phtnai-agents.git'
        BITBUCKET_CREDENTIAL_ID = 'muthu-bitbucket-scopes'
        BITBUCKET_OAUTH_TOKEN_CREDENTIALS = 'bitbucket-build-status-oauth-cred'
        REPO_SLUG = 'phtnai-agents'
       
        // Azure Configuration - Using Jenkins Credentials
        AZURE_SUBSCRIPTION_ID = credentials('azure-subscription-id')
        AZURE_TENANT_ID = credentials('azure-tenant-id')
        AZURE_CLIENT_ID = credentials('azure-client-id')
        AZURE_CLIENT_SECRET = credentials('azure-client-secret')
        
        // Dynamic Azure Configuration based on branch
        DEPLOY_CONFIG = getBranchEnvironment()
        ACA_RESOURCE_GROUP = "${DEPLOY_CONFIG.resourceGroup}"
        ACA_ENVIRONMENT_NAME = "${DEPLOY_CONFIG.containerEnv}"
        DEPLOY_ENVIRONMENT = "${DEPLOY_CONFIG.environment}"
        
        // Dynamic ACR Configuration based on environment
        ACR_NAME = "${DEPLOY_CONFIG.acrName}"
        ACR_LOGIN_SERVER = "${ACR_NAME}.azurecr.io"
        ACR_CREDENTIALS_ID = "${DEPLOY_CONFIG.acrCredentialsId}"
        
        // Application Configuration
        APP_NAME = 'qa-agent-frontend'
        DOCKER_IMAGE_NAME = "${env.APP_NAME}"
        ACA_NAME = "${APP_NAME}"
        
        // Build Configuration
        DOCKERFILE_PATH = './Dockerfile'
        BUILD_CONTEXT = '.'
    }
    
    options {
        // Keep only last 10 builds
        buildDiscarder(logRotator(numToKeepStr: '10', artifactNumToKeepStr: '10'))
         
        // Add timestamps to console output
        timestamps()
        
        // Timeout for entire pipeline
        timeout(time: 1, unit: 'HOURS')
        
        // Disable concurrent builds for same branch
        disableConcurrentBuilds()
         
        // Skip default checkout
        skipDefaultCheckout(true)
    }
    
    parameters {
        booleanParam(
            name: 'SKIP_TESTS',
            defaultValue: false,
            description: 'Skip running tests'
        )
        booleanParam(
            name: 'FORCE_REBUILD',
            defaultValue: false,
            description: 'Force rebuild without using cache'
        )
        booleanParam(
            name: 'SKIP_AKS_DEPLOY',
            defaultValue: false,
            description: 'Skip AKS rollout (proxy_gateway_qa branch only)'
        )
        string(
            name: 'AKS_NAMESPACE',
            defaultValue: 'phtn-qa',
            description: 'Kubernetes namespace for qa-agent-frontend on AKS'
        )
        string(
            name: 'AKS_CLUSTER_NAME',
            defaultValue: 'az-qa-aks',
            description: 'AKS cluster name for QA (gateway host az-qa-aks.phtn.ai)'
        )
    }
    
    stages {
        stage('Checkout') {
            steps {
                script {
                    try {
                        echo "🔄 Checking out code from branch: ${env.BRANCH_NAME}"
                        checkout([
                            $class: 'GitSCM',
                            branches: [[name: "*/${env.BRANCH_NAME}"]],
                            doGenerateSubmoduleConfigurations: false,
                            extensions: [
                                [$class: 'CleanBeforeCheckout'],
                                [$class: 'CloneOption', depth: 1, noTags: false, shallow: true],
                                [$class: 'LocalBranch', localBranch: "${env.BRANCH_NAME}"]
                            ],
                            submoduleCfg: [],
                            userRemoteConfigs: [[
                                url: "${BITBUCKET_REPO_URL}",
                                credentialsId: "${BITBUCKET_CREDENTIAL_ID}"
                            ]]
                        ])
                        
                        // Get the commit SHA (short version - 7 characters)
                        env.COMMIT_SHA = sh(script: "git rev-parse --short HEAD", returnStdout: true).trim()
                        
                        // Set Docker image tag using commit SHA
                        env.DOCKER_IMAGE_TAG = env.COMMIT_SHA
                        env.DOCKER_FULL_IMAGE_NAME = "${ACR_LOGIN_SERVER}/${DOCKER_IMAGE_NAME}:${env.COMMIT_SHA}"
                        
                        // Set the build display name to the commit SHA
                        currentBuild.displayName = env.COMMIT_SHA
                        
                        echo "✅ Checkout successful - Commit SHA: ${env.COMMIT_SHA}"
                    } catch (Exception e) {
                        error "Checkout failed: ${e.message}"
                    }
                }
            }
        }
        
        stage('Environment Info') {
            steps {
                script {
                    echo "═══════════════════════════════════════════════════"
                    echo "🚀 SIMPLIFIED AUTO DEPLOYMENT MODE"
                    echo "═══════════════════════════════════════════════════"
                    echo "Branch Name: ${env.BRANCH_NAME}"
                    echo "Commit SHA: ${env.COMMIT_SHA}"
                    echo "Deploy Environment: ${DEPLOY_ENVIRONMENT}"
                    echo "Resource Group: ${ACA_RESOURCE_GROUP}"
                    echo "Container Environment: ${ACA_ENVIRONMENT_NAME}"
                    echo "Container App Name: ${ACA_NAME}"
                    echo "ACR Name: ${ACR_NAME}"
                    echo "ACR Login Server: ${ACR_LOGIN_SERVER}"
                    echo "Docker Image: ${env.DOCKER_FULL_IMAGE_NAME}"
                    echo "═══════════════════════════════════════════════════"
                }
            }
        }
        
        stage('Validate') {
            steps {
                script {
                    echo "✅ Validating configuration and prerequisites..."
                    
                    // Validate required files exist
                    if (!fileExists("${DOCKERFILE_PATH}")) {
                        error "❌ Dockerfile not found at ${DOCKERFILE_PATH}"
                    }
                    
                    // Validate Azure CLI installation
                    sh '''
                        if command -v az &> /dev/null; then
                            AZ_VERSION=$(az --version | head -n 1)
                            echo "✅ Azure CLI version: $AZ_VERSION"
                        else
                            echo "❌ Azure CLI is not installed"
                            exit 1
                        fi
                    '''
                    
                    // Validate Docker installation
                    sh '''
                        if command -v docker &> /dev/null; then
                            echo "✅ Docker version: $(docker --version)"
                        else
                            echo "❌ Docker is not installed"
                            exit 1
                        fi
                    '''
                }
            }
        }

        stage('Security Scan') {
            steps {
                script {
                    echo "🔒 Running security scans..."
                    
                    // Scan for secrets in code
                    sh '''
                        echo "Scanning for hardcoded secrets..."
                        # Add your secret scanning tool here
                    '''
                    
                    // Dependency vulnerability scan
                    sh '''
                        echo "Scanning dependencies for vulnerabilities..."
                        # Add dependency scanning here
                    '''
                }
            }
        }
        
        stage('Build Docker Image') {
            steps {
                script {
                    echo "🐳 Building Docker image..."
                    echo "📦 Image: ${env.DOCKER_FULL_IMAGE_NAME}"

                    def buildArgs = params.FORCE_REBUILD ? '--no-cache' : ''
                    
                    // Build Docker image tagged with commit SHA
                    sh """
                        docker build ${buildArgs} \
                            --build-arg BUILD_DATE=\$(date -u +'%Y-%m-%dT%H:%M:%SZ') \
                            --build-arg VCS_REF=${env.COMMIT_SHA} \
                            --build-arg COMMIT_SHA=${env.COMMIT_SHA} \
                            --build-arg BRANCH_NAME=${env.BRANCH_NAME} \
                            --label "branch=${env.BRANCH_NAME}" \
                            --label "commit=${env.COMMIT_SHA}" \
                            --label "commit.full=\$(git rev-parse HEAD)" \
                            -t ${env.DOCKER_FULL_IMAGE_NAME} \
                            -f ${DOCKERFILE_PATH} \
                            ${BUILD_CONTEXT}
                    """
                }
            }
        }

        stage('Verify nginx AKS routes') {
            steps {
                script {
                    echo "🔍 Verifying /qa-agent-frontend ingress routes in built image..."
                    sh """
                        chmod +x scripts/verify-nginx-aks-routes.sh
                        scripts/verify-nginx-aks-routes.sh ${env.DOCKER_FULL_IMAGE_NAME}
                    """
                }
            }
        }
        
        stage('Test') {
            when {
                expression { return !params.SKIP_TESTS }
            }
            steps {
                script {
                    echo "🧪 Running tests..."
                    
                    // Unit tests
                    sh '''
                        echo "Running unit tests..."
                        # Add your unit test commands here
                    '''
                    
                    // Integration tests
                    sh '''
                        echo "Running integration tests..."
                        # Add your integration test commands here
                    '''
                    
                    // Container security scan
                    sh """
                        echo "Scanning Docker image for vulnerabilities..."
                        # Add container scanning tool here
                    """
                }
            }
        }
        
        stage('Push to ACR') {
            steps {
                script {
                    echo "📤 Pushing Docker image to Azure Container Registry..."

                    // Login to Azure
                    sh """
                        az login --service-principal \
                            --username ${AZURE_CLIENT_ID} \
                            --password ${AZURE_CLIENT_SECRET} \
                            --tenant ${AZURE_TENANT_ID}
                        
                        az account set --subscription ${AZURE_SUBSCRIPTION_ID}
                    """

                    // Login to ACR using dynamic credentials
                    withCredentials([usernamePassword(credentialsId: "${ACR_CREDENTIALS_ID}", usernameVariable: 'ACR_USERNAME', passwordVariable: 'ACR_PASSWORD')]) {
                        sh """
                            az acr login --name ${ACR_NAME} --username ${ACR_USERNAME} --password ${ACR_PASSWORD}
                        """

                        // Push image tagged with commit SHA
                        sh """
                            docker push ${env.DOCKER_FULL_IMAGE_NAME}
                        """
                    }

                    echo "✅ Image pushed successfully: ${env.DOCKER_FULL_IMAGE_NAME}"
                    echo "📝 Tagged with commit SHA: ${env.COMMIT_SHA}"
                    if (env.BRANCH_NAME == 'proxy_gateway_qa') {
                        echo "🎯 AKS rollout: ./scripts/aks-rollout-frontend.sh ${params.AKS_NAMESPACE} ${env.DOCKER_FULL_IMAGE_NAME}"
                    }
                }
            }
        }

        stage('Deploy to AKS QA') {
            when {
                allOf {
                    expression { env.BRANCH_NAME == 'proxy_gateway_qa' }
                    expression { return !params.SKIP_AKS_DEPLOY }
                }
            }
            steps {
                script {
                    echo "🚀 Rolling AKS deployment to ${env.DOCKER_FULL_IMAGE_NAME}"
                    sh """
                        az login --service-principal \
                            --username ${AZURE_CLIENT_ID} \
                            --password ${AZURE_CLIENT_SECRET} \
                            --tenant ${AZURE_TENANT_ID}
                        az account set --subscription ${AZURE_SUBSCRIPTION_ID}
                        az aks install-cli 2>/dev/null || true
                        az aks get-credentials \
                            --resource-group ${ACA_RESOURCE_GROUP} \
                            --name ${params.AKS_CLUSTER_NAME} \
                            --overwrite-existing
                        chmod +x scripts/aks-rollout-frontend.sh
                        ./scripts/aks-rollout-frontend.sh ${params.AKS_NAMESPACE} ${env.DOCKER_FULL_IMAGE_NAME}
                    """
                }
            }
        }

        stage('Verify AKS gateway routes') {
            when {
                allOf {
                    expression { env.BRANCH_NAME == 'proxy_gateway_qa' }
                    expression { return !params.SKIP_AKS_DEPLOY }
                }
            }
            steps {
                script {
                    echo "🔍 Smoke test https://az-qa-aks.phtn.ai/qa-agent-frontend*"
                    sh '''
                        set -e
                        code_redirect=$(curl -s -o /dev/null -w "%{http_code}" "https://az-qa-aks.phtn.ai/qa-agent-frontend")
                        test "$code_redirect" = "302" || { echo "Expected 302 on /qa-agent-frontend, got $code_redirect"; exit 1; }
                        code_spa=$(curl -s -o /dev/null -w "%{http_code}" "https://az-qa-aks.phtn.ai/qa-agent-frontend/frontend/")
                        test "$code_spa" = "200" || { echo "Expected 200 on /qa-agent-frontend/frontend/, got $code_spa"; exit 1; }
                        curl -fsS "https://az-qa-aks.phtn.ai/qa-agent-frontend/health" | grep -q '"status":"ok"'
                        echo "AKS gateway smoke tests passed"
                    '''
                }
            }
        }
        
        stage('Auto Deploy to Azure Container Apps') {
            steps {
                script {
                    echo "🚀 AUTO DEPLOYMENT - Deploying automatically without approval..."
                    echo "📦 Image: ${env.DOCKER_FULL_IMAGE_NAME}"
                    echo "📝 Commit: ${env.COMMIT_SHA}"
                    echo "🏗️  Resource Group: ${ACA_RESOURCE_GROUP}"
                    echo "🌍 Environment: ${ACA_ENVIRONMENT_NAME}"
                    echo "📦 ACR: ${ACR_NAME}"
                    
                    // Use dynamic ACR credentials
                    withCredentials([usernamePassword(credentialsId: "${ACR_CREDENTIALS_ID}", usernameVariable: 'ACR_USERNAME', passwordVariable: 'ACR_PASSWORD')]) {
                        // Check if Container App exists
                        def appExists = sh(
                            script: """
                                az containerapp show \
                                    --name ${ACA_NAME} \
                                    --resource-group ${ACA_RESOURCE_GROUP} \
                                    --query 'name' -o tsv 2>/dev/null || echo 'notfound'
                            """,
                            returnStdout: true
                        ).trim()
                        
                        if (appExists == 'notfound') {
                            echo "📦 Creating new Container App: ${ACA_NAME}"
                            sh """
                                az containerapp create \
                                    --name ${ACA_NAME} \
                                    --resource-group ${ACA_RESOURCE_GROUP} \
                                    --environment ${ACA_ENVIRONMENT_NAME} \
                                    --image ${env.DOCKER_FULL_IMAGE_NAME} \
                                    --registry-server ${ACR_LOGIN_SERVER} \
                                    --registry-username ${ACR_USERNAME} \
                                    --registry-password ${ACR_PASSWORD} \
                                    --target-port 8080 \
                                    --ingress external \
                                    --min-replicas 1 \
                                    --max-replicas 10 \
                                    --cpu 0.5 \
                                    --memory 1.0Gi \
                                    --env-vars \
                                        AZURE_ENVIRONMENT=${DEPLOY_ENVIRONMENT} \
                                        COMMIT_SHA=${env.COMMIT_SHA} \
                                        BRANCH_NAME=${env.BRANCH_NAME} \
                                    --tags \
                                        environment=${DEPLOY_ENVIRONMENT} \
                                        branch=${env.BRANCH_NAME} \
                                        commit=${env.COMMIT_SHA} \
                                        managed-by=jenkins \
                                        deployment-mode=auto
                            """
                        } else {
                            echo "🔄 Updating existing Container App: ${ACA_NAME}"
                            sh """
                                az containerapp update \
                                    --name ${ACA_NAME} \
                                    --resource-group ${ACA_RESOURCE_GROUP} \
                                    --image ${env.DOCKER_FULL_IMAGE_NAME} \
                                    --set-env-vars \
                                        AZURE_ENVIRONMENT=${DEPLOY_ENVIRONMENT} \
                                        COMMIT_SHA=${env.COMMIT_SHA} \
                                        BRANCH_NAME=${env.BRANCH_NAME}
                            """
                        }
                        
                        // Get the application URL
                        def appUrl = sh(
                            script: """
                                az containerapp show \
                                    --name ${ACA_NAME} \
                                    --resource-group ${ACA_RESOURCE_GROUP} \
                                    --query 'properties.configuration.ingress.fqdn' -o tsv
                            """,
                            returnStdout: true
                        ).trim()
                        
                        echo "✅ Auto deployment successful!"
                        echo "🌐 Application URL: https://${appUrl}"
                        
                        // Store URL for later stages
                        env.APP_URL = "https://${appUrl}"
                    }
                }
            }
        }
        
        stage('Configure ACR Registry for Container App') {
            steps {
                script {
                    echo "🔧 Ensuring ACR registry credentials are configured..."
                    withCredentials([usernamePassword(credentialsId: "${ACR_CREDENTIALS_ID}", usernameVariable: 'ACR_USERNAME', passwordVariable: 'ACR_PASSWORD')]) {
                        sh """
                            az containerapp registry set \
                                --name ${ACA_NAME} \
                                --resource-group ${ACA_RESOURCE_GROUP} \
                                --server ${ACR_LOGIN_SERVER} \
                                --username ${ACR_USERNAME} \
                                --password ${ACR_PASSWORD}
                        """
                    }
                    echo "✅ ACR registry credentials configured successfully"
                }
            }
        }
        
        stage('Health Check') {
            when {
                expression {
                    return env.APP_URL != null
                }
            }
            options {
                timeout(time: 2, unit: 'MINUTES')
            }
            steps {
                script {
                    echo "🏥 Performing health check (ACA + AKS path prefixes)..."
                    retry(5) {
                        sleep(time: 10, unit: 'SECONDS')
                        sh """
                            curl -fsS --max-time 10 "${env.APP_URL}/qa-agent-frontend/health" | grep -q '"status":"ok"' || \
                            curl -fsS --max-time 10 "${env.APP_URL}/healthz" | grep -q ok || \
                            curl -fsS -o /dev/null --max-time 10 "${env.APP_URL}/frontend/" || \
                            exit 1
                        """
                    }
                    echo "✅ Health check passed!"
                }
            }
        }

        /*stage('Smoke Tests') {
            when {
                expression { 
                    return env.APP_URL != null && !params.SKIP_TESTS
                }
            }
            steps {
                script {
                    echo "💨 Running smoke tests..."
                    
                    sh """
                        echo "Testing application availability..."
                        curl -f -s ${env.APP_URL}/ > /dev/null
                        echo "All smoke tests passed!"
                    """
                }
            }
        }*/
    }
    
    post {
        always {
            script {
                try {
                    // Post build status to Bitbucket
                    def commitSha   = sh(script: "git rev-parse --short HEAD", returnStdout: true).trim()
                    def buildState  = (currentBuild.result == 'SUCCESS') ? 'SUCCESSFUL' : 'FAILED'
                    def description = buildState == 'SUCCESSFUL' ? 'Auto deployment succeeded' : 'Auto deployment failed'
    
                    withCredentials([string(credentialsId: env.BITBUCKET_OAUTH_TOKEN_CREDENTIALS, variable: 'OAUTH_TOKEN')]) {
                        bitbucketStatusNotify(
                            buildState: buildState,
                            buildDescription: description,
                            buildKey: commitSha,
                            buildName: "Auto Deploy #${commitSha}",
                            commitId: commitSha,
                            credentialsId: env.BITBUCKET_OAUTH_TOKEN_CREDENTIALS,
                            repoSlug: env.REPO_SLUG
                        )
                    }
                } catch (Exception e) {
                    echo "Error posting status to Bitbucket: ${e.message}"
                }
            }
        }
    }
} 

/**
 * Simplified 3-Environment Configuration
 * Returns environment-specific configuration for dev, QA, and hello-world-prod
 */
def getBranchEnvironment() {
    def branch = env.BRANCH_NAME

    if (branch == 'QA-Agent-Frontend') {
        return [
            environment: 'dev',
            resourceGroup: 'rg-phtnai-dev',
            containerEnv: 'phtnai-containerapps-env-dev',
            acrName: 'phtnaiacrdev',
            acrCredentialsId: 'azure-acr-credentials-dev'
        ]
    } else if (branch == 'proxy_gateway_qa') {
        return [
            environment: 'qa',
            resourceGroup: 'rg-phtnai-qa',
            containerEnv: 'phtnai-containerapps-env-qa',
            acrName: 'phtnaiacrqa',
            acrCredentialsId: 'azure-acr-credentials-qa'
        ]
    } else if (branch == 'demo') {
        return [
            environment: 'demo',
            resourceGroup: 'rg-phtnai-demo',
            containerEnv: 'phtnai-containerapps-env-demo',
            acrName: 'phtnaiacrdemo',
            acrCredentialsId: 'azure-acr-credentials-demo'
        ]
    }
}