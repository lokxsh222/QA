"""Simple test to verify stored_proc_doc_agent files are correct."""
import sys
import os

# Add project root to path (4 levels up from this file: stored_proc_doc_agent -> sub_agents -> super_agent -> super_flow_agent -> root)
_project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

print("=" * 60)
print("Testing Stored Procedure Doc Agent Files")
print("=" * 60)

# Test 1: Check if SQL parser functions can be imported
try:
    print("\n1. Testing SQL parser tools...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.tools.sql_parser import find_sql_files, parse_sql_procedures
    print("   [OK] SQL parser tools imported")
except Exception as e:
    print(f"   [FAIL] SQL parser import failed: {e}")
    import traceback
    traceback.print_exc()

# Test 2: Check markdown generator
try:
    print("\n2. Testing markdown generator...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.tools.markdown_generator import generate_markdown_documentation, generate_timestamp_filename
    print("   [OK] Markdown generator imported")
except Exception as e:
    print(f"   [FAIL] Markdown generator import failed: {e}")

# Test 3: Check validator
try:
    print("\n3. Testing validator...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.tools.validator import validate_markdown_syntax
    print("   [OK] Validator imported")
except Exception as e:
    print(f"   [FAIL] Validator import failed: {e}")

# Test 4: Check paths
try:
    print("\n4. Testing paths configuration...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.tools.paths import INPUT_DIR, OUTPUT_DIR, SQL_EXTENSIONS
    print(f"   [OK] Paths imported")
    print(f"   - INPUT_DIR: {INPUT_DIR}")
    print(f"   - OUTPUT_DIR: {OUTPUT_DIR}")
    print(f"   - SQL_EXTENSIONS: {SQL_EXTENSIONS}")
except Exception as e:
    print(f"   [FAIL] Paths import failed: {e}")

# Test 5: Test SQL parser with sample SQL
try:
    print("\n5. Testing SQL parser with sample SQL...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.tools.sql_parser import parse_sql_procedures
    
    sample_sql = """
    CREATE PROCEDURE GetUserData
    @UserId INT,
    @UserName NVARCHAR(50) = NULL
    AS
    BEGIN
        SELECT * FROM Users WHERE UserId = @UserId
    END
    """
    
    result = parse_sql_procedures(sample_sql, "test.sql")
    print(f"   [OK] SQL parser executed")
    print(f"   - Found {len(result)} SQL objects")
    if result:
        print(f"   - First object: {result[0].get('name', 'Unknown')}")
        print(f"   - Type: {result[0].get('type', 'Unknown')}")
        print(f"   - Parameters: {len(result[0].get('parameters', []))}")
except Exception as e:
    print(f"   [FAIL] SQL parser execution failed: {e}")
    import traceback
    traceback.print_exc()

# Test 6: Test markdown generation
try:
    print("\n6. Testing markdown generation...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.tools.markdown_generator import generate_markdown_documentation, generate_timestamp_filename
    
    test_obj = {
        'type': 'procedure',
        'name': 'GetUserData',
        'full_name': 'GetUserData',
        'parameters': [
            {'name': '@UserId', 'type': 'INT', 'direction': 'IN', 'default': None}
        ],
        'body': 'SELECT * FROM Users WHERE UserId = @UserId',
        'filename': 'test.sql'
    }
    
    test_analysis = {
        'tables_used': ['Users'],
        'queries': ['SELECT'],
        'control_flow': [],
        'procedures_called': []
    }
    
    md = generate_markdown_documentation(test_obj, test_analysis, "testuser")
    print(f"   [OK] Markdown generation executed")
    print(f"   - Generated {len(md)} characters of markdown")
    
    filename = generate_timestamp_filename()
    print(f"   - Sample filename: {filename}")
except Exception as e:
    print(f"   [FAIL] Markdown generation failed: {e}")
    import traceback
    traceback.print_exc()

print("\n" + "=" * 60)
print("Core functionality tests completed!")
print("=" * 60)

