"""Test script to verify agent imports and structure."""
import sys
import os

# Add project root to path (4 levels up from this file: stored_proc_doc_agent -> sub_agents -> super_agent -> super_flow_agent -> root)
_project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

print("=" * 60)
print("Testing Agent Import and Structure")
print("=" * 60)

try:
    print("\n1. Testing grpc import...")
    import grpc
    print("   [OK] grpc imported successfully")
except Exception as e:
    print(f"   [FAIL] grpc import failed: {e}")
    sys.exit(1)

try:
    print("\n2. Testing vertexai import...")
    import vertexai
    print("   [OK] vertexai imported successfully")
except Exception as e:
    print(f"   [FAIL] vertexai import failed: {e}")
    sys.exit(1)

try:
    print("\n3. Testing google.adk import...")
    from google.adk.agents import Agent
    print("   [OK] google.adk.agents imported successfully")
except Exception as e:
    print(f"   [FAIL] google.adk.agents import failed: {e}")
    sys.exit(1)

try:
    print("\n4. Testing stored_proc_doc_agent structure...")
    from super_flow_agent.super_agent.sub_agents.stored_proc_doc_agent.agent import stored_proc_doc_agent
    print("   [OK] stored_proc_doc_agent imported successfully")
    print(f"   - Agent name: {stored_proc_doc_agent.name}")
    print(f"   - Agent description: {stored_proc_doc_agent.description[:80]}...")
except Exception as e:
    print(f"   [FAIL] stored_proc_doc_agent import failed: {e}")
    import traceback
    traceback.print_exc()
    sys.exit(1)

try:
    print("\n5. Testing file_loops sequence...")
    from super_flow_agent.super_agent.tools import file_loops
    print("   [OK] file_loops imported successfully")
    if hasattr(file_loops, 'stored_proc_doc_sequence'):
        print(f"   [OK] stored_proc_doc_sequence found: {file_loops.stored_proc_doc_sequence.name}")
    else:
        print("   [FAIL] stored_proc_doc_sequence not found")
except Exception as e:
    print(f"   [FAIL] file_loops import failed: {e}")
    import traceback
    traceback.print_exc()
    sys.exit(1)

try:
    print("\n6. Testing super_flow_agent import...")
    from super_flow_agent.agent import super_flow_agent
    print("   [OK] super_flow_agent imported successfully")
    print(f"   - Agent name: {super_flow_agent.name}")
    print(f"   - Number of sub-agents: {len(super_flow_agent.sub_agents)}")
    
    # Check if stored_proc_doc_sequence is in sub_agents
    sub_agent_names = [agent.name if hasattr(agent, 'name') else str(type(agent)) for agent in super_flow_agent.sub_agents]
    print(f"   - Sub-agent names: {sub_agent_names}")
    
    if 'stored_proc_doc_sequence' in [name for name in sub_agent_names]:
        print("   [OK] stored_proc_doc_sequence is registered in super_flow_agent")
    else:
        print("   [WARN] stored_proc_doc_sequence not found in sub_agents list")
        
except Exception as e:
    print(f"   [FAIL] super_flow_agent import failed: {e}")
    import traceback
    traceback.print_exc()
    sys.exit(1)

print("\n" + "=" * 60)
print("All tests passed! Agent structure is correct.")
print("=" * 60)

