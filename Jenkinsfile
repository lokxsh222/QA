
pipeline {
    agent { label 'ephemeral' }

    // Environment variables - Configure these in Jenkins credentials store
    environment {
        // Bitbucket Configuration
        BITBUCKET_REPO_URL = 'https://muthukumarsadhasivam@bitbucket.org/photonint/phtnai-agents.git'
        BITBUCKET_CREDENTIAL_ID = 'muthu-bitbucket-scopes'
        BITBUCKET_OAUTH_TOKEN_CREDENTIALS = 'bitbucket-build-status-oauth-cred-secret'
        REPO_SLUG = 'phtnai-agents'
        // EMAIL_RECIPIENTS    = 'sanjaikanth.jayakandan@photon.com'


        // Application Configuration - Fixed for ACR/Pod naming
        APP_NAME = 'qa-agent-frontend'
        DOCKER_IMAGE_NAME = "${env.APP_NAME}"
        
        // ⚙️ SERVICE & CLOUD CONFIGURATION - Edit these values as needed
        // For manual Jenkins trigger, update these pipeline values here
        CLOUD_PROVIDER = 'azure'
        SERVICE_TO_DEPLOY = 'qa-agent-frontend'

        // SonarQube Configuration
       /* SONAR_SCANNER_HOME   = tool 'sonarqube-scanner'
        SONAR_HOST_URL = "https://mars.phtn.ai/sonarqube/"
        SONAR_PROJECT_KEY = 'phtnai-middleware-core'*/  

        // Gitops Configuration       
        GITOPS_REPO_URL = 'https://bitbucket.org/photonint/infra-repo.git'
        GITOPS_BRANCH = 'argocd-deployments'
        GITOPS_CREDENTIALS_ID = 'muthu-bitbucket-scopes'

        // Azure Configuration - Using Jenkins Credentials
        AZURE_CREDENTIALS_ID = 'az-slave-credentials'

        // Dynamic Azure Configuration based on branch
        DEPLOY_CONFIG = getBranchEnvironment()
        DEPLOY_ENVIRONMENT = "${DEPLOY_CONFIG.environment}"
        AKS_RESOURCE_GROUP = "${DEPLOY_CONFIG.resourceGroup}"

        // Dynamic ACR Configuration based on environment
        ACR_NAME = "${DEPLOY_CONFIG.acrName}"
        ACR_LOGIN_SERVER = "${ACR_NAME}.azurecr.io"
        ACR_CREDENTIALS_ID = "${DEPLOY_CONFIG.acrCredentialsId}"


        // Build Configuration
        DOCKERFILE_PATH = './Dockerfile'
        BUILD_CONTEXT = '.'

        // Trivy Report Configuration
        TRIVY_IMAGE_REPORT_NAME = 'trivy-image-report.html'
        IMAGE_NAME = "phtnaiaks.azurecr.io/qa-agent-frontend"
        IMAGE_NAME_SAFE = "qa-agent-frontend"
        // Tools Configuration
        TOOLS_BIN_PATH = "${env.HOME}/.local/bin"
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
                        
                        // Get the commit message
                        env.COMMIT_MSG = sh(script: "git log --format=%B -n 1", returnStdout: true).trim()
                        
                        // Set Docker image tag using commit SHA
                        env.DOCKER_IMAGE_TAG = env.COMMIT_SHA
                        env.DOCKER_FULL_IMAGE_NAME = "${ACR_LOGIN_SERVER}/${DOCKER_IMAGE_NAME}:${env.COMMIT_SHA}"

                        // Set the build display name to the commit SHA
                        currentBuild.displayName = env.COMMIT_SHA

                        echo "✅ Checkout successful - Commit SHA: ${env.COMMIT_SHA}"
                        echo "📝 Commit Message: ${env.COMMIT_MSG}"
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
                    echo "🌍 Cloud Provider: ${CLOUD_PROVIDER}"
                    echo "📦 Service to Deploy: ${SERVICE_TO_DEPLOY}"
                    echo "📦 App Name (ACR/Pod): ${APP_NAME}"
                    echo "Deploy Environment: ${DEPLOY_ENVIRONMENT}"
                    echo "AKS Resource Group: ${AKS_RESOURCE_GROUP}"
                    echo "ACR Name: ${ACR_NAME}"
                    echo "ACR Login Server: ${ACR_LOGIN_SERVER}"
                    echo "Docker Image: ${env.DOCKER_FULL_IMAGE_NAME}"
                    echo "Helm Chart Path: helm/${CLOUD_PROVIDER}/${SERVICE_TO_DEPLOY}"
                    echo "═══════════════════════════════════════════════════"
                }
            }
        }

        stage('Validate & Governance') {
            steps {
                script {
                    echo "🔍 Starting validation, governance & tool setup..."

                    // ==========================================
                    // 1️⃣ Capture Commit Details
                    // ==========================================
                    env.COMMIT_MSG = sh(
                        script: "git log -1 --pretty=%B",
                        returnStdout: true
                    ).trim()

                    echo "📝 Commit Message: ${env.COMMIT_MSG}"

                    // ==========================================
                    // 2️⃣ GitOps Commit Detection
                    // ==========================================
                    def gitopsKeywords = [
                        'Update image to',
                        'Automated deployment',
                        'Updated by pipeline'
                    ]

                    def isGitOpsCommit = gitopsKeywords.any { keyword ->
                        env.COMMIT_MSG.contains(keyword)
                    }

                    if (isGitOpsCommit) {
                        echo "⏭️ Skipping pipeline - Detected GitOps automation commit"
                        echo "ℹ️ This commit was created by the pipeline itself to update Helm values"
                        echo "ℹ️ Skipping build to prevent infinite loop"
                        currentBuild.result = 'ABORTED'
                        currentBuild.description = "⏭️ Skipped - GitOps commit"
                        error("Pipeline skipped - GitOps automation commit detected")
                    }

                    echo "✅ Regular commit detected - Continuing..."

                    // ==========================================
                    // 3️⃣ Validate Required Files
                    // ==========================================
                    if (!fileExists("${DOCKERFILE_PATH}")) {
                        error "❌ Dockerfile not found at ${DOCKERFILE_PATH}"
                    }
                    echo "✅ Dockerfile exists"

                    // ==========================================
                    // 4️⃣ Validate Azure CLI
                    // ==========================================
                    sh '''
                        if command -v az > /dev/null 2>&1; then
                            echo "✅ Azure CLI: $(az --version | head -n1)"
                        else
                            echo "❌ Azure CLI is not installed"
                            exit 1
                        fi
                    '''

                    // ==========================================
                    // 5️⃣ Validate Docker
                    // ==========================================
                    sh '''
                        if command -v docker > /dev/null 2>&1; then
                            echo "✅ Docker: $(docker --version)"
                        else
                            echo "❌ Docker is not installed"
                            exit 1
                        fi
                    '''

                    // ==========================================
                    // 6️⃣ DevOps File Governance
                    // ==========================================
                    /*script {
                        echo "🔍 Checking last 10 commits for Jenkinsfile changes..."

                        def commitsRaw = sh(
                            script: "git log -n 10 --pretty=format:'%H %ae' --Jenkinsfile",
                            returnStdout: true
                        ).trim()

                        if (!commitsRaw) {
                            echo "No commits found"
                            return
                        }

                        def commits = commitsRaw.split("\n")

                        def allowedUsers = ["mopuri.sharath@photon.com"]
                        def invalidUsers = []

                        commits.each { line ->
                            def parts = line.split(" ")
                            if (parts.size() < 2) {
                                return
                            }

                            def commit = parts[0]
                            def author = parts[1].toLowerCase()

                            if (!allowedUsers.contains(author)) {
                                invalidUsers.add(author)
                            }
                        }

                        if (invalidUsers) {
                            error "❌ Unauthorized Jenkinsfile changes by: ${invalidUsers.unique()}"
                        }

                        echo "✅ All Jenkinsfile changes are authorized"
                    }*/
                    // ==========================================
                    // 7️⃣ Setup Required Tools
                    // ==========================================
                    sh '''
                        set -e

                        mkdir -p ${TOOLS_BIN_PATH}
                        export PATH=${TOOLS_BIN_PATH}:$PATH

                        echo ""
                        echo "⚙️ Installing / Verifying kubectl, helm, yq"
                        echo ""

                        # ---------- KUBECTL ----------
                        if ! command -v kubectl >/dev/null 2>&1; then
                            echo "📦 Installing kubectl..."
                            KUBECTL_VERSION=$(curl -L -s https://dl.k8s.io/release/stable.txt)
                            curl -LO "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/amd64/kubectl"
                            chmod +x kubectl
                            mv kubectl ${TOOLS_BIN_PATH}/kubectl
                        fi
                        echo "✅ kubectl: $(kubectl version --client --short 2>/dev/null || kubectl version --client | head -n1)"

                        # ---------- HELM ----------
                        if ! command -v helm >/dev/null 2>&1; then
                            echo "📦 Installing helm..."
                            curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | HELM_INSTALL_DIR=${TOOLS_BIN_PATH} bash
                        fi
                        echo "✅ helm: $(helm version --short 2>/dev/null || helm version | head -n1)"

                        # ---------- YQ ----------
                        if ! command -v yq >/dev/null 2>&1; then
                            echo "📦 Installing yq..."
                            YQ_VERSION=$(curl -s https://api.github.com/repos/mikefarah/yq/releases/latest | grep -o '"tag_name": "[^"]*' | cut -d'"' -f4)
                            curl -L "https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}/yq_linux_amd64" -o ${TOOLS_BIN_PATH}/yq
                            chmod +x ${TOOLS_BIN_PATH}/yq
                        fi
                        echo "✅ yq: $(yq --version)"

                        echo ""
                        echo "🎉 All validations, governance & tool setup completed successfully."
                    '''
                }
            }
        }

        /* stage('Run Pytest') {
            when {
                expression { 
                    return !params.SKIP_TESTS
                }
            }

            steps {
                script {
                    echo "🧪 Creating virtual environment and running pytest..."

                    sh """
                        set -e

                        echo "Creating virtual environment..."
                        python3 -m venv venv

                        echo "Activating virtual environment..."
                        . venv/bin/activate

                        echo "Upgrading pip..."
                        pip install --upgrade pip

                        echo "Installing project dependencies..."
                        pip install -r requirements.txt

                        echo "Installing pytest..."
                        pip install pytest

                        echo "Running pytest..."
                        pytest -v tests/

                        echo "Pytest execution completed successfully!"
                    """
                }
            }
        }*/
        /*stage('SonarQube Analysis') {
            when {
                expression { env.BRANCH_NAME == 'develop' }
            }
            steps {
                withSonarQubeEnv('sonarqube-scanner') {
                    sh '''
                        $SONAR_SCANNER_HOME/bin/sonar-scanner \
                        -Dsonar.projectKey=$SONAR_PROJECT_KEY \
                        -Dsonar.sources=. \
                        -Dsonar.host.url=$SONAR_HOST_URL \
                        -Dsonar.projectVersion=1.0.$BUILD_ID
                    '''
                }
            }
        }
        stage('Quality Gate Check') {
            when {
                expression { env.BRANCH_NAME == 'develop' }
            }
            steps {
                script {
                    echo "🚪 Waiting for SonarQube Quality Gate status..."
                    
                    try {
                        // Wait for SonarQube background task to complete and validate quality gate
                        timeout(time: 5, unit: 'MINUTES') {
                            def qualityGate = waitForQualityGate()
                            
                            if (qualityGate.status == 'OK') {
                                echo "✅ Quality Gate PASSED"
                                echo "📊 Analysis: ${qualityGate.status}"
                            } else {
                                echo "❌ Quality Gate FAILED: ${qualityGate.status}"
                                error "Quality Gate did not pass. Status: ${qualityGate.status}"
                            }
                        }
                    } catch (Exception e) {
                        if (e.message?.contains('Quality Gate')) {
                            echo "❌ Quality Gate check failed: ${e.message}"
                            error "Quality Gate validation failed"
                        } else {
                            echo "⚠️ Quality Gate check timeout or error: ${e.message}"
                            echo "Proceeding with deployment..."
                        }
                    }
                }
            }
        }*/
        stage('Build Docker Image') {
            steps {
                script {
                    echo "🐳 Building Docker image..."
                    echo "📦 Image: ${env.DOCKER_FULL_IMAGE_NAME}"

                    def buildArgs = ''  // Standard build with cache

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

                    // Display Docker image size
                    echo "\n📊 Docker Image Size Information:"
                    echo "═══════════════════════════════════════════════════"
                    sh """
                        set +x
                        IMAGE_SIZE=\$(docker images --format "{{.Repository}}:{{.Tag}} {{.Size}}" | grep "${env.DOCKER_FULL_IMAGE_NAME}" | awk '{print \$2}')
                        echo "📦 Image: ${env.DOCKER_FULL_IMAGE_NAME}"
                        echo "💾 Size: \$IMAGE_SIZE"
                        echo "═══════════════════════════════════════════════════"
                    """
                }
            }
        }
        /*stage('Run Trivy Scanner') {
            steps {
                script {
                    echo "🔒 Running Trivy security scans (reports only, non-blocking)..."
                    echo "📦 Scanning image: ${env.DOCKER_FULL_IMAGE_NAME}"

                    def timestamp = new Date().format("dd-MMM-yyyy_HH:mm")
                    env.TRIVY_IMAGE_REPORT_NAME = "${IMAGE_NAME_SAFE}_trivy_image_${timestamp}.html"
                    env.TRIVY_IMAGE_REPORT_PDF = "${env.TRIVY_IMAGE_REPORT_NAME.replace('.html', '.pdf')}"

                    sh """
                        set -e

                        wget -q -O html.tpl https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/html.tpl || true

                        echo "🔍 Generating Docker image vulnerability report (HTML)..."
                        trivy image \\
                            --exit-code 0 \\
                            --format template \\
                            --template "@html.tpl" \\
                            -o "${env.TRIVY_IMAGE_REPORT_NAME}" \\
                            "${env.DOCKER_FULL_IMAGE_NAME}"

                        if command -v wkhtmltopdf > /dev/null 2>&1; then
                            wkhtmltopdf "${env.TRIVY_IMAGE_REPORT_NAME}" "${env.TRIVY_IMAGE_REPORT_PDF}" || echo "⚠️ PDF generation skipped"
                        else
                            echo "⚠️ wkhtmltopdf not available, skipping PDF generation"
                        fi

                        echo "✅ Trivy HTML/PDF reports generated"
                    """

                    echo "📎 Archiving Trivy report artifacts..."
                    archiveArtifacts artifacts: "${env.TRIVY_IMAGE_REPORT_NAME}", fingerprint: true
                    if (fileExists(env.TRIVY_IMAGE_REPORT_PDF)) {
                        archiveArtifacts artifacts: "${env.TRIVY_IMAGE_REPORT_PDF}", fingerprint: true
                    } else {
                        echo "ℹ️ PDF not present, skipping PDF artifact"
                    }
                }
            }
        }
        stage('Validate Scanner Report') {
            steps {
                script {
                    echo "🔒 Validating scanner results — checking vulnerabilities"
                    echo "📦 Image: ${env.DOCKER_FULL_IMAGE_NAME}"

                    // Generate one quiet JSON report and parse counts from it.
                    // This avoids false positives from log text and command traces.
                    sh """
                        set -e
                        trivy image --scanners vuln --exit-code 0 --quiet --format json "${env.DOCKER_FULL_IMAGE_NAME}" > trivy-validation.json
                    """

                    def criticalCount = sh(
                        script: '''python3 -c 'import json; d=json.load(open("trivy-validation.json")); print(sum(1 for r in d.get("Results", []) for v in (r.get("Vulnerabilities") or []) if v.get("Severity") == "CRITICAL"))' ''',
                        returnStdout: true
                    ).trim().toInteger()

                    def highCount = sh(
                        script: '''python3 -c 'import json; d=json.load(open("trivy-validation.json")); print(sum(1 for r in d.get("Results", []) for v in (r.get("Vulnerabilities") or []) if v.get("Severity") == "HIGH"))' ''',
                        returnStdout: true
                    ).trim().toInteger()

                    def mediumCount = sh(
                        script: '''python3 -c 'import json; d=json.load(open("trivy-validation.json")); print(sum(1 for r in d.get("Results", []) for v in (r.get("Vulnerabilities") or []) if v.get("Severity") == "MEDIUM"))' ''',
                        returnStdout: true
                    ).trim().toInteger()

                    def hasHighMedium = (highCount + mediumCount) > 0

                    echo "🔍 Summary: CRITICAL=${criticalCount}, HIGH=${highCount}, MEDIUM=${mediumCount}"

                    // If any CRITICAL, HIGH, or MEDIUM vulnerabilities exist, require manual approval
                    def hasCriticalHighMedium = (criticalCount + highCount + mediumCount) > 0

                    if (hasCriticalHighMedium) {
                        echo "\n⚠️  CRITICAL/HIGH/MEDIUM vulnerabilities detected! Requesting manual approval..."

                        sh """
                            echo "\n📋 Vulnerability Details:"
                            echo "═══════════════════════════════════════════════════"
                            trivy image --severity CRITICAL,HIGH,MEDIUM --exit-code 0 --format table "${env.DOCKER_FULL_IMAGE_NAME}"
                            echo "═══════════════════════════════════════════════════"
                        """

                        // Get vulnerability summary
                        def vulnDetails = "CRITICAL: ${criticalCount}, HIGH: ${highCount}, MEDIUM: ${mediumCount}"

                        echo "🔍 Summary: ${vulnDetails}"

                        // Manual approval step
                        def approvalMessage = """
                        ⚠️  TRIVY VULNERABILITY APPROVAL REQUIRED
                        
                        📦 Image: ${env.DOCKER_FULL_IMAGE_NAME}
                        🏷️  Tag: ${env.COMMIT_SHA}
                        🌿 Branch: ${env.BRANCH_NAME}
                        
                        🔍 Vulnerability Summary:
                        ${vulnDetails}
                        
                        The image contains CRITICAL/HIGH/MEDIUM severity vulnerabilities.
                        Please review the detailed report above and approve to proceed.
                        """.stripIndent()

                        try {
                            def approver = timeout(time: 30, unit: 'MINUTES') {
                                input message: approvalMessage,
                                      ok: '✅ Approve & Continue',
                                      submitter: 'devops-team,helm-admins,deployment-approvers'
                            }

                            echo "✅ Trivy vulnerabilities approved by: ${approver}"
                            echo "🚀 Proceeding with deployment despite CRITICAL/HIGH/MEDIUM vulnerabilities..."
                            currentBuild.description = "⚠️  Deployed with CRITICAL/HIGH/MEDIUM vulnerabilities (approved)"
                        } catch (err) {
                            echo "❌ Trivy approval rejected or timed out"
                            echo "⏹️  Pipeline stopped - deployment cancelled"
                            currentBuild.result = 'ABORTED'
                            currentBuild.description = "❌ Trivy approval rejected/timeout"
                            error("Trivy vulnerability approval was rejected or timed out after 30 minutes")
                        }
                    } else {
                        echo "✅ Trivy gate passed (no CRITICAL/HIGH/MEDIUM vulnerabilities)"
                    }
                }
            }
        }*/
        stage('Push to ACR') {
            steps {
                script {
                    echo "📤 Pushing Docker image to Azure Container Registry..."

                    // Use Azure Service Principal credentials (bundled in az-slave-credentials)
                    // The azureServicePrincipal binding automatically provides:
                    // AZURE_CLIENT_ID, AZURE_CLIENT_SECRET, AZURE_TENANT_ID, AZURE_SUBSCRIPTION_ID
                    withCredentials([azureServicePrincipal(credentialsId: "${AZURE_CREDENTIALS_ID}")]) {
                        // Login to Azure using bundled credentials from az-slave-credentials
                        sh """
                            az login --service-principal \
                                --username \${AZURE_CLIENT_ID} \
                                --password \${AZURE_CLIENT_SECRET} \
                                --tenant \${AZURE_TENANT_ID}
                            
                            az account set --subscription \${AZURE_SUBSCRIPTION_ID}
                            
                            echo "✅ Azure login successful"
                            echo "📋 Subscription: \${AZURE_SUBSCRIPTION_ID}"
                        """

                        // Login to ACR using Azure service principal (no separate ACR credentials needed)
                        sh """
                            az acr login --name ${ACR_NAME}
                        """

                        // Push image tagged with commit SHA
                        sh """
                            docker push ${env.DOCKER_FULL_IMAGE_NAME}
                        """
                    }

                    echo "✅ Image pushed successfully: ${env.DOCKER_FULL_IMAGE_NAME}"
                    echo "📝 Tagged with commit SHA: ${env.COMMIT_SHA}"
                }
            }
        }
        stage('Update GitOps Helm Values') {
            steps {
                script {
                    echo "🔄 Updating Helm values in GitOps repository..."

                    def deployTargets = getDeploymentTargetsByBranch(env.BRANCH_NAME)
                    def deployTargetsStr = deployTargets.collect { t -> "${t.environment}:${t.resourceGroup}" }.join(' ')

                    echo "🌍 Deployment targets: ${deployTargetsStr}"

                    withCredentials([usernamePassword(
                        credentialsId: "${GITOPS_CREDENTIALS_ID}",
                        usernameVariable: 'BB_USER',
                        passwordVariable: 'BB_PASS'
                    )]) {

                        sh """
                            set -e
                            
                            # Ensure tools are in PATH
                            export PATH=${env.HOME}/.local/bin:\$PATH

                            IMAGE_TAG='${env.COMMIT_SHA}'
                            IMAGE_REPO='${ACR_LOGIN_SERVER}/${DOCKER_IMAGE_NAME}'
                            CP='${CLOUD_PROVIDER}'
                            SVC='${SERVICE_TO_DEPLOY}'
                            DEPLOY_TARGETS='${deployTargetsStr}'
                            
                            # GitOps repo details
                            GITOPS_REPO_URL='${GITOPS_REPO_URL}'
                            GITOPS_BRANCH='${GITOPS_BRANCH}'
                            
                            # Extract domain and path from GITOPS_REPO_URL (remove https:// and .git)
                            REPO_DOMAIN=\$(echo "\$GITOPS_REPO_URL" | sed 's|https://||g; s|\\.git\$||g')

                            echo "📦 Repository: \$IMAGE_REPO"
                            echo "🏷 Tag: \$IMAGE_TAG"
                            echo "☁️ Cloud Provider: \$CP"
                            echo "🔧 Service: \$SVC"
                            echo "🌍 Deployment Targets: \$DEPLOY_TARGETS"
                            echo "🌳 GitOps Repo: \$GITOPS_REPO_URL"
                            echo "🌳 GitOps Branch: \$GITOPS_BRANCH"


                            rm -rf gitops-manifest

                            echo "📥 Cloning GitOps repository..."
                            # Extract username and remove dot (Bitbucket username is muthukumarsadhasivam, not muthukumar.sadhasivam)
                            # Based on checkout URL: https://muthukumarsadhasivam@bitbucket.org/...
                            BB_USERNAME=\$(echo "\$BB_USER" | cut -d'@' -f1 | tr -d '.')
                            
                            # URL-encode username and password to handle special characters
                            BB_USERNAME_ENCODED=\$(python3 -c "import urllib.parse; import sys; print(urllib.parse.quote(sys.argv[1]))" "\$BB_USERNAME")
                            BB_PASS_ENCODED=\$(python3 -c "import urllib.parse; import sys; print(urllib.parse.quote(sys.argv[1]))" "\$BB_PASS")
                            
                            # Clone GitOps repository WITH credentials
                            git clone https://\${BB_USERNAME_ENCODED}:\${BB_PASS_ENCODED}@\$REPO_DOMAIN.git gitops-manifest 2>&1 | sed "s:\${BB_PASS_ENCODED}:***:g"
                            cd gitops-manifest

                            # Configure git user for commits
                            git config user.email "\${BB_USER}"
                            git config user.name "\${BB_USERNAME}"

                            # Configure remote URL with credentials for push operations
                            GITOPS_REPO_WITH_CREDS=\$(echo "\$GITOPS_REPO_URL" | sed "s|https://|https://\${BB_USERNAME_ENCODED}:\${BB_PASS_ENCODED}@|g")
                            git remote set-url origin "\$GITOPS_REPO_WITH_CREDS"

                            # Checkout GitOps branch
                            echo "📝 Checking out branch: \$GITOPS_BRANCH"
                            if git rev-parse --verify origin/\$GITOPS_BRANCH >/dev/null 2>&1; then
                                echo "✅ Branch exists, checking it out..."
                                git checkout -b \$GITOPS_BRANCH origin/\$GITOPS_BRANCH
                            else
                                echo "❌ ERROR: Branch \$GITOPS_BRANCH does not exist in GitOps repository!"
                                echo "Please ensure the branch exists in: \$GITOPS_REPO_URL"
                                echo "Available branches:"
                                git branch -r
                                exit 1
                            fi

                            for TARGET in \$DEPLOY_TARGETS; do
                                DEPLOY_ENV=\${TARGET%%:*}
                                RESOURCE_GROUP=\${TARGET#*:}
                                CHART_PATH="helm/\$CP/\$SVC"
                                VALUES_FILE="\$CHART_PATH/\$DEPLOY_ENV-values.yaml"

                                echo "🌍 Environment: \$DEPLOY_ENV"
                                echo "📦 Resource Group: \$RESOURCE_GROUP"
                                echo "📝 Values File: \$VALUES_FILE"

                                if [ ! -f "\$VALUES_FILE" ]; then
                                    echo "❌ ERROR: \$VALUES_FILE does not exist in GitOps repo!"
                                    echo "Available values files:"
                                    find . -name "values*.yaml" || echo "No values files found!"
                                    exit 1
                                fi

                                echo "📝 Updating \$VALUES_FILE..."

                                IMAGE_REPO=\$IMAGE_REPO yq e '.image.repository = strenv(IMAGE_REPO)' -i \$VALUES_FILE
                                IMAGE_TAG=\$IMAGE_TAG yq e '.image.tag = strenv(IMAGE_TAG)' -i \$VALUES_FILE

                                FULL_NAME_OVERRIDE="${APP_NAME}"
                                FULL_NAME_OVERRIDE=\$FULL_NAME_OVERRIDE yq e '.fullnameOverride = strenv(FULL_NAME_OVERRIDE)' -i \$VALUES_FILE
                                echo "✅ Updated fullnameOverride to: \${FULL_NAME_OVERRIDE}"

                                git add \$VALUES_FILE
                            done

                            # Commit only if changes exist
                            if git diff --cached --quiet; then
                                echo "⚠️ No changes detected in target values files. Skipping commit."
                            else
                                # Use commit message that matches GitOps detection keywords to prevent pipeline trigger
                                git commit -m "Update image to \$IMAGE_TAG - Automated deployment by Jenkins pipeline"
                                git push -u origin \$GITOPS_BRANCH 2>&1 | sed "s:\$BB_PASS:***:g"
                                echo "✅ Initial push completed. Validating image update in GitOps repo..."
                                
                                # ==========================================
                                # IMAGE UPDATE VALIDATION WITH RETRY LOGIC
                                # ==========================================
                                echo ""
                                echo "🔄 Validating image update in GitOps repository..."
                                echo "═══════════════════════════════════════════════════"
                                
                                VALIDATION_SUCCESS=false
                                RETRY_COUNT=0
                                MAX_RETRIES=3
                                RETRY_DELAY=10  # 10 seconds between retries
                                SUCCESSFUL_ATTEMPT=0
                                
                                while [ \$RETRY_COUNT -lt \$MAX_RETRIES ]; do
                                    CURRENT_ATTEMPT=\$((RETRY_COUNT + 1))
                                    echo ""
                                    echo "📋 Validation Attempt: \$CURRENT_ATTEMPT/\$MAX_RETRIES"
                                    echo "─────────────────────────────────────────────────"
                                    
                                    # Fetch the latest changes from remote
                                    git fetch origin \$GITOPS_BRANCH 2>&1 | sed "s:\$BB_PASS:***:g" > /dev/null
                                    
                                    # Check if the image was updated in the values files
                                    for TARGET in \$DEPLOY_TARGETS; do
                                        DEPLOY_ENV=\${TARGET%%:*}
                                        RESOURCE_GROUP=\${TARGET#*:}
                                        CHART_PATH="helm/\$CP/\$SVC"
                                        VALUES_FILE="\$CHART_PATH/\$DEPLOY_ENV-values.yaml"
                                        
                                        if [ ! -f "\$VALUES_FILE" ]; then
                                            echo "❌ ERROR: Service/Folder not found: \$VALUES_FILE"
                                            echo "This service/folder is not available in the GitOps repository."
                                            echo "Pipeline will fail now."
                                            exit 1
                                        fi
                                        
                                        # Check if the image tag matches what we just pushed
                                        CURRENT_TAG=\$(yq e '.image.tag' \$VALUES_FILE)
                                        CURRENT_REPO=\$(yq e '.image.repository' \$VALUES_FILE)
                                        CURRENT_FULL_NAME=\$(yq e '.fullnameOverride' \$VALUES_FILE)
                                        EXPECTED_FULL_NAME='${APP_NAME}'
                                        
                                        if [ "\$CURRENT_TAG" = "\$IMAGE_TAG" ] && [ "\$CURRENT_REPO" = "\$IMAGE_REPO" ] && [ "\$CURRENT_FULL_NAME" = "\$EXPECTED_FULL_NAME" ]; then
                                            echo "✅ [\$DEPLOY_ENV] All values updated successfully in Validation \$CURRENT_ATTEMPT!"
                                            echo "   Repository: \$CURRENT_REPO"
                                            echo "   Tag: \$CURRENT_TAG"
                                            echo "   FullName Override: \$CURRENT_FULL_NAME"
                                            VALIDATION_SUCCESS=true
                                            SUCCESSFUL_ATTEMPT=\$CURRENT_ATTEMPT
                                        else
                                            echo "⚠️ [\$DEPLOY_ENV] Update mismatch detected in Validation \$CURRENT_ATTEMPT:"
                                            if [ "\$CURRENT_REPO" != "\$IMAGE_REPO" ]; then
                                                echo "   Repository mismatch: Expected \$IMAGE_REPO (Got: \$CURRENT_REPO)"
                                            fi
                                            if [ "\$CURRENT_TAG" != "\$IMAGE_TAG" ]; then
                                                echo "   Tag mismatch: Expected \$IMAGE_TAG (Got: \$CURRENT_TAG)"
                                            fi
                                            if [ "\$CURRENT_FULL_NAME" != "\$EXPECTED_FULL_NAME" ]; then
                                                echo "   FullName mismatch: Expected \$EXPECTED_FULL_NAME (Got: \$CURRENT_FULL_NAME)"
                                            fi
                                            VALIDATION_SUCCESS=false
                                            break
                                        fi
                                    done
                                    
                                    if [ "\$VALIDATION_SUCCESS" = true ]; then
                                        echo ""
                                        echo "═══════════════════════════════════════════════════"
                                        echo "✅ Image update validation PASSED!"
                                        echo "✨ Successfully updated on Validation Attempt: \$SUCCESSFUL_ATTEMPT/\$MAX_RETRIES"
                                        echo "═══════════════════════════════════════════════════"
                                        break
                                    else
                                        RETRY_COUNT=\$((RETRY_COUNT + 1))
                                        if [ \$RETRY_COUNT -lt \$MAX_RETRIES ]; then
                                            echo "⏳ Waiting \$RETRY_DELAY seconds before Validation Attempt \$((RETRY_COUNT + 1))/\$MAX_RETRIES..."
                                            sleep \$RETRY_DELAY
                                        fi
                                    fi
                                done
                                
                                if [ "\$VALIDATION_SUCCESS" = false ]; then
                                    echo ""
                                    echo "═══════════════════════════════════════════════════"
                                    echo "❌ Image update validation FAILED after \$MAX_RETRIES attempts!"
                                    echo "═══════════════════════════════════════════════════"
                                    echo "The image was not properly updated in the GitOps repository."
                                    echo "Please check the repository manually and retry the pipeline."
                                    echo ""
                                    exit 1
                                fi
                                
                                echo "✅ GitOps repo updated successfully!"
                                echo "   Repo: \$GITOPS_REPO_URL"
                                echo "   Branch: \$GITOPS_BRANCH"
                                echo "   Targets: \$DEPLOY_TARGETS"
                                echo "   Image: \$IMAGE_REPO:\$IMAGE_TAG"
                                echo "ℹ️ Commit message includes GitOps keywords to prevent webhook trigger"
                            fi
                        """
                    }
                }
            }
        }
    }
    post {
        always {
            script {
                // Common variables for Teams, Slack, and Email
                def commitSha = sh(script: "git rev-parse --short HEAD", returnStdout: true).trim()
                def buildState = currentBuild.result ?: 'SUCCESS'
                def reportUrl = "${env.BUILD_URL}artifact/trivy-image-report.pdf"

                // 1. Bitbucket Notification (using plugin)
                try {
                    echo "📢 Posting status to Bitbucket..."
                    def bitbucketCommitSha = sh(script: "git rev-parse --short HEAD", returnStdout: true).trim()
                    def bitbucketState = (currentBuild.result == 'SUCCESS') ? 'SUCCESSFUL' : 'FAILED'
                    def bitbucketDescription = bitbucketState == 'SUCCESSFUL' ? 'Auto deployment succeeded' : 'Auto deployment failed'

                    withCredentials([string(credentialsId: env.BITBUCKET_OAUTH_TOKEN_CREDENTIALS, variable: 'OAUTH_TOKEN')]) {
                        bitbucketStatusNotify(
                            buildState: bitbucketState,
                            buildDescription: bitbucketDescription,
                            buildKey: bitbucketCommitSha,
                            buildName: "Auto Deploy #${bitbucketCommitSha}",
                            commitId: bitbucketCommitSha,
                            credentialsId: env.BITBUCKET_OAUTH_TOKEN_CREDENTIALS,
                            repoSlug: env.REPO_SLUG
                        )
                    }
                    echo "✅ Bitbucket notification sent successfully"
                } catch (Exception e) {
                    echo "❌ FAILED: Bitbucket notification - ${e.message}"
                }

                // 2. Teams Notification
                try {
                    echo "📢 Posting notification to Teams..."
                    def sonarUrl = "https://mars.phtn.ai/sonarqube/dashboard?id=${SONAR_PROJECT_KEY}"
                    def trivyUrl = "${reportUrl}"
                    def payload = """
                        {
                        "title": "Jenkins Pipeline - ${buildState}",
                        "summary": "Jenkins Build ${buildState}",
                        "facts": [
                            { "name": "Project", "value": "${env.JOB_NAME}" },
                            { "name": "Build #", "value": "${env.BUILD_NUMBER}" },
                            { "name": "Commit", "value": "${commitSha}" },
                            { "name": "Image", "value": "${env.DOCKER_FULL_IMAGE_NAME}" },
                            { "name": "SonarQube Dashboard", "value": "${sonarUrl}" },
                            { "name": "Trivy Security Report", "value": "${trivyUrl}" }
                        ]
                        }
                    """.replace("\n","").replace("\r","")

                    withCredentials([string(credentialsId: 'TEAMS_WEBHOOK_URL', variable: 'WEBHOOK')]) {
                        def response = sh(
                            script: """
                                curl -X POST \
                                -H "Content-Type: application/json" \
                                -d '${payload}' \
                                -w "\\nHTTP_STATUS:%{http_code}" \
                                "\${WEBHOOK}"
                            """,
                            returnStdout: true
                        ).trim()
                        
                        echo "Teams API Response: ${response}"
                        
                        if (response.contains("HTTP_STATUS:20")) {
                            echo "✅ Teams notification sent successfully"
                        } else {
                            echo "⚠️ Teams notification may have failed. Check response above."
                        }
                    }
                } catch (Exception e) {
                    echo "❌ FAILED: Teams notification - ${e.message}"
                }

                // 3. Slack Notification
                /*try {
                    echo "📢 Posting notification to Slack..."
                    withCredentials([string(credentialsId: 'SLACK_WEBHOOK_URL', variable: 'SLACK_WEBHOOK')]) {
                        sh """
                            curl -X POST \
                            -H 'Content-type: application/json' \
                            --data '{"text":"Jenkins Pipeline - ${buildState}\\nProject: ${env.JOB_NAME}\\nBuild #: ${env.BUILD_NUMBER}\\nCommit: ${commitSha}\\nImage: ${env.DOCKER_FULL_IMAGE_NAME}\\nReport: ${reportUrl}"}' \
                            \${SLACK_WEBHOOK}
                        """
                    }
                    echo "✅ Slack notification sent successfully"
                } catch (Exception e) {
                    echo "❌ FAILED: Slack notification - ${e.message}"
                }*/

                // 4. Email Notification
                /*try {
                    echo "📧 Sending email notification..."
                    def emailBodies = [
                    'SUCCESS': """
                        <p>Build : SUCCEESS</p>
                        <p>Started by: ${currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause').collect { it.userId }.join(', ') ?: 'Jenkins Pipeline'}</p>
                        <p>Running on node: ${env.NODE_NAME}</p>
                        <p>Branch : ${env.BRANCH_NAME}</p>
                        <p>Please check the build log details for more information: ${env.BUILD_URL}</p>

                        <h3>SonarQube Analysis Report</h3>
                        <p>SonarQube analysis for <b>$SONAR_PROJECT_KEY</b> has been completed successfully.</p>
                        <p>You can view the project report here: 
                            <a href="https://mars.phtn.ai/sonarqube/dashboard?id=$SONAR_PROJECT_KEY">https://mars.phtn.ai/sonarqube/dashboard?id=$SONAR_PROJECT_KEY</a>
                        </p>
                        <p>Learn more about SonarQube:</p>
                        <ul>
                            <li><b>Refer to the official documentation:</b>  
                                <a href="https://www.sonarsource.com/learn/guide/">SonarQube Guide</a>
                            </li>
                            <li><b>Refer to the overview documentation:</b>  
                                <a href="https://medium.com/@abhinav.neo/understanding-sonarqube-a-comprehensive-guide-to-code-quality-management-e5a6cf3a443d">
                                    SonarQube Overview
                                </a>
                            </li>
                        </ul> 
                        <hr>

                        <h3>Trivy Security Scan Results</h3>
                        <p>The Trivy scans have been completed. Check the reports:</p>
                        <ul>
                            <li><b>Filesystem (Code) Scan Report:</b>  
                                <a href="$env.BUILD_URL/artifact/$TRIVY_CODE_REPORT_NAME">
                                    $TRIVY_CODE_REPORT_NAME
                                </a>
                            </li>
                            <li><b>Docker Image Scan Report:</b>  
                                <a href="$env.BUILD_URL/artifact/$TRIVY_IMAGE_REPORT_NAME">
                                    $TRIVY_IMAGE_REPORT_NAME
                                </a>
                            </li>
                        </ul>
                        <p>Learn more about Trivy:  
                            <a href="https://trivy.dev/v0.55/docs/scanner/vulnerability/">Trivy Documentation</a>
                        </p>

                    """,

                    'FAILURE': """
                        <p>Oh no, the build failed. Please check the logs for more information.</p>
                        <p>Started by: ${currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause').collect { it.userId }.join(', ') ?: 'Jenkins Pipeline'}</p>
                        <p>Running on node: ${env.NODE_NAME}</p>
                        <p>Branch : ${env.BRANCH_NAME}</p>
                        <p>Please check the build log details for more information: ${env.BUILD_URL}</p>
                    """,
                    'ABORTED': """
                        <p>The build was aborted manually.</p>
                        <p>Started by: ${currentBuild.getBuildCauses('hudson.model.Cause$UserIdCause').collect { it.userId }.join(', ') ?: 'Jenkins Pipeline'}</p>
                        <p>Running on node: ${env.NODE_NAME}</p>
                        <p>Branch : ${env.BRANCH_NAME}</p>
                        <p>Please check the build log details for more information: ${env.BUILD_URL}</p>
                    """
                ]

                    def body = emailBodies[buildState] ?: "Unknown build status."

                    emailext(
                        to: env.EMAIL_RECIPIENTS,
                        subject: "${buildState}: Vulnerability Report: ${REPO_SLUG}: ${new Date().format('dd-MMM-yyyy')}",
                        body: body,
                        mimeType: 'text/html',
                        attachLog: true
                    )
                    echo "✅ Email notification sent successfully"
                } catch (Exception e) {
                    echo "❌ FAILED: Email notification - ${e.message}"
                }
                */

                echo ""
                echo "═══════════════════════════════════════════════════"
                echo "📋 Notification Summary Complete"
                echo "═══════════════════════════════════════════════════"
            }
        }
    }
}  

