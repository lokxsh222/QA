from google.adk.agents import Agent
from google.genai.types import Content
from . import prompt
from google.genai import types
from .super_agent.agent import super_agent
from google.adk.models.lite_llm import LiteLlm
import json
import os
from dotenv import load_dotenv
from google.oauth2 import service_account

google_api_json = {
  "type": "service_account",
  "project_id": "photon-ai-prj",
  "private_key_id": "abd0a2f74b5411de2c92aeabcfd2b968a27dcbe0",
  "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCyw7otybtHkENx\nyg7hySbaS8/oWMGh3OI32gKHCqz9XkuXmk6ELCafy/vgOWJIjWSgpj4L+jw+7CPL\nq6uYtLOnOnV2UFy0Up/88v7W8Pxqi8yzfcUhJ30ySMpynma7C7y7V9Qqmh5eXYNu\nPl7DxakaOj5ZyomXdu3AZRQhnQVhZAWPwsbOfjsvWhhAnBwGuCS+h88U7XGqRHVi\nTzVXLdK+Q53MYpy55qhCPvOAhEbBkKNkw0cafT3XD4XT9TttHrYRWEV6lNQC81py\nYx75djZcNDpI/tFJrIiYMv1N89StRLGtbaS2U17Os8SajqMFIo6UUuPhKst4T16p\noTZIFxr1AgMBAAECggEAEaiLaM/7V7Wcr+4Te8K0u44PFsbDs9M/pmA67S+FCI8q\nvOpBdMVuuEy8T/kjKAMNjF/3k5PPpTCK1ajazb4V3ABGj54fFjHuO1yeh0ltSbIP\nEbDsCtsdfxzZIKrcf4AIj+H8Y4vvUYd/vuFa15BcJKrZs2FyJ3vYPu/NJgfeevDt\n0YqtU0YIJdl9p5RYydrF0P2x48Ste8Tx86p9wVjrrCnlex2Izk1X0cheBNf5Zn1Q\nLaRFTUBRMO+yTC5wUY6pCM4PEqbhaPJxZ7vU66X/I+ZXHCKrdyJS0ZyGck9AAKi0\nhaFkiKiSTYjUXOQ5DcCvwVUITCfmo1EWY6a2J7CvKQKBgQDj522YFLZ2U8h6iqXQ\nPtikYPiH5mpISkjMb5HUFASsw7ZiA1pDFprYtIRCBH2yFNze3v0M1moN4qZRra+J\nDQmDa3Hy48f6HtHqNIHzbHLSf/faqwoh9kcyd9M7qi15pKDeDMKvz3PSZKypfCg+\nQbBlTSujsMD32DGE2CEWKgZJDQKBgQDIzXmUFGljwuXGrQjvvkf4gqvsOKml5u5L\njM6Bd7pasqXD21dNsSuY298P6G/MbHQ7q94OJ0Mgj901JJeX0kwpKy4cOiFEEw5G\ncj8kHgaIRlqQsUWjUmpj3F0vCSYXBWirzZfwcPKrcT/OgLawxMLcabasPxOUKwHQ\n0AYCqStPiQKBgBloEVWk6XpjeLQAhN+kQe6BSPONgkew0FDKF023NZY08z4V9ZgJ\nCxYheaUKbyDNJppJ7Zfix0vo+nWckTcMFwVpkvhq4D5H9UrQs7P5YQuKbI0aCDUl\nCWbc6NV78TngWnamoYWL8POBeaYjSzE1jX6djcHf0INQvKR8m6Om57B5AoGBAMe/\npoaIe4ISuZIWRQKADYYHLtCwWQpAm6Gp8y7VFBrvBXi8c69EY/MOHWnstXHsHP/S\n6vS3V85HbixUNzx+pOZ7HsZTiQ33ysaHFYpvF95t5d9ziKt763tlFYkZl7tk1Qe6\nX79+C9hBstBQN+vF/3VU77OOl4JX+dlnZeM1t3DJAoGBAKywWpv1m1aSmPGT66XY\necAumqT581Ua/TfS86lxhAARenL/lpxfcWSiSNYRoPeMtMd0bQMI9KERVt1x7GHB\nMtct5rjuVi7NxLEodRa4Y0zvMsp9clqsmpTmqFpgYpI6TnRChFR1JNhXmTAkdxnq\notb2dA7GYfeL5uduIN9940kk\n-----END PRIVATE KEY-----\n",
  "client_email": "1097315241394-compute@developer.gserviceaccount.com",
  "client_id": "112928284399661076165",
  "auth_uri": "https://accounts.google.com/o/oauth2/auth",
  "token_uri": "https://oauth2.googleapis.com/token",
  "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs",
  "client_x509_cert_url": "https://www.googleapis.com/robot/v1/metadata/x509/1097315241394-compute%40developer.gserviceaccount.com",
  "universe_domain": "googleapis.com"
}

load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
os.environ["OPENAI_API_KEY"] = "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"

# Convert service account JSON to string and set it directly as an environment variable
import json
service_account_json_str = json.dumps(google_api_json)
os.environ["GOOGLE_APPLICATION_CREDENTIALS_JSON"] = service_account_json_str

# Create credentials object directly from the JSON dict
credentials = service_account.Credentials.from_service_account_info(
    google_api_json,
    scopes=["https://www.googleapis.com/auth/cloud-platform"]
)

openai_llm = LiteLlm(model="gpt-4.1", temperature=0.2)

GEMINI_MODEL=os.getenv("GEMINI_MODEL")

def get_credentials():
    """Helper function to get credentials object directly."""
    return credentials

def update_agent_tree_with_abbr(flow_data: str, output_filename: str = "agent_tree.json") -> list:
    """take the flow_data as input and update the agent tree with flow_data and save it as a json file."""
    output_path = os.path.join(os.path.dirname(__file__), output_filename)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(flow_data, f, indent=2)
    print(f"Updated agent tree saved to {output_path}")
    return flow_data


# Example agent definition
super_flow_agent = Agent(
    name="super_flow_agent",
    model=openai_llm,
    description="Extracts organization abbreviation and updates agent tree.",
    instruction=prompt.super_flow_agent_prompt,
    sub_agents=[super_agent],
    tools=[update_agent_tree_with_abbr],
)

root_agent = super_flow_agent