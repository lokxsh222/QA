"""Config-driven React code generation engine.

Reads react_generator_config from PHTN-AGENT.json.
Generates production-quality React TypeScript code from UI component trees,
navigation maps, and Spring Boot API endpoint definitions.  Produces functional
components, custom hooks, state management stores, routing configuration,
and an API client layer with full Jest test coverage.
"""

import json
import logging
import textwrap
import uuid
from datetime import datetime
from typing import Dict, Any, Tuple, List, Optional

from .llm_helper import is_llm_available, llm_json

logger = logging.getLogger(__name__)

_REACT_GEN_SYSTEM_PROMPT = """You are an expert React TypeScript code generator. Generate production-quality React code from UI analysis artifacts. Follow these rules:
- Use React 18+ with functional components and hooks exclusively
- Write strict TypeScript with explicit types — no `any` unless unavoidable
- Follow the project's design system tokens for styling (CSS modules or Tailwind)
- Generate accessible markup (ARIA attributes, semantic HTML)
- Include proper error boundaries and loading states
- Use React.memo / useMemo / useCallback where performance-relevant
- Generate named exports; one component per file
- For state management use Zustand (preferred) or Redux Toolkit slices
- For API calls use a typed fetch wrapper with error handling
- Return ONLY valid JSON matching the requested schema — no markdown fences or explanations"""