def getBranchEnvironment() {
    def branch = env.BRANCH_NAME
    return getDeploymentTargetsByBranch(branch)[0]
}

def getDeploymentTargetsByBranch(String branch) {
    // Change only this value when switching the deployment branch
    def triggerBranch = 'QA-Agent-Frontend'
    def currentBranch = (branch ?: '').trim()
    if (!currentBranch) {
        currentBranch = triggerBranch
    }

    if (currentBranch != triggerBranch) {
        error "Only ${triggerBranch} branch can deploy to all environments. Current branch: ${branch}"
    }

    return [
        [
            environment: 'dev',
            resourceGroup: 'rg-dev-centralus',
            acrName: 'phtnaiaks',
            acrCredentialsId: 'azure-acr-credentials-aks'
        ],
        [
            environment: 'qa',
            resourceGroup: 'rg-phtnai-aks-qa',
            acrName: 'phtnaiaks',
            acrCredentialsId: 'azure-acr-credentials-aks'
        ],
        [
            environment: 'staging',
            resourceGroup: 'rg-phtnai-aks-staging',
            acrName: 'phtnaiaks',
            acrCredentialsId: 'azure-acr-credentials-aks'
        ],
        [
            environment: 'demo',
            resourceGroup: 'rg-phtnai-aks-demo',
            acrName: 'phtnaiaks',
            acrCredentialsId: 'azure-acr-credentials-aks'
        ]
    ]
}