"""SQL parser for extracting stored procedures and their metadata."""
import os
import re
from typing import List, Dict, Optional
from .paths import SQL_EXTENSIONS
import gcsfs


def find_sql_files(base_dir: str) -> tuple[List[str], List[str]]:
    """
    Recursively finds all SQL files in base_dir.
    Works with both Google Cloud Storage (gs://) paths and local file paths.

    Args:
        base_dir (str): The root directory to search, can be GCS path or local path.

    Returns:
        tuple: (
            list of full absolute file paths,
            list of just file names (no extension)
        )
    """
    full_paths = []
    file_names_no_ext = []

    if base_dir.startswith("gs://"):
        # Handle Google Cloud Storage paths
        fs = gcsfs.GCSFileSystem()
        try:
            # List all files recursively in the GCS bucket/path
            all_files = fs.find(base_dir)
            for file_path in all_files:
                if any(file_path.lower().endswith(ext.lower()) for ext in SQL_EXTENSIONS):
                    full_paths.append(file_path)
                    # Extract filename without path and extension
                    file_name = os.path.basename(file_path)
                    file_name_without_ext = os.path.splitext(file_name)[0]
                    file_names_no_ext.append(file_name_without_ext)
        except Exception as e:
            print(f"Error accessing GCS path '{base_dir}': {e}")
    else:
        # Handle local file paths
        for root, _, files in os.walk(base_dir):
            for file in files:
                if any(file.lower().endswith(ext.lower()) for ext in SQL_EXTENSIONS):
                    full_path = os.path.abspath(os.path.join(root, file)).replace(os.sep, '/')
                    full_paths.append(full_path)
                    # Remove extension from filename
                    file_name_without_ext = os.path.splitext(file)[0]
                    file_names_no_ext.append(file_name_without_ext)

    print(f"Found {len(full_paths)} SQL files in {base_dir}.")
    return full_paths, file_names_no_ext


def read_sql_file(file_path: str) -> Optional[Dict]:
    """
    Reads the content of a SQL file.
    Works with both Google Cloud Storage (gs://) paths and local file paths.

    Args:
        file_path (str): Path to the SQL file, can be GCS path or local path.

    Returns:
        dict: {'content': str, 'filename': str} if valid, None otherwise.
    """
    if file_path and file_path.startswith("gs://"):
        # Handle Google Cloud Storage paths
        fs = gcsfs.GCSFileSystem()
        try:
            if not fs.exists(file_path):
                print(f"GCS file does not exist: {file_path}")
                return None
                
            with fs.open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
            return {"content": content, "filename": os.path.basename(file_path)}
        except Exception as e:
            print(f"Error reading GCS file: {e}")
            return None
    else:
        # Handle local file paths
        if not os.path.isfile(file_path):
            print(f"File does not exist: {file_path}")
            return None

        try:
            with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
            return {"content": content, "filename": os.path.basename(file_path)}
        except Exception as e:
            print(f"Error reading file: {e}")
            return None


