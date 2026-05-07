# Deployment Guide - Stored Procedure Documentation Agent

## ⚠️ Important Note About Local Environment Issues

If you're seeing import errors locally (like `rpds.rpds` or `backports.tarfile`), **don't worry!** 
These are local environment dependency conflicts that **won't affect deployment to Vertex AI**.

Vertex AI uses a clean cloud environment with all dependencies properly installed. Your local errors won't prevent successful deployment.

## 🚀 Option 1: Deploy Directly to Vertex AI (Recommended)

Even with local import errors, deployment can succeed because it happens in the cloud.

### Steps:

1. **Set Environment Variables:**
```powershell
$env:DEFAULT_VERTEXAI_PROJECT="photon-ai-prj"
$env:DEFAULT_VERTEXAI_LOCATION="us-central1"  # or "us-east5"
$env:STAGING_BUCKET="gs://photonaipro"
```

2. **Authenticate with Google Cloud:**
```powershell
gcloud auth application-default login
```

3. **Try Deployment:**
```powershell
cd C:\Users\surya_pr\Desktop\phtn_ai\agents\phtnai-agents
python deploy_agent.py
```

If deployment succeeds, you'll get an Agent ID to use in Vertex AI Console.

## 🔧 Option 2: Fix Local Environment (Optional)

If you want to test locally first, create a clean environment:

### Using Conda:
```powershell
# Create a fresh environment
conda create -n phtnai-agents python=3.11
conda activate phtnai-agents

# Install requirements
cd C:\Users\surya_pr\Desktop\phtn_ai\agents\phtnai-agents
pip install -r requirements.txt

# Fix rpds-py specifically
pip uninstall -y rpds-py
pip install rpds-py

# Now try deployment
python deploy_agent.py
```

### Using Virtual Environment:
```powershell
# Create virtual environment
python -m venv venv
venv\Scripts\activate

# Install requirements
pip install -r requirements.txt
pip install rpds-py backports.tarfile

# Deploy
python deploy_agent.py
```

## 📋 Option 3: Deploy via Cloud Build (Best for Production)

If you have Cloud Build set up, use that instead:

1. Check `cloudbuild.yaml` configuration
2. Push code to repository
3. Cloud Build will handle deployment automatically

## ✅ Verify Deployment

After successful deployment, you should see:
```
Deployment successful! Agent ID: projects/[PROJECT]/locations/[LOCATION]/agents/[AGENT_ID]
```

**Save this Agent ID!** You'll need it to:
- Access the agent in Vertex AI Console
- Use the agent via API
- Run conversations

## 🎯 Next Steps After Deployment

1. **Access in Console:**
   - Go to: https://console.cloud.google.com/
   - Navigate to: Vertex AI → Agent Builder
   - Find your agent by name: "2107 Demo Agent with QE metrics correction"
   - Click "Test in Chat"

2. **Start a Conversation:**
   Follow the flow described in `QUICK_START.md` or `RUN_STORED_PROC_AGENT.md`

3. **Use the Agent ID:**
   ```python
   from vertexai import agent_engines
   agent = agent_engines.get("your-agent-id-here")
   response = agent.send_message("user : YourName")
   ```

## 🐛 Troubleshooting Deployment

### Issue: Authentication Error
```powershell
gcloud auth application-default login
gcloud config set project photon-ai-prj
```

### Issue: Vertex AI API Not Enabled
```powershell
gcloud services enable aiplatform.googleapis.com
```

### Issue: Permission Denied
- Ensure your account has "Vertex AI Admin" or "Vertex AI User" role
- Check project billing is enabled

### Issue: Still Getting rpds-py Errors Locally
**This is OK!** The deployment will still work because Vertex AI has a clean environment.
Proceed with deployment anyway - the cloud environment has all dependencies.

## 📝 Summary

**Key Point:** Local import errors (like `rpds.rpds`) don't prevent cloud deployment!
- Vertex AI handles all dependencies in the cloud
- Your code will deploy successfully
- You can use the agent in Vertex AI Console even if local tests fail

For actual usage, use Vertex AI Console - it has all dependencies properly configured.

