from google.adk.agents import LlmAgent, LoopAgent
from google.adk.models.lite_llm import LiteLlm
from google.adk.agents import Agent
# from .breadcrums_ui import prefix
from ...super_agent.sub_agents import code_converter
from ...super_agent.sub_agents import qe_generator
from ...super_agent.sub_agents import stored_proc_doc_agent
from . import code_file_reader
from . import code_file_writer
from . import qe_file_writer
from . import bitbucket_download
from . import bitbucket_pull_push
from . import jira_story_download
from . import confluence_downloader
import os
import shutil
from google.adk.agents import SequentialAgent
from . import github_pull_push
from . import breadcrums_ui

from dotenv import load_dotenv

load_dotenv()

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

code_refinement_loop = LoopAgent(
    name="code_refinement_loop",
    # Agent order is crucial: Critique first, then Refine/Exit
    sub_agents=[code_file_reader.read_agent, code_converter.code_converter_agent, code_file_writer.write_agent, code_file_writer.code_loop_progress_tracker_agent],
    # max_iterations=int(len(code_file_reader.list_of_files))
    max_iterations = 2 # Limit loops
)

code_converter_sequence = SequentialAgent(
    name="code_converter_sequence",
    sub_agents=[code_file_reader.clean_output_agent,confluence_downloader.confluence_agent , github_pull_push.github_download_agent, github_pull_push.github_pull_agent, code_refinement_loop, code_file_writer.test_case_agent, github_pull_push.github_push_agent],
    # sub_agents=[bitbucket_download.bitbucket_agent, bitbucket_pull_push.bitbucket_pull_agent, bitbucket_pull_push.bitbucket_push_agent],
    description="Guide Users through the code converter sequence to complete the code conversion process"

)

qe_refinement_loop = LoopAgent(
    name="qe_refinement_loop",
    # Agent order is crucial: Critique first, then Refine/Exit
    sub_agents=[jira_story_download.jira_agent, qe_generator.qe_generator_agent, qe_file_writer.qe_write_agent],
    max_iterations=1  # Limit loops
)

qe_tracker_agent = Agent(
    name="qe_tracker_agent",
    model=claude_llm,
    description="Track the work done by QE refinement loop.",
    instruction="""Output ONLY the following JSON object, with NO extra text:
{
  "QE_metrics": {
    "headers": [
      {
        "Test_Coverage(%)": "<calculated_percentage>",
        "Total_Test_Cases": "<total>",
        "Positive_Test_Cases": "<positive>",
        "Negative_Test_Cases": "<negative>",
        "Edge_Cases": "<edge>",
        "Other_Cases": "<other>"
      }
    ]
  }
}
Replace each value with the actual numbers:
- "Test_Coverage(%)" must be calculated and rounded to 2 decimal places.
- "Total_Test_Cases" must be the sum of all test case types.
- Ensure the sum of Positive, Negative, Edge, and Other cases equals Total_Test_Cases.
Do NOT include any explanation, comments, or extra text. Output ONLY valid JSON as shown above.""",
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)
qe_sequence = SequentialAgent(
    name="qe_sequence",
    sub_agents=[jira_story_download.clean_output_agent, qe_refinement_loop, qe_tracker_agent],
    description="Guide Users through the qe sequence to complete the qe generation process"
)

# Stored Procedure Documentation imports
from ...super_agent.sub_agents.stored_proc_doc_agent.tools import sql_reader
from ...super_agent.sub_agents.stored_proc_doc_agent.tools import doc_generator
from ...super_agent.sub_agents.stored_proc_doc_agent.tools import file_writer

# Stored Procedure Documentation Loop - processes SQL files iteratively
stored_proc_doc_loop = LoopAgent(
    name="stored_proc_doc_loop",
    sub_agents=[
        sql_reader.sql_reader_agent,
        stored_proc_doc_agent.stored_proc_doc_agent,
        doc_generator.doc_generator_agent,
        file_writer.write_agent
    ],
    max_iterations=50  # Process multiple SQL files
)

# Stored Procedure Documentation Sequence
stored_proc_doc_sequence = SequentialAgent(
    name="stored_proc_doc_sequence",
    sub_agents=[
        sql_reader.clean_output_agent,
        github_pull_push.github_download_agent,  # Download GitHub repo with SQL files
        stored_proc_doc_loop  # Loop processes all SQL files and generates docs
    ],
    description="Guide Users through stored procedure to documentation conversion process"
)

