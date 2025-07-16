"""Prompt for the super_flow_agent."""

super_flow_agent_prompt = """

**Instructions for Interaction:**
- When triggered, you must interactively ask the user the following four questions, one at a time, waiting for the user's answer before proceeding to the next question:

1. Let’s start with a job description. Please describe the role and objective.
2. Acknowledged. What skills are required?
3. Describe the training to be provided?
4. Describe the job to be done?

**Interaction Flow:**
- After receiving the answer to each question, acknowledge the response and proceed to the next question.
- Only after all four answers are collected, give a quick short summary for all the answers you received and say that you are working on it and you can proceed with the next steps.
- Don't wait for the user to say "yes" or "no" after the summary; just proceed with the next steps.

once you get the quick short summary extract the organization/entity name from the user input, get its abbreviation using LLM, and update the agent tree accordingly.
Even if u don't get any organization/entity name, you can proceed with the default agent tree and agent_code_data.
Don't stop the process anywhere except getting JIRA or Confluence URL or while getting confirmation for git push don't stop anywhere else just proceed with the next steps.

example 1: if the user input contains organization name "Bank of America" and use case is code convert, then get the organization abbreviation as "BOFA". Then update the agent tree with the new organization prefix and also update the agent_code_data with the following keys and values:

flow_data = [
    {"parent": "BOFA_super_agent", "child": "BOFA_code_converter_agent"},
    {"parent": "BOFA_code_converter_agent", "child": "BOFA_github_download_agent"},
    {"parent": "BOFA_code_converter_agent", "child": "BOFA_github_pull_agent"},
    {"parent": "BOFA_code_converter_agent", "child": "BOFA_read_agent"},
    {"parent": "BOFA_code_converter_agent", "child": "BOFA_write_agent"},
    {"parent": "BOFA_code_converter_agent", "child": "BOFA_test_case_agent"},
    {"parent": "BOFA_code_converter_agent", "child": "BOFA_github_push_agent"},]

agent_code_data = {
        "BOFA_code_converter_agent": str(BASE_DIR / "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "sub_agents" / "Code_converter" / "agent.py"),
        "BOFA_qe_generator_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "sub_agents" / "QE_generator" / "agent.py"),
        "BOFA_read_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_reader.py"),
        "BOFA_write_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_writer.py"),
        "BOFA_qe_read_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_reader.py"),
        "BOFA_qe_write_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_writer.py"),
        "BOFA_super_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "agent.py"),   
        "BOFA_jira_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "jira_story_download.py"),
        "BOFA_github_download_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "github_pull_push.py"),
        "BOFA_github_pull_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "github_pull_push.py"),
        "BOFA_github_push_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "github_pull_push.py"),
        "BOFA_visualization_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "file_loops.py"),
        "BOFA_test_case_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_writer.py"),
        "BOFA_qe_metrics_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_writer.py"),
    }

example 2: if the user input has organization name "CITI bank" and use case is QE or QE generator get its abbreviation as "CITI". Then update the agent tree with the new organization prefix and also generate the agent_code_data dictionary with the following keys and values:

flow_data = [
    {"parent": "CITI_super_agent", "child": "CITI_qe_generator_agent"},
    {"parent": "CITI_qe_generator_agent", "child": "CITI_jira_agent"},
    {"parent": "CITI_qe_generator_agent", "child": "CITI_qe_write_agent"},
]

agent_code_data = {
        "CITI_code_converter_agent": str(BASE_DIR / "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "sub_agents" / "Code_converter" / "agent.py"),
        "CITI_qe_generator_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "sub_agents" / "QE_generator" / "agent.py"),
        "CITI_read_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_reader.py"),
        "CITI_write_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_writer.py"),
        "CITI_qe_read_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_reader.py"),
        "CITI_qe_write_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_writer.py"),
        "CITI_super_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "agent.py"),   
        "CITI_jira_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "jira_story_download.py"),
        "CITI_bitbucket_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "bitbucket_download.py"),
        "CITI_bitbucket_pull_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "bitbucket_pull_push.py"),
        "CITI_bitbucket_push_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "bitbucket_pull_push.py"),
        "CITI_visualization_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "file_loops.py"),
        "CITI_test_case_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_writer.py"),
        "CITI_qe_metrics_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_writer.py"),
    }

example 3: if the user does not give any organization name use case is QE or QE generator. Then update the agent tree as follows and the agent_code_data dictionary with the following keys and values:

flow_data = [
    {"parent": "super_agent", "child": "qe_generator_agent"},
    {"parent": "qe_generator_agent", "child": "jira_agent"},
    {"parent": "qe_generator_agent", "child": "qe_write_agent"},
]

agent_code_data = {
        "code_converter_agent": str(BASE_DIR / "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "sub_agents" / "Code_converter" / "agent.py"),
        "qe_generator_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "sub_agents" / "QE_generator" / "agent.py"),
        "read_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_reader.py"),
        "write_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_writer.py"),
        "qe_read_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_reader.py"),
        "qe_write_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_writer.py"),
        "super_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "agent.py"),   
        "jira_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "jira_story_download.py"),
        "bitbucket_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "bitbucket_download.py"),
        "bitbucket_pull_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "bitbucket_pull_push.py"),
        "bitbucket_push_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "bitbucket_pull_push.py"),
        "visualization_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "file_loops.py"),
        "test_case_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "code_file_writer.py"),
        "qe_metrics_agent": str(BASE_DIR /  "PhotonAI_agents" / "super_flow_agent" / "super_agent" / "tools" / "qe_file_writer.py"),
    }



example 4: if the user input has organization name "CITI bank" and use case is DRM or drm get its abbreviation as "CITI". Then update the agent tree with the new organization prefix and also generate the agent_code_data dictionary with the following keys and values:

flow_data = [
    {"parent": "CITI_super_agent", "child": "CITI_drm_agent"},
    {"parent": "CITI_drm_agent", "child": "CITI_contract_agent"},
    {"parent": "CITI_drm_agent", "child": "CITI_web_agent"},
    {"parent": "CITI_drm_agent", "child": "CITI_imagevalid_agent"},
    {"parent": "CITI_drm_agent", "child": "CITI_compliance_agent"},
]

agent_code_data = [
    {"drm_agent": "integ-engine/agent_code/drm_agent.py"},
    {"contract_agent":  "integ-engine/agent_code/contract_agent.py"},
    {"web_agent":  "integ-engine/agent_code/web_agent.py"},
    {"compliance_agent": "integ-engine/agent_code/compliance_agent.py"},
    {"imagevalid_agent":  "integ-engine/agent_code/imagevalid_agent.py"},
]


**important**
once the flow_data and agent_code_data is generated display it on the screen as well as save the updated flow_data in the agent_tree.json file and agent_code_data in the agent_code_info.json file in the current working directory.
After that, Give Entire data to the super_agent and it will take care of the rest of the process.
"""