def parse_sql_procedures(sql_content: str, filename: str) -> List[Dict]:
    """
    Parses SQL content to extract stored procedures, functions, and other SQL objects.
    
    Args:
        sql_content (str): The SQL file content
        filename (str): The name of the SQL file
        
    Returns:
        List[Dict]: List of dictionaries containing parsed SQL objects with metadata
    """
    procedures = []
    
    # Remove line comments and block comments for parsing (but preserve for documentation)
    # We'll process comments separately
    
    # Patterns for different SQL dialects
    patterns = {
        'procedure': [
            # SQL Server
            r'(?i)(?:CREATE\s+)?PROCEDURE\s+(?:\[?(\w+)\]?\.)?\[?(\w+)\]?\s*',
            # MySQL
            r'(?i)(?:CREATE\s+)?PROCEDURE\s+`?(\w+)`?\s*',
            # PostgreSQL
            r'(?i)(?:CREATE\s+)?(?:OR\s+REPLACE\s+)?PROCEDURE\s+(\w+)\s*',
        ],
        'function': [
            # SQL Server
            r'(?i)(?:CREATE\s+)?FUNCTION\s+(?:\[?(\w+)\]?\.)?\[?(\w+)\]?\s*',
            # MySQL
            r'(?i)(?:CREATE\s+)?FUNCTION\s+`?(\w+)`?\s*',
            # PostgreSQL
            r'(?i)(?:CREATE\s+)?(?:OR\s+REPLACE\s+)?FUNCTION\s+(\w+)\s*',
        ],
        'view': [
            r'(?i)(?:CREATE\s+)?(?:OR\s+REPLACE\s+)?VIEW\s+(?:\[?(\w+)\]?\.)?\[?(\w+)\]?\s*',
        ],
    }
    
    # Find procedure/function/view definitions
    objects_found = []
    
    # Match CREATE PROCEDURE/FUNCTION/VIEW
    all_patterns = []
    for obj_type, pattern_list in patterns.items():
        for pattern in pattern_list:
            all_patterns.append((pattern, obj_type))
    
    # Find all matches
    for pattern, obj_type in all_patterns:
        matches = list(re.finditer(pattern, sql_content))
        for match in matches:
            start_pos = match.start()
            # Find the corresponding AS/BEGIN and END
            remaining = sql_content[start_pos:]
            
            # Try to find the body (between AS/BEGIN and END)
            body_match = re.search(r'\b(?:AS|BEGIN)\b', remaining, re.IGNORECASE)
            if body_match:
                body_start = start_pos + body_match.end()
                # Find matching END
                # This is a simplified approach - may need refinement for nested BEGIN/END
                end_match = re.search(r'\bEND\b', remaining[body_match.end():], re.IGNORECASE)
                if end_match:
                    body_end = start_pos + body_match.end() + end_match.start()
                    body = remaining[body_match.end():end_match.start() + body_match.end()]
                else:
                    body_end = len(sql_content)
                    body = remaining[body_match.end():]
            else:
                body_start = start_pos + match.end()
                body_end = len(sql_content)
                body = remaining[match.end():]
            
            # Extract parameters if present
            param_section = remaining[0:body_match.start() if body_match else len(remaining)]
            params = extract_parameters(param_section)
            
            # Extract return type for functions
            return_type = None
            if obj_type == 'function':
                return_ret_match = re.search(r'RETURNS\s+(\w+)', param_section, re.IGNORECASE)
                if return_ret_match:
                    return_type = return_ret_match.group(1)
            
            # Get procedure/function name
            name_groups = [g for g in match.groups() if g]
            obj_name = name_groups[-1] if name_groups else f"unnamed_{obj_type}"
            
            objects_found.append({
                'type': obj_type,
                'name': obj_name,
                'schema': name_groups[0] if len(name_groups) > 1 else None,
                'full_name': '.'.join(name_groups) if name_groups else obj_name,
                'parameters': params,
                'return_type': return_type,
                'body': body.strip(),
                'full_definition': sql_content[start_pos:body_end].strip(),
                'start_position': start_pos,
                'end_position': body_end,
                'filename': filename
            })
    
    return objects_found


def extract_parameters(param_section: str) -> List[Dict]:
    """
    Extracts parameter definitions from SQL procedure/function signature.
    
    Args:
        param_section (str): The parameter section of the SQL definition
        
    Returns:
        List[Dict]: List of parameter dictionaries with name, type, direction, default
    """
    params = []
    
    # Pattern to match parameters: @param_name data_type [OUT] [= default]
    # Handles SQL Server, MySQL, PostgreSQL formats
    param_patterns = [
        # SQL Server: @param_name type [OUT] [= default]
        r'(?:@|:)?(\w+)\s+(\w+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)\s*(?:(\w+))?\s*(?:=\s*([^\s,]+))?',
        # MySQL/PostgreSQL: param_name type [OUT] [DEFAULT default]
        r'(\w+)\s+(\w+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)\s*(?:(\w+))?\s*(?:DEFAULT\s+([^\s,]+))?',
    ]
    
    for pattern in param_patterns:
        matches = re.finditer(pattern, param_section, re.IGNORECASE)
        for match in matches:
            param_name = match.group(1)
            param_type = match.group(2)
            direction = match.group(3) if match.lastindex >= 3 and match.group(3) else None
            default = match.group(4) if match.lastindex >= 4 and match.group(4) else None
            
            # Clean up direction
            if direction and direction.upper() not in ['IN', 'OUT', 'INOUT', 'INPUT', 'OUTPUT']:
                default = direction
                direction = None
            
            params.append({
                'name': param_name,
                'type': param_type.strip(),
                'direction': direction.upper() if direction else 'IN',
                'default': default,
                'description': ''  # Will be filled from comments if found
            })
    
    return params