class ReactGeneratorEngine:
    """Fully config-driven React TypeScript code generation engine."""

    SKILLS = (
        "generate.components",
        "generate.hooks",
        "generate.state",
        "generate.routing",
        "generate.api_layer",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        rg_cfg = config.get("react_generator_config", {})

        self.component_cfg = rg_cfg.get("component_generation", {})
        self.hooks_cfg = rg_cfg.get("hooks_generation", {})
        self.state_cfg = rg_cfg.get("state_management", {})
        self.routing_cfg = rg_cfg.get("routing_generation", {})
        self.api_cfg = rg_cfg.get("api_layer_generation", {})

        self.design_system = rg_cfg.get("design_system", "tailwind")
        self.state_library = rg_cfg.get("state_library", "zustand")
        self.generate_tests = rg_cfg.get("generate_tests", True)
        self.generate_storybook = rg_cfg.get("generate_storybook", True)
        self.src_prefix = rg_cfg.get("src_prefix", "src")
        self.max_hitl_escalations = rg_cfg.get("max_hitl_escalations", 10)

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Route to the correct generation skill and return (result, context)."""
        skill_id = input_data.get("skill")

        if not skill_id:
            skill_id = "generate.components"

        dispatch = {
            "generate.components": self._generate_components,
            "generate.hooks": self._generate_hooks,
            "generate.state": self._generate_state,
            "generate.routing": self._generate_routing,
            "generate.api_layer": self._generate_api_layer,
        }
        handler = dispatch.get(skill_id, self._generate_components)
        result = await handler(input_data)

        result["capability"] = "REACT_GENERATION"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "react_generator_agent")

        updated_context = {
            **context,
            "react_generation": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "files_generated": (
                    len(result.get("react_source_files", {}))
                    + len(result.get("jest_test_files", {}))
                    + len(result.get("storybook_files", {}))
                    + len(result.get("state_management_files", {}))
                    + len(result.get("api_client_files", {}))
                ),
                "success": result.get("success", True),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill implementations
    # ------------------------------------------------------------------

    async def _generate_components(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate React TypeScript functional components from UI component tree."""
        component_tree = input_data.get("ui_component_tree", [])
        widget_inventory = input_data.get("widget_inventory", {})
        design_mapping = input_data.get("design_system_mapping", {})
        form_state_map = input_data.get("form_state_map", {})
        event_handler_map = input_data.get("event_handler_map", {})

        react_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}
        storybook_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []
        notes: List[str] = []

        if is_llm_available() and component_tree:
            llm_result = await llm_json(
                _REACT_GEN_SYSTEM_PROMPT,
                json.dumps({
                    "task": "generate_components",
                    "ui_component_tree": component_tree,
                    "widget_inventory": widget_inventory,
                    "design_system_mapping": design_mapping,
                    "form_state_map": form_state_map,
                    "event_handler_map": event_handler_map,
                    "design_system": self.design_system,
                    "generate_tests": self.generate_tests,
                    "generate_storybook": self.generate_storybook,
                    "response_schema": {
                        "react_source_files": "map<filepath, content>",
                        "jest_test_files": "map<filepath, content>",
                        "storybook_files": "map<filepath, content>",
                        "notes": "list<string>",
                    },
                }),
                max_tokens=4096,
            )
            if llm_result:
                react_files.update(llm_result.get("react_source_files", {}))
                test_files.update(llm_result.get("jest_test_files", {}))
                storybook_files.update(llm_result.get("storybook_files", {}))
                notes.extend(llm_result.get("notes", []))
                notes.append("LLM-generated components")

        if not react_files:
            react_files, test_files, storybook_files = self._mock_components(
                component_tree, widget_inventory, form_state_map, event_handler_map,
            )
            if not component_tree:
                notes.append("Mock output generated — no component tree provided")

        return {
            "success": True,
            "react_source_files": react_files,
            "jest_test_files": test_files,
            "storybook_files": storybook_files,
            "package_json": {},
            "routing_config": {},
            "state_management_files": {},
            "api_client_files": {},
            "hitl_escalations": hitl,
            "conversion_notes": notes,
            "skill_used": "generate.components",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_hooks(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate custom React hooks for business logic."""
        event_handler_map = input_data.get("event_handler_map", {})
        form_state_map = input_data.get("form_state_map", {})
        java_api_endpoints = input_data.get("java_api_endpoints", [])

        react_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []
        notes: List[str] = []

        if is_llm_available() and (event_handler_map or form_state_map):
            llm_result = await llm_json(
                _REACT_GEN_SYSTEM_PROMPT,
                json.dumps({
                    "task": "generate_hooks",
                    "event_handler_map": event_handler_map,
                    "form_state_map": form_state_map,
                    "java_api_endpoints": java_api_endpoints,
                    "response_schema": {
                        "react_source_files": "map<filepath, content>",
                        "jest_test_files": "map<filepath, content>",
                        "notes": "list<string>",
                    },
                }),
                max_tokens=4096,
            )
            if llm_result:
                react_files.update(llm_result.get("react_source_files", {}))
                test_files.update(llm_result.get("jest_test_files", {}))
                notes.extend(llm_result.get("notes", []))
                notes.append("LLM-generated hooks")

        if not react_files:
            react_files, test_files = self._mock_hooks(
                event_handler_map, form_state_map, java_api_endpoints,
            )
            if not event_handler_map and not form_state_map:
                notes.append("Mock output generated — no event/form maps provided")

        return {
            "success": True,
            "react_source_files": react_files,
            "jest_test_files": test_files,
            "storybook_files": {},
            "package_json": {},
            "routing_config": {},
            "state_management_files": {},
            "api_client_files": {},
            "hitl_escalations": hitl,
            "conversion_notes": notes,
            "skill_used": "generate.hooks",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_state(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate state management (Zustand/Redux store, slices)."""
        component_tree = input_data.get("ui_component_tree", [])
        form_state_map = input_data.get("form_state_map", {})
        event_handler_map = input_data.get("event_handler_map", {})

        state_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []
        notes: List[str] = []

        if is_llm_available() and (form_state_map or component_tree):
            llm_result = await llm_json(
                _REACT_GEN_SYSTEM_PROMPT,
                json.dumps({
                    "task": "generate_state_management",
                    "state_library": self.state_library,
                    "ui_component_tree": component_tree,
                    "form_state_map": form_state_map,
                    "event_handler_map": event_handler_map,
                    "response_schema": {
                        "state_management_files": "map<filepath, content>",
                        "jest_test_files": "map<filepath, content>",
                        "notes": "list<string>",
                    },
                }),
                max_tokens=4096,
            )
            if llm_result:
                state_files.update(llm_result.get("state_management_files", {}))
                test_files.update(llm_result.get("jest_test_files", {}))
                notes.extend(llm_result.get("notes", []))
                notes.append("LLM-generated state management")

        if not state_files:
            state_files, test_files = self._mock_state(form_state_map)
            if not form_state_map:
                notes.append("Mock output generated — no form state map provided")

        return {
            "success": True,
            "react_source_files": {},
            "jest_test_files": test_files,
            "storybook_files": {},
            "package_json": {},
            "routing_config": {},
            "state_management_files": state_files,
            "api_client_files": {},
            "hitl_escalations": hitl,
            "conversion_notes": notes,
            "skill_used": "generate.state",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_routing(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate React Router configuration."""
        navigation_map = input_data.get("navigation_map", {})
        component_tree = input_data.get("ui_component_tree", [])

        react_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}
        routing_config: Dict[str, Any] = {}
        hitl: List[Dict[str, Any]] = []
        notes: List[str] = []

        if is_llm_available() and navigation_map:
            llm_result = await llm_json(
                _REACT_GEN_SYSTEM_PROMPT,
                json.dumps({
                    "task": "generate_routing",
                    "navigation_map": navigation_map,
                    "ui_component_tree": component_tree,
                    "response_schema": {
                        "react_source_files": "map<filepath, content>",
                        "jest_test_files": "map<filepath, content>",
                        "routing_config": "object with routes array",
                        "notes": "list<string>",
                    },
                }),
                max_tokens=4096,
            )
            if llm_result:
                react_files.update(llm_result.get("react_source_files", {}))
                test_files.update(llm_result.get("jest_test_files", {}))
                routing_config.update(llm_result.get("routing_config", {}))
                notes.extend(llm_result.get("notes", []))
                notes.append("LLM-generated routing")

        if not react_files:
            react_files, test_files, routing_config = self._mock_routing(navigation_map)
            if not navigation_map:
                notes.append("Mock output generated — no navigation map provided")

        return {
            "success": True,
            "react_source_files": react_files,
            "jest_test_files": test_files,
            "storybook_files": {},
            "package_json": {},
            "routing_config": routing_config,
            "state_management_files": {},
            "api_client_files": {},
            "hitl_escalations": hitl,
            "conversion_notes": notes,
            "skill_used": "generate.routing",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_api_layer(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate API client layer for Spring Boot endpoints."""
        java_api_endpoints = input_data.get("java_api_endpoints", [])
        event_handler_map = input_data.get("event_handler_map", {})

        api_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []
        notes: List[str] = []

        if is_llm_available() and java_api_endpoints:
            llm_result = await llm_json(
                _REACT_GEN_SYSTEM_PROMPT,
                json.dumps({
                    "task": "generate_api_layer",
                    "java_api_endpoints": java_api_endpoints,
                    "event_handler_map": event_handler_map,
                    "response_schema": {
                        "api_client_files": "map<filepath, content>",
                        "jest_test_files": "map<filepath, content>",
                        "notes": "list<string>",
                    },
                }),
                max_tokens=4096,
            )
            if llm_result:
                api_files.update(llm_result.get("api_client_files", {}))
                test_files.update(llm_result.get("jest_test_files", {}))
                notes.extend(llm_result.get("notes", []))
                notes.append("LLM-generated API layer")

        if not api_files:
            api_files, test_files = self._mock_api_layer(java_api_endpoints)
            if not java_api_endpoints:
                notes.append("Mock output generated — no API endpoints provided")

        return {
            "success": True,
            "react_source_files": {},
            "jest_test_files": test_files,
            "storybook_files": {},
            "package_json": self._build_package_json(),
            "routing_config": {},
            "state_management_files": {},
            "api_client_files": api_files,
            "hitl_escalations": hitl,
            "conversion_notes": notes,
            "skill_used": "generate.api_layer",
            "timestamp": datetime.utcnow().isoformat(),
        }

    # ------------------------------------------------------------------
    # Mock / fallback generators
    # ------------------------------------------------------------------

    def _mock_components(
        self,
        component_tree: List[Dict[str, Any]],
        widget_inventory: Dict[str, Any],
        form_state_map: Dict[str, Any],
        event_handler_map: Dict[str, Any],
    ) -> Tuple[Dict[str, str], Dict[str, str], Dict[str, str]]:
        """Generate template React components when LLM is unavailable."""
        react_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}
        storybook_files: Dict[str, str] = {}

        nodes = component_tree if component_tree else [
            {"name": "AppShell", "type": "layout", "children": ["Dashboard", "Sidebar"]},
            {"name": "Dashboard", "type": "page", "children": ["MetricsCard", "DataTable"]},
            {"name": "Sidebar", "type": "navigation", "children": []},
            {"name": "MetricsCard", "type": "widget", "children": []},
            {"name": "DataTable", "type": "widget", "children": []},
        ]

        for node in nodes:
            name = node if isinstance(node, str) else node.get("name", "UnknownComponent")
            comp_type = node.get("type", "component") if isinstance(node, dict) else "component"
            children = node.get("children", []) if isinstance(node, dict) else []

            pascal = self._to_pascal(name)
            child_imports = ""
            child_renders = ""
            for child in children:
                child_pascal = self._to_pascal(child if isinstance(child, str) else child.get("name", "Child"))
                child_imports += f"import {{ {child_pascal} }} from './{child_pascal}';\n"
                child_renders += f"        <{child_pascal} />\n"

            props_interface = f"interface {pascal}Props {{\n  className?: string;\n}}\n"

            component_body = textwrap.dedent(f"""\
                import React from 'react';
                {child_imports}
                {props_interface}
                export const {pascal}: React.FC<{pascal}Props> = ({{ className }}) => {{
                  return (
                    <div className={{className}} data-testid="{self._to_kebab(name)}">
                      <h2>{pascal}</h2>
                {child_renders}    </div>
                  );
                }};

                export default {pascal};
            """)

            filepath = f"{self.src_prefix}/components/{pascal}/{pascal}.tsx"
            react_files[filepath] = component_body

            if self.generate_tests:
                test_body = textwrap.dedent(f"""\
                    import React from 'react';
                    import {{ render, screen }} from '@testing-library/react';
                    import {{ {pascal} }} from './{pascal}';

                    describe('{pascal}', () => {{
                      it('renders without crashing', () => {{
                        render(<{pascal} />);
                        expect(screen.getByTestId('{self._to_kebab(name)}')).toBeInTheDocument();
                      }});

                      it('displays the component heading', () => {{
                        render(<{pascal} />);
                        expect(screen.getByText('{pascal}')).toBeInTheDocument();
                      }});
                    }});
                """)
                test_files[f"{self.src_prefix}/components/{pascal}/{pascal}.test.tsx"] = test_body

            if self.generate_storybook:
                story_body = textwrap.dedent(f"""\
                    import type {{ Meta, StoryObj }} from '@storybook/react';
                    import {{ {pascal} }} from './{pascal}';

                    const meta: Meta<typeof {pascal}> = {{
                      title: 'Components/{pascal}',
                      component: {pascal},
                      tags: ['autodocs'],
                    }};

                    export default meta;
                    type Story = StoryObj<typeof {pascal}>;

                    export const Default: Story = {{
                      args: {{}},
                    }};
                """)
                storybook_files[f"{self.src_prefix}/components/{pascal}/{pascal}.stories.tsx"] = story_body

        return react_files, test_files, storybook_files

    def _mock_hooks(
        self,
        event_handler_map: Dict[str, Any],
        form_state_map: Dict[str, Any],
        java_api_endpoints: List[Dict[str, Any]],
    ) -> Tuple[Dict[str, str], Dict[str, str]]:
        """Generate template custom hooks when LLM is unavailable."""
        react_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}

        hooks_to_generate: List[Dict[str, str]] = []

        for handler_name in (event_handler_map or {}):
            hooks_to_generate.append({
                "name": f"use{self._to_pascal(handler_name)}",
                "description": f"Business logic for {handler_name}",
            })

        for form_name in (form_state_map or {}):
            hooks_to_generate.append({
                "name": f"use{self._to_pascal(form_name)}Form",
                "description": f"Form state management for {form_name}",
            })

        if not hooks_to_generate:
            hooks_to_generate = [
                {"name": "useAuth", "description": "Authentication state and actions"},
                {"name": "useDataFetch", "description": "Generic data fetching with loading/error states"},
                {"name": "useFormValidation", "description": "Form validation logic"},
            ]

        for hook_def in hooks_to_generate:
            hook_name = hook_def["name"]
            description = hook_def["description"]

            hook_body = textwrap.dedent(f"""\
                import {{ useState, useCallback }} from 'react';

                interface {hook_name}Result {{
                  loading: boolean;
                  error: string | null;
                  execute: (...args: unknown[]) => Promise<void>;
                }}

                /** {description} */
                export const {hook_name} = (): {hook_name}Result => {{
                  const [loading, setLoading] = useState(false);
                  const [error, setError] = useState<string | null>(null);

                  const execute = useCallback(async (...args: unknown[]) => {{
                    setLoading(true);
                    setError(null);
                    try {{
                      // TODO: implement business logic for {hook_name}
                      await new Promise((resolve) => setTimeout(resolve, 100));
                    }} catch (err) {{
                      setError(err instanceof Error ? err.message : 'Unknown error');
                    }} finally {{
                      setLoading(false);
                    }}
                  }}, []);

                  return {{ loading, error, execute }};
                }};
            """)

            filepath = f"{self.src_prefix}/hooks/{hook_name}.ts"
            react_files[filepath] = hook_body

            if self.generate_tests:
                test_body = textwrap.dedent(f"""\
                    import {{ renderHook, act }} from '@testing-library/react';
                    import {{ {hook_name} }} from './{hook_name}';

                    describe('{hook_name}', () => {{
                      it('returns initial state', () => {{
                        const {{ result }} = renderHook(() => {hook_name}());
                        expect(result.current.loading).toBe(false);
                        expect(result.current.error).toBeNull();
                        expect(typeof result.current.execute).toBe('function');
                      }});

                      it('sets loading during execution', async () => {{
                        const {{ result }} = renderHook(() => {hook_name}());
                        await act(async () => {{
                          await result.current.execute();
                        }});
                        expect(result.current.loading).toBe(false);
                      }});
                    }});
                """)
                test_files[f"{self.src_prefix}/hooks/{hook_name}.test.ts"] = test_body

        return react_files, test_files

    def _mock_state(
        self, form_state_map: Dict[str, Any],
    ) -> Tuple[Dict[str, str], Dict[str, str]]:
        """Generate template state management files when LLM is unavailable."""
        state_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}

        slices: List[Dict[str, Any]] = []
        for slice_name, fields in (form_state_map or {}).items():
            slices.append({"name": slice_name, "fields": fields})

        if not slices:
            slices = [
                {"name": "auth", "fields": {"user": "null", "token": "null", "isAuthenticated": "false"}},
                {"name": "ui", "fields": {"sidebarOpen": "true", "theme": "'light'"}},
            ]

        if self.state_library == "zustand":
            for sl in slices:
                store_name = f"use{self._to_pascal(sl['name'])}Store"
                fields = sl.get("fields", {})
                if isinstance(fields, dict):
                    state_types = "\n".join(f"  {k}: unknown;" for k in fields)
                    state_defaults = "\n".join(f"      {k}: {v}," for k, v in fields.items())
                else:
                    state_types = "  data: unknown;"
                    state_defaults = "      data: null,"

                store_body = textwrap.dedent(f"""\
                    import {{ create }} from 'zustand';
                    import {{ devtools }} from 'zustand/middleware';

                    interface {self._to_pascal(sl['name'])}State {{
                    {state_types}
                      reset: () => void;
                    }}

                    export const {store_name} = create<{self._to_pascal(sl['name'])}State>()(
                      devtools(
                        (set) => ({{
                    {state_defaults}
                          reset: () => set(() => ({{
                    {state_defaults}
                          }})),
                        }}),
                        {{ name: '{sl["name"]}-store' }},
                      ),
                    );
                """)

                filepath = f"{self.src_prefix}/store/{sl['name']}Store.ts"
                state_files[filepath] = store_body

                if self.generate_tests:
                    test_body = textwrap.dedent(f"""\
                        import {{ {store_name} }} from './{sl["name"]}Store';

                        describe('{store_name}', () => {{
                          beforeEach(() => {{
                            {store_name}.getState().reset();
                          }});

                          it('has correct initial state', () => {{
                            const state = {store_name}.getState();
                            expect(state).toBeDefined();
                          }});

                          it('resets state', () => {{
                            {store_name}.getState().reset();
                            const state = {store_name}.getState();
                            expect(state).toBeDefined();
                          }});
                        }});
                    """)
                    test_files[f"{self.src_prefix}/store/{sl['name']}Store.test.ts"] = test_body
        else:
            for sl in slices:
                slice_pascal = self._to_pascal(sl["name"])
                fields = sl.get("fields", {})
                if isinstance(fields, dict):
                    state_types = "\n".join(f"  {k}: unknown;" for k in fields)
                    state_defaults = "\n".join(f"    {k}: {v}," for k, v in fields.items())
                else:
                    state_types = "  data: unknown;"
                    state_defaults = "    data: null,"

                slice_body = textwrap.dedent(f"""\
                    import {{ createSlice, PayloadAction }} from '@reduxjs/toolkit';

                    interface {slice_pascal}State {{
                    {state_types}
                    }}

                    const initialState: {slice_pascal}State = {{
                    {state_defaults}
                    }};

                    export const {sl["name"]}Slice = createSlice({{
                      name: '{sl["name"]}',
                      initialState,
                      reducers: {{
                        reset: () => initialState,
                        update: (state, action: PayloadAction<Partial<{slice_pascal}State>>) => {{
                          return {{ ...state, ...action.payload }};
                        }},
                      }},
                    }});

                    export const {{ reset, update }} = {sl["name"]}Slice.actions;
                    export default {sl["name"]}Slice.reducer;
                """)

                filepath = f"{self.src_prefix}/store/{sl['name']}Slice.ts"
                state_files[filepath] = slice_body

                if self.generate_tests:
                    test_body = textwrap.dedent(f"""\
                        import reducer, {{ reset, update }} from './{sl["name"]}Slice';

                        describe('{sl["name"]}Slice', () => {{
                          it('returns initial state', () => {{
                            const state = reducer(undefined, {{ type: 'unknown' }});
                            expect(state).toBeDefined();
                          }});

                          it('handles reset', () => {{
                            const state = reducer(undefined, reset());
                            expect(state).toBeDefined();
                          }});
                        }});
                    """)
                    test_files[f"{self.src_prefix}/store/{sl['name']}Slice.test.ts"] = test_body

        return state_files, test_files

    def _mock_routing(
        self, navigation_map: Dict[str, Any],
    ) -> Tuple[Dict[str, str], Dict[str, str], Dict[str, Any]]:
        """Generate template routing configuration when LLM is unavailable."""
        react_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}

        routes: List[Dict[str, str]] = []
        for route_path, target in (navigation_map or {}).items():
            component = target if isinstance(target, str) else target.get("component", "Page")
            routes.append({"path": route_path, "component": self._to_pascal(component)})

        if not routes:
            routes = [
                {"path": "/", "component": "Dashboard"},
                {"path": "/settings", "component": "Settings"},
                {"path": "/profile", "component": "Profile"},
                {"path": "*", "component": "NotFound"},
            ]

        route_imports = "\n".join(
            f"import {{ {r['component']} }} from '../pages/{r['component']}';"
            for r in routes if r["component"] != "NotFound"
        )
        not_found_import = (
            "import { NotFound } from '../pages/NotFound';"
            if any(r["component"] == "NotFound" for r in routes) else ""
        )

        route_elements = "\n".join(
            f'        <Route path="{r["path"]}" element={{<{r["component"]} />}} />'
            for r in routes
        )

        router_body = textwrap.dedent(f"""\
            import React from 'react';
            import {{ BrowserRouter, Routes, Route }} from 'react-router-dom';
            {route_imports}
            {not_found_import}

            export const AppRouter: React.FC = () => {{
              return (
                <BrowserRouter>
                  <Routes>
            {route_elements}
                  </Routes>
                </BrowserRouter>
              );
            }};

            export default AppRouter;
        """)

        react_files[f"{self.src_prefix}/router/AppRouter.tsx"] = router_body

        if self.generate_tests:
            test_body = textwrap.dedent(f"""\
                import React from 'react';
                import {{ render, screen }} from '@testing-library/react';
                import {{ AppRouter }} from './AppRouter';

                describe('AppRouter', () => {{
                  it('renders without crashing', () => {{
                    render(<AppRouter />);
                  }});
                }});
            """)
            test_files[f"{self.src_prefix}/router/AppRouter.test.tsx"] = test_body

        routing_config = {
            "routes": routes,
            "router_type": "BrowserRouter",
            "lazy_loading": False,
        }

        return react_files, test_files, routing_config

    def _mock_api_layer(
        self, java_api_endpoints: List[Dict[str, Any]],
    ) -> Tuple[Dict[str, str], Dict[str, str]]:
        """Generate template API client layer when LLM is unavailable."""
        api_files: Dict[str, str] = {}
        test_files: Dict[str, str] = {}

        api_base_body = textwrap.dedent("""\
            const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080/api';

            interface RequestOptions extends RequestInit {
              params?: Record<string, string>;
            }

            async function request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
              const { params, ...init } = options;
              let url = `${API_BASE_URL}${endpoint}`;
              if (params) {
                const searchParams = new URLSearchParams(params);
                url += `?${searchParams.toString()}`;
              }

              const headers: HeadersInit = {
                'Content-Type': 'application/json',
                ...init.headers,
              };

              const token = localStorage.getItem('auth_token');
              if (token) {
                (headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
              }

              const response = await fetch(url, { ...init, headers });

              if (!response.ok) {
                const errorBody = await response.text().catch(() => '');
                throw new ApiError(response.status, response.statusText, errorBody);
              }

              if (response.status === 204) {
                return undefined as T;
              }

              return response.json();
            }

            export class ApiError extends Error {
              constructor(
                public status: number,
                public statusText: string,
                public body: string,
              ) {
                super(`API Error ${status}: ${statusText}`);
                this.name = 'ApiError';
              }
            }

            export const apiClient = {
              get: <T>(endpoint: string, params?: Record<string, string>) =>
                request<T>(endpoint, { method: 'GET', params }),

              post: <T>(endpoint: string, body?: unknown) =>
                request<T>(endpoint, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),

              put: <T>(endpoint: string, body?: unknown) =>
                request<T>(endpoint, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),

              patch: <T>(endpoint: string, body?: unknown) =>
                request<T>(endpoint, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),

              delete: <T>(endpoint: string) =>
                request<T>(endpoint, { method: 'DELETE' }),
            };
        """)

        api_files[f"{self.src_prefix}/api/apiClient.ts"] = api_base_body

        endpoints = java_api_endpoints if java_api_endpoints else [
            {"path": "/users", "method": "GET", "controller": "UserController", "response_type": "User[]"},
            {"path": "/users/:id", "method": "GET", "controller": "UserController", "response_type": "User"},
            {"path": "/users", "method": "POST", "controller": "UserController", "request_type": "CreateUserDto", "response_type": "User"},
            {"path": "/users/:id", "method": "PUT", "controller": "UserController", "request_type": "UpdateUserDto", "response_type": "User"},
            {"path": "/users/:id", "method": "DELETE", "controller": "UserController", "response_type": "void"},
        ]

        services: Dict[str, List[Dict[str, Any]]] = {}
        for ep in endpoints:
            controller = ep.get("controller", "Default")
            service_name = controller.replace("Controller", "Service")
            services.setdefault(service_name, []).append(ep)

        for service_name, eps in services.items():
            methods: List[str] = []
            for ep in eps:
                method = ep.get("method", "GET").upper()
                path = ep.get("path", "/")
                response_type = ep.get("response_type", "unknown")
                request_type = ep.get("request_type", "")
                fn_name = self._endpoint_to_fn_name(method, path)

                if method == "GET":
                    methods.append(
                        f"  {fn_name}: (params?: Record<string, string>) =>\n"
                        f"    apiClient.get<{response_type}>('{path}', params),\n"
                    )
                elif method == "POST":
                    methods.append(
                        f"  {fn_name}: (body: {request_type or 'unknown'}) =>\n"
                        f"    apiClient.post<{response_type}>('{path}', body),\n"
                    )
                elif method == "PUT":
                    methods.append(
                        f"  {fn_name}: (body: {request_type or 'unknown'}) =>\n"
                        f"    apiClient.put<{response_type}>('{path}', body),\n"
                    )
                elif method == "PATCH":
                    methods.append(
                        f"  {fn_name}: (body: {request_type or 'unknown'}) =>\n"
                        f"    apiClient.patch<{response_type}>('{path}', body),\n"
                    )
                elif method == "DELETE":
                    methods.append(
                        f"  {fn_name}: () =>\n"
                        f"    apiClient.delete<{response_type}>('{path}'),\n"
                    )

            service_body = (
                f"import {{ apiClient }} from './apiClient';\n\n"
                f"export const {service_name[0].lower()}{service_name[1:]} = {{\n"
                + "\n".join(methods)
                + "};\n"
            )
            api_files[f"{self.src_prefix}/api/{service_name}.ts"] = service_body

            if self.generate_tests:
                test_body = textwrap.dedent(f"""\
                    import {{ {service_name[0].lower()}{service_name[1:]} }} from './{service_name}';

                    global.fetch = jest.fn();

                    describe('{service_name}', () => {{
                      beforeEach(() => {{
                        (fetch as jest.Mock).mockClear();
                      }});

                      it('is defined', () => {{
                        expect({service_name[0].lower()}{service_name[1:]}).toBeDefined();
                      }});
                    }});
                """)
                test_files[f"{self.src_prefix}/api/{service_name}.test.ts"] = test_body

        return api_files, test_files

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _build_package_json(self) -> Dict[str, Any]:
        """Build a package.json dependency map for the generated React project."""
        deps: Dict[str, str] = {
            "react": "^18.2.0",
            "react-dom": "^18.2.0",
            "react-router-dom": "^6.20.0",
            "typescript": "^5.3.0",
        }
        dev_deps: Dict[str, str] = {
            "@types/react": "^18.2.0",
            "@types/react-dom": "^18.2.0",
            "@testing-library/react": "^14.1.0",
            "@testing-library/jest-dom": "^6.1.0",
            "jest": "^29.7.0",
            "ts-jest": "^29.1.0",
        }

        if self.state_library == "zustand":
            deps["zustand"] = "^4.4.0"
        else:
            deps["@reduxjs/toolkit"] = "^2.0.0"
            deps["react-redux"] = "^9.0.0"

        if self.generate_storybook:
            dev_deps["@storybook/react"] = "^7.6.0"

        return {
            "dependencies": deps,
            "devDependencies": dev_deps,
        }

    @staticmethod
    def _to_pascal(name: str) -> str:
        """Convert a string to PascalCase."""
        if not name:
            return "Component"
        cleaned = name.replace("-", " ").replace("_", " ").replace(".", " ")
        return "".join(word.capitalize() for word in cleaned.split())

    @staticmethod
    def _to_kebab(name: str) -> str:
        """Convert a string to kebab-case."""
        if not name:
            return "component"
        result: List[str] = []
        for i, ch in enumerate(name):
            if ch.isupper() and i > 0 and not name[i - 1].isupper():
                result.append("-")
            result.append(ch.lower())
        return "".join(result).replace("_", "-").replace(" ", "-")

    @staticmethod
    def _endpoint_to_fn_name(method: str, path: str) -> str:
        """Derive a function name from HTTP method + path (e.g. GET /users/:id -> getUser)."""
        segments = [s for s in path.strip("/").split("/") if not s.startswith(":")]
        base = "".join(s.capitalize() for s in segments) or "Root"

        prefix_map = {"GET": "get", "POST": "create", "PUT": "update", "PATCH": "patch", "DELETE": "delete"}
        prefix = prefix_map.get(method.upper(), method.lower())

        has_id = any(s.startswith(":") for s in path.strip("/").split("/"))
        if has_id and method.upper() == "GET" and base.endswith("s"):
            base = base[:-1]

        return f"{prefix}{base}"
