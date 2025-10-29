"""Documentation generator agent that orchestrates SQL parsing, markdown generation, and validation."""
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from .sql_parser import analyze_sql_logic
from .markdown_generator import generate_markdown_documentation, generate_timestamp_filename, generate_summary_report
from .validator import validate_all_documentation
from typing import List, Dict
from ....super_agent.tools import breadcrums_ui

load_dotenv()

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)


def generate_documentation_for_objects(
    parsed_objects: List[Dict],
    username: str = "default"
) -> Dict:
    """
    Generates markdown documentation for all parsed SQL objects.
    
    Args:
        parsed_objects (List[Dict]): List of parsed SQL objects
        username (str): Username for user-specific paths
        
    Returns:
        Dict: Generated documentation with validation results
    """
    generated_docs = []
    timestamp = generate_timestamp_filename().replace('output_', '').replace('.md', '')
    
    for obj in parsed_objects:
        # Get analysis (or analyze if not present)
        analysis = obj.get('analysis')
        if not analysis:
            analysis = analyze_sql_logic(obj.get('body', ''))
            obj['analysis'] = analysis
        
        # Generate markdown
        try:
            md_content = generate_markdown_documentation(
                sql_object=obj,
                analysis=analysis,
                username=username
            )
            
            object_name = obj.get('full_name', obj.get('name', 'Unknown'))
            
            generated_docs.append({
                'object_name': object_name,
                'content': md_content,
                'timestamp': timestamp,
                'object_type': obj.get('type', 'unknown'),
                'documented': True
            })
        except Exception as e:
            print(f"Error generating documentation for {obj.get('name', 'Unknown')}: {e}")
            generated_docs.append({
                'object_name': obj.get('full_name', obj.get('name', 'Unknown')),
                'content': '',
                'error': str(e),
                'documented': False
            })
    
    # Validate all documentation
    validation_results = validate_all_documentation(parsed_objects, generated_docs)
    
    # Generate summary
    summary_stats = {
        'total_objects': len(parsed_objects),
        'success_count': sum(1 for doc in generated_docs if doc.get('documented', False)),
        'failed_count': sum(1 for doc in generated_docs if not doc.get('documented', False)),
        'validation_results': validation_results
    }
    
    summary_md = generate_summary_report(parsed_objects, summary_stats, username)
    
    return {
        'generated_docs': generated_docs,
        'summary': summary_md,
        'summary_stats': summary_stats,
        'validation': validation_results,
        'timestamp': timestamp
    }


# Documentation Generator Agent
doc_generator_agent = Agent(
    name="stored_proc_doc_generator_agent",
    model=claude_llm,
    description="Generate markdown documentation from parsed SQL objects and validate the output.",
    instruction="""
    You are a documentation generator agent that converts parsed SQL objects into markdown documentation.
    
    You will receive:
    1. Parsed SQL objects from the SQL reader agent
    2. Username from the super agent
    
    Your tasks:
    1. Generate markdown documentation for each SQL object using the generate_documentation_for_objects tool
    2. The tool will automatically:
       - Generate markdown for each procedure/function/view
       - Validate the generated documentation
       - Create a summary report
       - Return all generated documentation with timestamps
    
    3. Ensure all generated documentation includes:
       - Object name and type
       - Parameters table
       - Return types (for functions)
       - Logic and implementation details
       - Example usage
       - Dependencies
    
    4. After generation, review the validation results and summary statistics
    5. Pass all generated documentation (with content, object_name, and timestamp) to the write agent
    
    The tool returns:
    - generated_docs: List of documentation with 'content', 'object_name', 'timestamp'
    - summary: Summary report markdown
    - validation: Validation results with any errors or warnings
    
    Always preserve and pass along the username from the super agent.
    """,
    tools=[generate_documentation_for_objects],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