def analyze_sql_logic(body: str) -> Dict:
    """
    Analyzes SQL procedure body to extract logic patterns.
    
    Args:
        body (str): The body of the SQL procedure/function
        
    Returns:
        Dict: Analysis results including queries, control flow, dependencies
    """
    analysis = {
        'queries': [],
        'control_flow': [],
        'tables_used': set(),
        'procedures_called': set(),
        'has_transactions': False,
        'has_error_handling': False,
        'has_cursors': False,
        'complexity_score': 0
    }
    
    # Find SELECT, INSERT, UPDATE, DELETE statements
    query_patterns = {
        'SELECT': r'(?i)\bSELECT\s+',
        'INSERT': r'(?i)\bINSERT\s+(?:INTO\s+)?',
        'UPDATE': r'(?i)\bUPDATE\s+',
        'DELETE': r'(?i)\bDELETE\s+(?:FROM\s+)?',
    }
    
    for query_type, pattern in query_patterns.items():
        matches = re.finditer(pattern, body)
        for match in matches:
            # Extract table name from query
            context = body[max(0, match.start()-50):match.end()+200]
            table_match = re.search(r'(?:FROM|INTO|UPDATE)\s+(\w+)', context, re.IGNORECASE)
            if table_match:
                analysis['tables_used'].add(table_match.group(1))
            analysis['queries'].append(query_type)
    
    # Check for control flow
    if re.search(r'\bIF\s+', body, re.IGNORECASE):
        analysis['control_flow'].append('IF/ELSE')
    if re.search(r'\bWHILE\s+', body, re.IGNORECASE):
        analysis['control_flow'].append('WHILE')
    if re.search(r'\bCASE\s+', body, re.IGNORECASE):
        analysis['control_flow'].append('CASE')
    
    # Check for transactions
    if re.search(r'\b(BEGIN\s+TRANSACTION|COMMIT|ROLLBACK)\b', body, re.IGNORECASE):
        analysis['has_transactions'] = True
    
    # Check for error handling
    if re.search(r'\bTRY\s*\{|\bCATCH\b', body, re.IGNORECASE):
        analysis['has_error_handling'] = True
    
    # Check for cursors
    if re.search(r'\b(DECLARE|OPEN|FETCH|CLOSE)\s+.*CURSOR\b', body, re.IGNORECASE):
        analysis['has_cursors'] = True
    
    # Find procedure calls
    proc_call_pattern = r'(?i)EXEC(?:UTE)?\s+(?:\[?(\w+)\]?\.)?\[?(\w+)\]?'
    proc_matches = re.finditer(proc_call_pattern, body)
    for match in proc_matches:
        if match.groups()[1]:
            analysis['procedures_called'].add(match.groups()[1])
    
    # Calculate complexity (simplified)
    analysis['complexity_score'] = (
        len(analysis['queries']) * 2 +
        len(analysis['control_flow']) * 3 +
        (10 if analysis['has_transactions'] else 0) +
        (5 if analysis['has_error_handling'] else 0) +
        (8 if analysis['has_cursors'] else 0)
    )
    
    # Convert sets to lists for JSON serialization
    analysis['tables_used'] = list(analysis['tables_used'])
    analysis['procedures_called'] = list(analysis['procedures_called'])
    
    return analysis

