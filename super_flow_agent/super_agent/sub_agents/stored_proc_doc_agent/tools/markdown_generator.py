"""Markdown documentation generator for SQL stored procedures."""
from datetime import datetime
from typing import Dict, List
from .sql_parser import analyze_sql_logic


def generate_markdown_documentation(
    sql_object: Dict,
    analysis: Dict,
    username: str = "default"
) -> str:
    """
    Generates markdown documentation for a SQL stored procedure/function.
    
    Args:
        sql_object (Dict): Parsed SQL object metadata
        analysis (Dict): Analysis results from analyze_sql_logic
        username (str): Username for user-specific paths
        
    Returns:
        str: Generated markdown content
    """
    obj_type = sql_object.get('type', 'procedure').upper()
    obj_name = sql_object.get('full_name', sql_object.get('name', 'Unknown'))
    
    md = []
    
    # Title
    md.append(f"# {obj_name}")
    md.append("")
    md.append(f"**Type:** {obj_type}")
    md.append("")
    md.append(f"**Source File:** `{sql_object.get('filename', 'Unknown')}`")
    md.append("")
    
    # Overview section
    md.append("## Overview")
    md.append("")
    md.append(f"This {obj_type.lower()} is defined in the file `{sql_object.get('filename', 'Unknown')}`.")
    md.append("")
    
    # Parameters section
    params = sql_object.get('parameters', [])
    if params:
        md.append("## Parameters")
        md.append("")
        md.append("| Name | Type | Direction | Default | Description |")
        md.append("|------|------|-----------|---------|-------------|")
        for param in params:
            param_name = param.get('name', 'N/A')
            param_type = param.get('type', 'N/A')
            direction = param.get('direction', 'IN')
            default = param.get('default', 'N/A') if param.get('default') else 'N/A'
            description = param.get('description', 'No description available')
            md.append(f"| `{param_name}` | `{param_type}` | {direction} | {default} | {description} |")
        md.append("")
    else:
        md.append("## Parameters")
        md.append("")
        md.append("This procedure does not have any parameters.")
        md.append("")
    
    # Return value (for functions)
    if sql_object.get('type') == 'function' and sql_object.get('return_type'):
        md.append("## Return Value")
        md.append("")
        md.append(f"**Type:** `{sql_object.get('return_type')}`")
        md.append("")
        md.append(f"Returns {sql_object.get('return_type')} as specified in the function definition.")
        md.append("")
    
    # Logic and Implementation
    md.append("## Logic and Implementation")
    md.append("")
    
    body = sql_object.get('body', '')
    if body:
        # Add code block
        md.append("### Implementation Details")
        md.append("")
        md.append("```sql")
        # Limit body display to first 500 characters with truncation notice
        if len(body) > 500:
            md.append(body[:500])
            md.append("...")
            md.append("(truncated - see source file for full implementation)")
        else:
            md.append(body)
        md.append("```")
        md.append("")
    
    # Analysis results
    if analysis:
        md.append("### Analysis")
        md.append("")
        
        tables = analysis.get('tables_used', [])
        if tables:
            md.append(f"**Tables Used:** {', '.join(f'`{t}`' for t in tables)}")
            md.append("")
        
        queries = analysis.get('queries', [])
        if queries:
            query_counts = {}
            for q in queries:
                query_counts[q] = query_counts.get(q, 0) + 1
            md.append("**Query Operations:**")
            for qtype, count in query_counts.items():
                md.append(f"- {qtype}: {count}")
            md.append("")
        
        control_flow = analysis.get('control_flow', [])
        if control_flow:
            md.append(f"**Control Flow Structures:** {', '.join(control_flow)}")
            md.append("")
        
        dependencies = analysis.get('procedures_called', [])
        if dependencies:
            md.append(f"**Dependencies (Procedures Called):** {', '.join(f'`{d}`' for d in dependencies)}")
            md.append("")
        
        # Feature flags
        features = []
        if analysis.get('has_transactions'):
            features.append("Transaction Management")
        if analysis.get('has_error_handling'):
            features.append("Error Handling")
        if analysis.get('has_cursors'):
            features.append("Cursor Usage")
        
        if features:
            md.append("**Features:**")
            for feature in features:
                md.append(f"- {feature}")
            md.append("")
        
        complexity = analysis.get('complexity_score', 0)
        if complexity > 0:
            md.append(f"**Complexity Score:** {complexity}")
            md.append("")
    
    # Example Usage
    md.append("## Example Usage")
    md.append("")
    md.append("```sql")
    if params:
        param_names = [p.get('name', '') for p in params[:3]]  # Limit to first 3 params
        param_examples = [f"@{p}" if not p.startswith('@') else p for p in param_names]
        if sql_object.get('type') == 'function':
            md.append(f"SELECT {obj_name}({', '.join(param_examples)});")
        else:
            md.append(f"EXEC {obj_name} {', '.join(param_examples)};")
    else:
        if sql_object.get('type') == 'function':
            md.append(f"SELECT {obj_name}();")
        else:
            md.append(f"EXEC {obj_name};")
    md.append("```")
    md.append("")
    
    # Dependencies
    dependencies = analysis.get('procedures_called', []) if analysis else []
    tables = analysis.get('tables_used', []) if analysis else []
    if dependencies or tables:
        md.append("## Dependencies")
        md.append("")
        if tables:
            md.append("### Tables")
            for table in tables:
                md.append(f"- `{table}`")
            md.append("")
        if dependencies:
            md.append("### Procedures/Functions")
            for dep in dependencies:
                md.append(f"- `{dep}`")
            md.append("")
    
    # Notes
    md.append("## Notes")
    md.append("")
    md.append("- This documentation was auto-generated from the SQL source file.")
    if body and len(body) > 500:
        md.append("- The implementation shown above is truncated. Refer to the source file for the complete implementation.")
    md.append(f"- Generated on: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    md.append("")
    
    return "\n".join(md)


def generate_timestamp_filename(base_name: str = "output") -> str:
    """
    Generates a filename with timestamp.
    
    Args:
        base_name (str): Base name for the file
        
    Returns:
        str: Filename with timestamp (e.g., output_20241201_143022.md)
    """
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    return f"{base_name}_{timestamp}.md"


def generate_summary_report(
    all_objects: List[Dict],
    output_summary: Dict,
    username: str = "default"
) -> str:
    """
    Generates a summary report of all converted procedures.
    
    Args:
        all_objects (List[Dict]): List of all parsed SQL objects
        output_summary (Dict): Summary of conversion results
        username (str): Username for user-specific paths
        
    Returns:
        str: Generated markdown summary report
    """
    md = []
    
    md.append("# Stored Procedure Documentation Conversion Summary")
    md.append("")
    md.append(f"**Generated on:** {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    md.append("")
    md.append(f"**Username:** {username}")
    md.append("")
    
    # Statistics
    md.append("## Statistics")
    md.append("")
    total_procedures = len([obj for obj in all_objects if obj.get('type') == 'procedure'])
    total_functions = len([obj for obj in all_objects if obj.get('type') == 'function'])
    total_views = len([obj for obj in all_objects if obj.get('type') == 'view'])
    
    md.append(f"- **Total Procedures:** {total_procedures}")
    md.append(f"- **Total Functions:** {total_functions}")
    md.append(f"- **Total Views:** {total_views}")
    md.append(f"- **Total Objects:** {len(all_objects)}")
    md.append(f"- **Successfully Documented:** {output_summary.get('success_count', 0)}")
    md.append(f"- **Failed:** {output_summary.get('failed_count', 0)}")
    md.append("")
    
    # List all objects
    md.append("## Documented Objects")
    md.append("")
    md.append("| Type | Name | Status |")
    md.append("|------|------|--------|")
    
    for obj in all_objects:
        obj_type = obj.get('type', 'unknown').upper()
        obj_name = obj.get('full_name', obj.get('name', 'Unknown'))
        status = "✓ Documented" if obj.get('documented', False) else "✗ Failed"
        md.append(f"| {obj_type} | `{obj_name}` | {status} |")
    
    md.append("")
    
    # Validation results
    if output_summary.get('validation_results'):
        md.append("## Validation Results")
        md.append("")
        validation = output_summary.get('validation_results', {})
        
        if validation.get('all_valid', False):
            md.append("✅ All documentation files validated successfully.")
        else:
            md.append("⚠️ Some documentation files failed validation.")
            md.append("")
            errors = validation.get('errors', [])
            if errors:
                md.append("### Errors:")
                for error in errors:
                    md.append(f"- {error}")
        
        md.append("")
    
    return "\n".join(md)

