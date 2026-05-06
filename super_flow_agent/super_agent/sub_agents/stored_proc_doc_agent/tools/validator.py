"""Validator for generated markdown documentation."""
import re
from typing import Dict, List, Optional


def validate_markdown_syntax(markdown_content: str) -> Dict:
    """
    Validates markdown syntax and structure.
    
    Args:
        markdown_content (str): The markdown content to validate
        
    Returns:
        Dict: Validation results with status and errors
    """
    errors = []
    warnings = []
    
    # Check for proper title (h1)
    if not re.search(r'^#\s+', markdown_content, re.MULTILINE):
        errors.append("Missing main title (h1)")
    
    # Check for balanced code blocks
    code_block_count = len(re.findall(r'```', markdown_content))
    if code_block_count % 2 != 0:
        errors.append("Unbalanced code block markers (```)")
    
    # Check for table syntax (if tables are present)
    table_pattern = r'\|.*\|'
    tables = re.findall(table_pattern, markdown_content, re.MULTILINE)
    if tables:
        # Check if table headers have proper separator rows
        for i, line in enumerate(markdown_content.split('\n')):
            if re.match(table_pattern, line.strip()):
                # Check next line for separator
                next_lines = markdown_content.split('\n')[i+1:i+3]
                has_separator = any(re.match(r'\|[\s\-:]+\|', nl.strip()) for nl in next_lines)
                if not has_separator and i == 0:
                    warnings.append("Table may be missing header separator row")
                break
    
    # Check for broken links (basic check)
    link_pattern = r'\[([^\]]+)\]\(([^\)]+)\)'
    links = re.findall(link_pattern, markdown_content)
    for link_text, link_url in links:
        if not link_url.startswith(('http://', 'https://', '#', '/')):
            if '.' not in link_url and not link_url.startswith('#'):
                warnings.append(f"Potentially broken link: [{link_text}]({link_url})")
    
    # Check for required sections (basic structure)
    required_sections = ['Overview', 'Parameters']
    content_lower = markdown_content.lower()
    for section in required_sections:
        if section.lower() not in content_lower:
            warnings.append(f"Missing recommended section: {section}")
    
    is_valid = len(errors) == 0
    
    return {
        'valid': is_valid,
        'errors': errors,
        'warnings': warnings,
        'error_count': len(errors),
        'warning_count': len(warnings)
    }


def validate_sql_object_completeness(sql_object: Dict, markdown_content: str) -> Dict:
    """
    Validates that all SQL object components are documented in the markdown.
    
    Args:
        sql_object (Dict): The parsed SQL object
        markdown_content (str): The generated markdown documentation
        
    Returns:
        Dict: Validation results
    """
    errors = []
    warnings = []
    
    # Check if object name is in title
    obj_name = sql_object.get('full_name', sql_object.get('name', ''))
    if obj_name and obj_name not in markdown_content:
        warnings.append(f"Object name '{obj_name}' not prominently displayed in documentation")
    
    # Check parameters documentation
    params = sql_object.get('parameters', [])
    if params:
        for param in params:
            param_name = param.get('name', '')
            if param_name:
                # Remove @ symbol for matching
                param_name_clean = param_name.lstrip('@')
                if param_name_clean not in markdown_content and param_name not in markdown_content:
                    errors.append(f"Parameter '{param_name}' not documented in markdown")
    
    # Check if body/implementation is mentioned (even if truncated)
    if sql_object.get('body'):
        if 'implementation' not in markdown_content.lower() and 'body' not in markdown_content.lower():
            warnings.append("SQL implementation not clearly documented")
    
    # Check return type documentation (for functions)
    if sql_object.get('type') == 'function' and sql_object.get('return_type'):
        if 'return' not in markdown_content.lower():
            errors.append("Function return type not documented")
    
    is_valid = len(errors) == 0
    
    return {
        'valid': is_valid,
        'errors': errors,
        'warnings': warnings,
        'error_count': len(errors),
        'warning_count': len(warnings)
    }


def validate_all_documentation(
    sql_objects: List[Dict],
    generated_docs: List[Dict]
) -> Dict:
    """
    Validates all generated documentation files.
    
    Args:
        sql_objects (List[Dict]): List of all parsed SQL objects
        generated_docs (List[Dict]): List of generated documentation with metadata
        
    Returns:
        Dict: Overall validation results
    """
    all_valid = True
    errors = []
    warnings = []
    object_validations = []
    
    # Create a map of object name to SQL object
    obj_map = {obj.get('full_name', obj.get('name', '')): obj for obj in sql_objects}
    
    for doc in generated_docs:
        obj_name = doc.get('object_name', '')
        sql_object = obj_map.get(obj_name)
        
        if not sql_object:
            warnings.append(f"SQL object not found for documentation: {obj_name}")
            continue
        
        # Validate markdown syntax
        md_validation = validate_markdown_syntax(doc.get('content', ''))
        
        # Validate completeness
        completeness_validation = validate_sql_object_completeness(
            sql_object,
            doc.get('content', '')
        )
        
        # Combine results
        obj_validation = {
            'object_name': obj_name,
            'markdown_valid': md_validation['valid'],
            'completeness_valid': completeness_validation['valid'],
            'valid': md_validation['valid'] and completeness_validation['valid'],
            'errors': md_validation['errors'] + completeness_validation['errors'],
            'warnings': md_validation['warnings'] + completeness_validation['warnings']
        }
        
        object_validations.append(obj_validation)
        
        if not obj_validation['valid']:
            all_valid = False
            errors.extend([f"{obj_name}: {e}" for e in obj_validation['errors']])
        
        warnings.extend([f"{obj_name}: {w}" for w in obj_validation['warnings']])
    
    return {
        'all_valid': all_valid,
        'errors': errors,
        'warnings': warnings,
        'object_validations': object_validations,
        'total_objects': len(sql_objects),
        'validated_count': len(object_validations),
        'valid_count': sum(1 for v in object_validations if v['valid']),
        'invalid_count': sum(1 for v in object_validations if not v['valid'])
    }

