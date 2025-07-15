import os
from google.adk.agents import SequentialAgent
from dotenv import load_dotenv

load_dotenv()
from google.adk import Agent
from pathlib import Path
from . import prompt

GEMINI_MODEL="gemini-2.5-flash-preview-05-20"

# BASE_DIR = Path(__file__).resolve().parents[4]

from super_flow_agent.super_agent.sub_agents.drmseq_agent.drm_agent.sub_agents.contract_agent.agent import contract_agent
from super_flow_agent.super_agent.sub_agents.drmseq_agent.drm_agent.sub_agents.web_agent.agent import web_agent
from super_flow_agent.super_agent.sub_agents.drmseq_agent.drm_agent.sub_agents.imagevalid_agent.agent import imagevalid_agent
from super_flow_agent.super_agent.sub_agents.drmseq_agent.drm_agent.sub_agents.compliance_agent.agent import compliance_agent

# from .sub_agents.contract_agent.agent import contract_agent
# from .sub_agents.web_agent.agent import web_agent
# from .sub_agents.imagevalid_agent.agent import imagevalid_agent
# from .sub_agents.compliance_agent.agent import compliance_agent


INSTRUCTION = """
You are the DRM Master Agent.

Your job is to orchestrate the following sub-agents in sequence to process contracts and check for compliance.
"""
#model=MODEL,
# Create a SequentialAgent with your sub-agents in order
root_agent = SequentialAgent(
    name="drm_agent",
    sub_agents=[
        contract_agent,
        web_agent,
        imagevalid_agent,
        compliance_agent
    ],
    #description="Master agent orchestrating contract extraction, web crawling, image validation, and compliance reporting.",
    )


drm_agent = root_agent