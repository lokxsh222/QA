"""Config-driven UI analysis engine for Smalltalk-to-React migration.

Reads ui_analysis_config from PHTN-AGENT.json.
Parses Smalltalk UI source (Morphic, Seaside/WAComponent, VisualWorks dialogs,
Spec widgets) and maps the component hierarchy, navigation flows, widget
inventory, and micro-frontend boundaries to a React component architecture.
"""

import re
import uuid
import logging
from datetime import datetime
from typing import Dict, Any, Tuple, List, Optional

from .llm_helper import is_llm_available, llm_json

logger = logging.getLogger(__name__)

_LLM_SYSTEM_PROMPT = """You are an expert Smalltalk UI architect specializing in migrating Smalltalk GUI applications to React. Analyze the provided Smalltalk UI source code and return a JSON object with:
- ui_component_tree: hierarchical tree of React components derived from Smalltalk UI classes (each node has {name, react_component, children, props, source_class})
- navigation_map: list of navigation edges {from_component, to_component, trigger, route}
- widget_inventory: list of {smalltalk_widget, react_equivalent, category, props, notes}
- event_handler_map: dict mapping Smalltalk event selectors to React event handler signatures
- microfrontend_boundaries: list of {module_name, components, shared_state, routes, rationale}
- design_system_mapping: dict mapping Smalltalk visual properties to design-system tokens
- form_state_map: list of {form_name, fields: [{name, type, validation, default_value}], submit_action}
- hitl_recommendations: list of {area, reason, severity} for items needing human review
"""

# Smalltalk UI class patterns used for regex-based detection
_UI_CLASS_PATTERNS: Dict[str, str] = {
    r"(\w+)\s+subclass:\s*#(\w+Morph\w*)": "Morphic",
    r"(\w+)\s+subclass:\s*#(\w*Morph)": "Morphic",
    r"WAComponent\s+subclass:\s*#(\w+)": "Seaside",
    r"WAPainter\s+subclass:\s*#(\w+)": "Seaside",
    r"(\w+)\s+subclass:\s*#(\w*Dialog\w*)": "Dialog",
    r"(\w+)\s+subclass:\s*#(\w*Form\w*)": "Form",
    r"(\w+)\s+subclass:\s*#(\w*Widget\w*)": "Widget",
    r"(\w+)\s+subclass:\s*#(\w*Panel\w*)": "Panel",
    r"(\w+)\s+subclass:\s*#(\w*View\w*)": "View",
    r"(\w+)\s+subclass:\s*#(\w*Window\w*)": "Window",
    r"ComposableModel\s+subclass:\s*#(\w+)": "Spec",
    r"ComposablePresenter\s+subclass:\s*#(\w+)": "Spec",
    r"SpPresenter\s+subclass:\s*#(\w+)": "Spec2",
}

_WIDGET_PATTERNS: Dict[str, str] = {
    "TextMorph": "input/textarea",
    "StringMorph": "span/label",
    "ButtonMorph": "button",
    "PluggableButtonMorph": "button",
    "PluggableListMorph": "select/list",
    "PluggableTextMorph": "textarea",
    "PluggableMultiColumnListMorph": "table",
    "ScrollPane": "div (overflow-auto)",
    "PanelMorph": "div/section",
    "TabGroupMorph": "tabs",
    "MenuMorph": "nav/menu",
    "MenuItemMorph": "menu-item",
    "CheckboxMorph": "checkbox",
    "RadioButtonMorph": "radio",
    "SliderMorph": "input[range]",
    "DropListMorph": "select",
    "TreeMorph": "tree-view",
    "TableMorph": "table",
    "DialogWindow": "dialog/modal",
    "SystemWindow": "page/layout",
    "WATextInput": "input[text]",
    "WAPasswordInput": "input[password]",
    "WACheckbox": "input[checkbox]",
    "WASelect": "select",
    "WATextArea": "textarea",
    "WASubmitButton": "button[submit]",
    "WAAnchor": "a/Link",
    "WACanvas": "div (render root)",
}

_SMALLTALK_TO_REACT_WIDGET: Dict[str, Dict[str, str]] = {
    "TextMorph": {"react": "<TextField />", "import": "@mui/material/TextField"},
    "StringMorph": {"react": "<Typography />", "import": "@mui/material/Typography"},
    "ButtonMorph": {"react": "<Button />", "import": "@mui/material/Button"},
    "PluggableButtonMorph": {"react": "<Button />", "import": "@mui/material/Button"},
    "PluggableListMorph": {"react": "<List />", "import": "@mui/material/List"},
    "PluggableTextMorph": {"react": "<TextField multiline />", "import": "@mui/material/TextField"},
    "PluggableMultiColumnListMorph": {"react": "<DataGrid />", "import": "@mui/x-data-grid/DataGrid"},
    "ScrollPane": {"react": "<Box sx={{ overflow: 'auto' }} />", "import": "@mui/material/Box"},
    "PanelMorph": {"react": "<Paper />", "import": "@mui/material/Paper"},
    "TabGroupMorph": {"react": "<Tabs />", "import": "@mui/material/Tabs"},
    "MenuMorph": {"react": "<Menu />", "import": "@mui/material/Menu"},
    "CheckboxMorph": {"react": "<Checkbox />", "import": "@mui/material/Checkbox"},
    "RadioButtonMorph": {"react": "<Radio />", "import": "@mui/material/Radio"},
    "SliderMorph": {"react": "<Slider />", "import": "@mui/material/Slider"},
    "DropListMorph": {"react": "<Select />", "import": "@mui/material/Select"},
    "TreeMorph": {"react": "<TreeView />", "import": "@mui/x-tree-view/TreeView"},
    "TableMorph": {"react": "<DataGrid />", "import": "@mui/x-data-grid/DataGrid"},
    "DialogWindow": {"react": "<Dialog />", "import": "@mui/material/Dialog"},
    "SystemWindow": {"react": "<Container />", "import": "@mui/material/Container"},
    "WATextInput": {"react": "<TextField />", "import": "@mui/material/TextField"},
    "WAPasswordInput": {"react": "<TextField type='password' />", "import": "@mui/material/TextField"},
    "WACheckbox": {"react": "<Checkbox />", "import": "@mui/material/Checkbox"},
    "WASelect": {"react": "<Select />", "import": "@mui/material/Select"},
    "WATextArea": {"react": "<TextField multiline />", "import": "@mui/material/TextField"},
    "WASubmitButton": {"react": "<Button type='submit' />", "import": "@mui/material/Button"},
    "WAAnchor": {"react": "<Link />", "import": "react-router-dom"},
}

_EVENT_SELECTOR_MAP: Dict[str, str] = {
    "on:send:": "onClick / onEvent",
    "when:send:to:": "useEffect + handler",
    "changed:": "onChange",
    "mouseDown:": "onMouseDown",
    "mouseUp:": "onMouseUp",
    "mouseEnter:": "onMouseEnter",
    "mouseLeave:": "onMouseLeave",
    "keyStroke:": "onKeyDown",
    "keyDown:": "onKeyDown",
    "keyUp:": "onKeyUp",
    "doubleClick:": "onDoubleClick",
    "dropEvent:": "onDrop",
    "dragEvent:": "onDrag",
    "callback:": "onSubmit / callback prop",
    "onAnswer:": "Promise / callback",
    "renderContentOn:": "render() / return JSX",
}


class UIAnalyzerEngine:
    """Fully config-driven Smalltalk UI analysis engine for React migration."""

    SKILLS = (
        "analyze.forms",
        "analyze.navigation",
        "analyze.widgets",
        "map.components",
        "detect.microfrontend_boundaries",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        ua_cfg = config.get("ui_analysis_config", {})

        self.form_cfg = ua_cfg.get("form_analysis", {})
        self.navigation_cfg = ua_cfg.get("navigation_analysis", {})
        self.widget_cfg = ua_cfg.get("widget_classification", {})
        self.component_cfg = ua_cfg.get("component_mapping", {})
        self.mfe_cfg = ua_cfg.get("microfrontend_detection", {})

        custom_widgets = ua_cfg.get("widget_overrides", {})
        self.widget_map: Dict[str, str] = {**_WIDGET_PATTERNS, **custom_widgets}

        custom_react = ua_cfg.get("react_widget_overrides", {})
        self.react_map: Dict[str, Dict[str, str]] = {**_SMALLTALK_TO_REACT_WIDGET, **custom_react}

        self.mfe_threshold = self.mfe_cfg.get("component_threshold", 5)
        self.design_system = ua_cfg.get("design_system", "mui")

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Route to the correct UI analysis skill and return (result, context)."""
        skill_id = input_data.get("skill")

        if not skill_id:
            skill_id = "analyze.forms"

        dispatch = {
            "analyze.forms": self._analyze_forms,
            "analyze.navigation": self._analyze_navigation,
            "analyze.widgets": self._analyze_widgets,
            "map.components": self._map_components,
            "detect.microfrontend_boundaries": self._detect_microfrontend_boundaries,
        }
        handler = dispatch.get(skill_id, self._analyze_forms)
        result = await handler(input_data)

        result["capability"] = "UI_ANALYSIS"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "ui_analyzer_agent")

        updated_context = {
            **context,
            "ui_analysis": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "source_count": len(input_data.get("smalltalk_sources", [])),
                "success": result.get("success", True),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill implementations
    # ------------------------------------------------------------------

    async def _analyze_forms(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Analyze Smalltalk UI forms/dialogs — extract structure, fields, validation."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = self._join_sources(sources)

        form_state_map: List[Dict[str, Any]] = []
        event_handler_map: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []

        form_classes = self._extract_ui_classes(content, categories=("Form", "Dialog", "Seaside", "Spec", "Spec2"))

        for cls_info in form_classes:
            cls_name = cls_info["name"]
            fields = self._extract_form_fields(content, cls_name)
            validation = self._extract_validation(content, cls_name)
            submit_sel = self._find_submit_action(content, cls_name)

            form_state_map.append({
                "form_name": cls_name,
                "react_component": f"{cls_name}Form",
                "fields": fields,
                "validation_rules": validation,
                "submit_action": submit_sel,
                "source_framework": cls_info["framework"],
            })

        for sel, react_event in _EVENT_SELECTOR_MAP.items():
            if sel in content:
                event_handler_map[sel] = react_event

        if not form_classes and not sources:
            form_state_map = self._mock_form_state_map()
            event_handler_map = dict(_EVENT_SELECTOR_MAP)

        if not form_state_map and sources:
            hitl.append({
                "type": "no_forms_detected",
                "severity": "info",
                "note": "No form/dialog classes detected in provided sources",
            })

        result: Dict[str, Any] = {
            "success": True,
            "form_state_map": form_state_map,
            "event_handler_map": event_handler_map,
            "ui_component_tree": [],
            "navigation_map": [],
            "widget_inventory": [],
            "microfrontend_boundaries": [],
            "design_system_mapping": {},
            "hitl_escalations": hitl,
            "skill_used": "analyze.forms",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_analysis(sources, result)

        return result

    async def _analyze_navigation(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Map navigation flows between forms/pages."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = self._join_sources(sources)

        navigation_map: List[Dict[str, str]] = []
        hitl: List[Dict[str, Any]] = []

        ui_classes = self._extract_ui_classes(content)

        nav_patterns = [
            (r"(\w+)\s+(?:call|show|open|goto|navigate):\s*(\w+)", "call"),
            (r"self\s+(?:call|answer|show):\s*(\w+)\s+new", "call_new"),
            (r"(\w+)\s+replaceWith:\s*(\w+)", "replace"),
            (r"self\s+redirect(?:To)?:\s*(\w+)", "redirect"),
            (r"html\s+anchor\s+callback:\s*\[.*?(\w+)\s+new", "anchor_nav"),
        ]

        for pattern, trigger_type in nav_patterns:
            for match in re.finditer(pattern, content):
                groups = match.groups()
                if len(groups) >= 2:
                    navigation_map.append({
                        "from_component": groups[0],
                        "to_component": groups[1],
                        "trigger": trigger_type,
                        "route": f"/{groups[1][0].lower()}{groups[1][1:]}",
                    })
                elif len(groups) == 1:
                    navigation_map.append({
                        "from_component": "current",
                        "to_component": groups[0],
                        "trigger": trigger_type,
                        "route": f"/{groups[0][0].lower()}{groups[0][1:]}",
                    })

        if not navigation_map and not sources:
            navigation_map = self._mock_navigation_map()

        if not navigation_map and sources:
            hitl.append({
                "type": "no_navigation_detected",
                "severity": "info",
                "note": "No inter-component navigation patterns detected",
            })

        result: Dict[str, Any] = {
            "success": True,
            "navigation_map": navigation_map,
            "total_routes": len(navigation_map),
            "ui_component_tree": [],
            "widget_inventory": [],
            "event_handler_map": {},
            "microfrontend_boundaries": [],
            "design_system_mapping": {},
            "form_state_map": [],
            "hitl_escalations": hitl,
            "skill_used": "analyze.navigation",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_analysis(sources, result)

        return result

    async def _analyze_widgets(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Classify UI widgets and map to React equivalents."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = self._join_sources(sources)

        widget_inventory: List[Dict[str, Any]] = []
        design_system_mapping: Dict[str, Any] = {}

        for st_widget, html_equiv in self.widget_map.items():
            count = content.count(st_widget)
            if count > 0:
                react_info = self.react_map.get(st_widget, {})
                widget_inventory.append({
                    "smalltalk_widget": st_widget,
                    "occurrences": count,
                    "html_equivalent": html_equiv,
                    "react_equivalent": react_info.get("react", f"<{st_widget.replace('Morph', '')} />"),
                    "import_from": react_info.get("import", "custom"),
                    "category": self._classify_widget_category(st_widget),
                    "props": self._infer_widget_props(st_widget),
                    "notes": "",
                })

        color_refs = re.findall(r"Color\s+(\w+)", content)
        font_refs = re.findall(r"font(?:Name|Size|Style):\s*['\"]?(\w+)['\"]?", content, re.IGNORECASE)
        layout_refs = re.findall(r"(TableLayout|ProportionalLayout|StackLayout|FlowLayout)", content)

        if color_refs or font_refs or layout_refs:
            design_system_mapping = {
                "colors": list(set(color_refs)),
                "fonts": list(set(font_refs)),
                "layouts": list(set(layout_refs)),
                "target_system": self.design_system,
                "token_mapping": {
                    "Color_primary": "theme.palette.primary.main",
                    "Color_secondary": "theme.palette.secondary.main",
                    "Color_error": "theme.palette.error.main",
                },
            }

        if not widget_inventory and not sources:
            widget_inventory = self._mock_widget_inventory()
            design_system_mapping = self._mock_design_system_mapping()

        hitl: List[Dict[str, Any]] = []
        unknown_widgets = [w for w in widget_inventory if w["import_from"] == "custom"]
        if unknown_widgets:
            hitl.append({
                "type": "unmapped_widgets",
                "count": len(unknown_widgets),
                "severity": "medium",
                "note": "Some Smalltalk widgets have no standard React mapping; custom components needed",
                "widgets": [w["smalltalk_widget"] for w in unknown_widgets],
            })

        result: Dict[str, Any] = {
            "success": True,
            "widget_inventory": widget_inventory,
            "total_widgets": len(widget_inventory),
            "design_system_mapping": design_system_mapping,
            "ui_component_tree": [],
            "navigation_map": [],
            "event_handler_map": {},
            "microfrontend_boundaries": [],
            "form_state_map": [],
            "hitl_escalations": hitl,
            "skill_used": "analyze.widgets",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_analysis(sources, result)

        return result

    async def _map_components(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Map Smalltalk UI hierarchy to React component tree."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = self._join_sources(sources)
        class_hierarchy = input_data.get("class_hierarchy", {})

        ui_component_tree: List[Dict[str, Any]] = []
        event_handler_map: Dict[str, str] = {}

        ui_classes = self._extract_ui_classes(content)

        for cls_info in ui_classes:
            cls_name = cls_info["name"]
            superclass = cls_info.get("superclass", "Object")
            framework = cls_info["framework"]

            children = self._find_child_components(content, cls_name)
            props = self._infer_component_props(content, cls_name)
            events = self._extract_event_handlers(content, cls_name)

            react_name = self._to_react_component_name(cls_name, framework)

            node: Dict[str, Any] = {
                "name": cls_name,
                "react_component": react_name,
                "source_class": cls_name,
                "source_framework": framework,
                "superclass": superclass,
                "children": children,
                "props": props,
                "events": events,
                "component_type": self._classify_component_type(cls_name, framework),
            }
            ui_component_tree.append(node)

            for evt_sel, handler in events.items():
                event_handler_map[f"{cls_name}.{evt_sel}"] = handler

        if not ui_component_tree and not sources:
            ui_component_tree = self._mock_component_tree()
            event_handler_map = dict(_EVENT_SELECTOR_MAP)

        hitl: List[Dict[str, Any]] = []
        deep_hierarchies = [n for n in ui_component_tree if len(n.get("children", [])) > 10]
        if deep_hierarchies:
            hitl.append({
                "type": "complex_component_hierarchy",
                "count": len(deep_hierarchies),
                "severity": "medium",
                "note": "Components with many children may need decomposition for React",
            })

        result: Dict[str, Any] = {
            "success": True,
            "ui_component_tree": ui_component_tree,
            "event_handler_map": event_handler_map,
            "total_components": len(ui_component_tree),
            "navigation_map": [],
            "widget_inventory": [],
            "microfrontend_boundaries": [],
            "design_system_mapping": {},
            "form_state_map": [],
            "hitl_escalations": hitl,
            "skill_used": "map.components",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_analysis(sources, result)

        return result

    async def _detect_microfrontend_boundaries(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Detect micro-frontend module boundaries from UI structure."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = self._join_sources(sources)
        ui_component_tree = input_data.get("ui_component_tree", [])
        navigation_map = input_data.get("navigation_map", [])

        microfrontend_boundaries: List[Dict[str, Any]] = []
        hitl: List[Dict[str, Any]] = []

        ui_classes = self._extract_ui_classes(content)

        clusters: Dict[str, List[str]] = {}
        for cls_info in ui_classes:
            cls_name = cls_info["name"]
            framework = cls_info["framework"]
            prefix = self._extract_module_prefix(cls_name)
            clusters.setdefault(prefix, []).append(cls_name)

        for module_prefix, components in clusters.items():
            if len(components) < 2:
                continue

            shared_state = self._detect_shared_state(content, components)
            routes = [f"/{module_prefix.lower()}/{c[0].lower()}{c[1:]}" for c in components[:3]]

            microfrontend_boundaries.append({
                "module_name": f"{module_prefix}Module",
                "components": components,
                "component_count": len(components),
                "shared_state": shared_state,
                "routes": routes,
                "rationale": f"Cohesive group of {len(components)} UI classes sharing '{module_prefix}' namespace",
            })

        if not microfrontend_boundaries and not sources:
            microfrontend_boundaries = self._mock_microfrontend_boundaries()

        large_modules = [m for m in microfrontend_boundaries if m["component_count"] > self.mfe_threshold * 2]
        if large_modules:
            hitl.append({
                "type": "large_microfrontend_module",
                "count": len(large_modules),
                "severity": "medium",
                "note": "Some detected modules are very large; consider further decomposition",
                "modules": [m["module_name"] for m in large_modules],
            })

        result: Dict[str, Any] = {
            "success": True,
            "microfrontend_boundaries": microfrontend_boundaries,
            "total_modules": len(microfrontend_boundaries),
            "ui_component_tree": list(ui_component_tree) if ui_component_tree else [],
            "navigation_map": list(navigation_map) if navigation_map else [],
            "widget_inventory": [],
            "event_handler_map": {},
            "design_system_mapping": {},
            "form_state_map": [],
            "hitl_escalations": hitl,
            "skill_used": "detect.microfrontend_boundaries",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_analysis(sources, result)

        return result

    # ------------------------------------------------------------------
    # LLM enhancement
    # ------------------------------------------------------------------

    async def _llm_enhance_analysis(
        self, sources: List[Dict[str, str]], result: Dict[str, Any],
    ) -> None:
        """Enrich analysis result with LLM-derived insights."""
        user_prompt = "\n\n---\n\n".join(
            f"File: {s.get('filename', 'unknown.st')}\n{s.get('content', '')}"
            for s in sources
        )
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_SYSTEM_PROMPT, user_prompt)
        if llm_out is None:
            return

        escalations = result.get("hitl_escalations", [])

        if "ui_component_tree" in llm_out and isinstance(llm_out["ui_component_tree"], list):
            existing = result.get("ui_component_tree", [])
            existing_names = {n.get("name") for n in existing}
            for node in llm_out["ui_component_tree"]:
                if isinstance(node, dict) and node.get("name") not in existing_names:
                    existing.append(node)
            result["ui_component_tree"] = existing

        if "navigation_map" in llm_out and isinstance(llm_out["navigation_map"], list):
            existing_nav = result.get("navigation_map", [])
            for edge in llm_out["navigation_map"]:
                if isinstance(edge, dict):
                    existing_nav.append(edge)
            result["navigation_map"] = existing_nav

        if "widget_inventory" in llm_out and isinstance(llm_out["widget_inventory"], list):
            existing_widgets = result.get("widget_inventory", [])
            existing_st = {w.get("smalltalk_widget") for w in existing_widgets}
            for w in llm_out["widget_inventory"]:
                if isinstance(w, dict) and w.get("smalltalk_widget") not in existing_st:
                    existing_widgets.append(w)
            result["widget_inventory"] = existing_widgets

        if "event_handler_map" in llm_out and isinstance(llm_out["event_handler_map"], dict):
            existing_events = result.get("event_handler_map", {})
            existing_events.update(llm_out["event_handler_map"])
            result["event_handler_map"] = existing_events

        if "microfrontend_boundaries" in llm_out and isinstance(llm_out["microfrontend_boundaries"], list):
            existing_mfe = result.get("microfrontend_boundaries", [])
            existing_mod_names = {m.get("module_name") for m in existing_mfe}
            for m in llm_out["microfrontend_boundaries"]:
                if isinstance(m, dict) and m.get("module_name") not in existing_mod_names:
                    existing_mfe.append(m)
            result["microfrontend_boundaries"] = existing_mfe

        if "design_system_mapping" in llm_out and isinstance(llm_out["design_system_mapping"], dict):
            existing_ds = result.get("design_system_mapping", {})
            existing_ds.update(llm_out["design_system_mapping"])
            result["design_system_mapping"] = existing_ds

        if "form_state_map" in llm_out and isinstance(llm_out["form_state_map"], list):
            existing_forms = result.get("form_state_map", [])
            existing_form_names = {f.get("form_name") for f in existing_forms}
            for f in llm_out["form_state_map"]:
                if isinstance(f, dict) and f.get("form_name") not in existing_form_names:
                    existing_forms.append(f)
            result["form_state_map"] = existing_forms

        if "hitl_recommendations" in llm_out and isinstance(llm_out["hitl_recommendations"], list):
            for rec in llm_out["hitl_recommendations"]:
                if isinstance(rec, dict):
                    escalations.append({
                        "type": rec.get("area", "llm_recommendation"),
                        "reason": rec.get("reason", ""),
                        "severity": rec.get("severity", "medium"),
                    })
                elif isinstance(rec, str):
                    escalations.append({
                        "type": "llm_recommendation",
                        "reason": rec,
                        "severity": "medium",
                    })

        result["hitl_escalations"] = escalations

    # ------------------------------------------------------------------
    # Source parsing helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _join_sources(sources: List[Dict[str, str]]) -> str:
        return " ".join(s.get("content", "") for s in sources)

    @staticmethod
    def _extract_ui_classes(
        content: str,
        categories: Optional[Tuple[str, ...]] = None,
    ) -> List[Dict[str, Any]]:
        """Extract UI class definitions from Smalltalk source."""
        results: List[Dict[str, Any]] = []
        seen: set = set()

        for pattern, framework in _UI_CLASS_PATTERNS.items():
            if categories and framework not in categories:
                continue
            for match in re.finditer(pattern, content):
                groups = match.groups()
                if len(groups) == 2:
                    superclass, cls_name = groups
                elif len(groups) == 1:
                    cls_name = groups[0]
                    superclass = "Object"
                else:
                    continue
                if cls_name not in seen:
                    seen.add(cls_name)
                    results.append({
                        "name": cls_name,
                        "superclass": superclass,
                        "framework": framework,
                    })

        return results

    @staticmethod
    def _extract_form_fields(content: str, cls_name: str) -> List[Dict[str, Any]]:
        """Extract form field definitions for a given class."""
        fields: List[Dict[str, Any]] = []
        seen: set = set()

        ivar_match = re.search(
            rf"{cls_name}\s+.*?instanceVariableNames:\s*'([^']*)'",
            content,
        )
        if ivar_match:
            for var in ivar_match.group(1).split():
                if var and var not in seen:
                    seen.add(var)
                    fields.append({
                        "name": var,
                        "type": "string",
                        "validation": [],
                        "default_value": None,
                    })

        accessor_pattern = rf"{cls_name}\s*>>\s*(\w+):\s*(?:aString|aValue|anObject|aNumber|aBoolean)"
        for m in re.finditer(accessor_pattern, content):
            fname = m.group(1)
            if fname not in seen:
                seen.add(fname)
                fields.append({
                    "name": fname,
                    "type": "string",
                    "validation": [],
                    "default_value": None,
                })

        return fields

    @staticmethod
    def _extract_validation(content: str, cls_name: str) -> List[Dict[str, str]]:
        """Detect validation patterns in form class."""
        validations: List[Dict[str, str]] = []

        val_patterns = [
            (r"isValid", "custom_validation"),
            (r"validate", "custom_validation"),
            (r"ifEmpty:", "required"),
            (r"isNil\s+ifTrue:", "required"),
            (r"size\s*>\s*(\d+)", "max_length"),
            (r"size\s*<\s*(\d+)", "min_length"),
            (r"matchesRegex:", "pattern"),
            (r"isAllDigits", "numeric"),
            (r"asNumber", "numeric"),
        ]

        for pattern, rule_type in val_patterns:
            if re.search(pattern, content):
                validations.append({"rule": rule_type, "pattern": pattern})

        return validations

    @staticmethod
    def _find_submit_action(content: str, cls_name: str) -> str:
        """Find the submit/save action selector for a form class."""
        submit_patterns = [
            rf"{cls_name}\s*>>\s*(save\w*)",
            rf"{cls_name}\s*>>\s*(submit\w*)",
            rf"{cls_name}\s*>>\s*(accept\w*)",
            rf"{cls_name}\s*>>\s*(ok\w*)",
            rf"{cls_name}\s*>>\s*(confirm\w*)",
            r"callback:\s*\[\s*self\s+(\w+)\s*\]",
        ]
        for pattern in submit_patterns:
            m = re.search(pattern, content)
            if m:
                return m.group(1)
        return "handleSubmit"

    @staticmethod
    def _find_child_components(content: str, cls_name: str) -> List[str]:
        """Find child component references within a UI class."""
        children: List[str] = []
        seen: set = set()

        child_patterns = [
            rf"{cls_name}\s*>>\s*\w+.*?(\w+Morph)\s+new",
            rf"{cls_name}\s*>>\s*\w+.*?(\w+Widget)\s+new",
            rf"{cls_name}\s*>>\s*\w+.*?(\w+Panel)\s+new",
            rf"{cls_name}\s*>>\s*\w+.*?(\w+View)\s+new",
            rf"addMorph:\s*(\w+)",
            rf"addSubView:\s*(\w+)",
            rf"html\s+render:\s*(\w+)",
        ]

        for pattern in child_patterns:
            for m in re.finditer(pattern, content):
                child = m.group(1)
                if child not in seen and child != cls_name:
                    seen.add(child)
                    children.append(child)

        return children

    @staticmethod
    def _infer_component_props(content: str, cls_name: str) -> List[Dict[str, str]]:
        """Infer React props from Smalltalk instance variables and accessors."""
        props: List[Dict[str, str]] = []
        seen: set = set()

        ivar_match = re.search(
            rf"{cls_name}\s+.*?instanceVariableNames:\s*'([^']*)'",
            content,
        )
        if ivar_match:
            for var in ivar_match.group(1).split():
                if var and var not in seen:
                    seen.add(var)
                    props.append({"name": var, "type": "any", "required": "false"})

        return props

    @staticmethod
    def _extract_event_handlers(content: str, cls_name: str) -> Dict[str, str]:
        """Extract event handler selectors from a UI class."""
        handlers: Dict[str, str] = {}

        for sel, react_event in _EVENT_SELECTOR_MAP.items():
            pattern = rf"{cls_name}\s*>>\s*\w+.*?{re.escape(sel)}"
            if re.search(pattern, content):
                handlers[sel] = react_event

        return handlers

    @staticmethod
    def _classify_widget_category(widget_name: str) -> str:
        """Classify a widget into a UI category."""
        name_lower = widget_name.lower()
        if any(k in name_lower for k in ("button", "submit")):
            return "action"
        if any(k in name_lower for k in ("text", "input", "password", "area")):
            return "input"
        if any(k in name_lower for k in ("list", "table", "grid", "tree")):
            return "data_display"
        if any(k in name_lower for k in ("menu", "tab", "nav")):
            return "navigation"
        if any(k in name_lower for k in ("dialog", "window", "modal")):
            return "container"
        if any(k in name_lower for k in ("check", "radio", "slider", "select", "drop")):
            return "selection"
        if any(k in name_lower for k in ("panel", "pane", "scroll", "layout")):
            return "layout"
        if any(k in name_lower for k in ("label", "string", "anchor")):
            return "display"
        return "other"

    @staticmethod
    def _infer_widget_props(widget_name: str) -> List[str]:
        """Infer common React props for a widget type."""
        name_lower = widget_name.lower()
        base_props = ["className", "style"]
        if "button" in name_lower or "submit" in name_lower:
            return base_props + ["onClick", "disabled", "variant", "children"]
        if "text" in name_lower or "input" in name_lower:
            return base_props + ["value", "onChange", "placeholder", "label"]
        if "list" in name_lower or "table" in name_lower:
            return base_props + ["data", "columns", "onRowClick", "pagination"]
        if "checkbox" in name_lower or "radio" in name_lower:
            return base_props + ["checked", "onChange", "label"]
        if "select" in name_lower or "drop" in name_lower:
            return base_props + ["value", "onChange", "options", "label"]
        if "dialog" in name_lower or "modal" in name_lower:
            return base_props + ["open", "onClose", "title", "children"]
        if "slider" in name_lower:
            return base_props + ["value", "onChange", "min", "max", "step"]
        return base_props

    @staticmethod
    def _to_react_component_name(cls_name: str, framework: str) -> str:
        """Convert a Smalltalk class name to a React component name."""
        name = cls_name
        for suffix in ("Morph", "Component", "Presenter", "Model"):
            if name.endswith(suffix) and len(name) > len(suffix):
                name = name[: -len(suffix)]
                break
        for prefix in ("WA", "Sp"):
            if name.startswith(prefix) and len(name) > len(prefix):
                name = name[len(prefix):]
                break
        if not name[0].isupper():
            name = name[0].upper() + name[1:]
        return name

    @staticmethod
    def _classify_component_type(cls_name: str, framework: str) -> str:
        """Classify a component as page, layout, form, widget, or container."""
        name_lower = cls_name.lower()
        if any(k in name_lower for k in ("page", "screen", "root", "app", "main")):
            return "page"
        if any(k in name_lower for k in ("layout", "panel", "container", "wrapper")):
            return "layout"
        if any(k in name_lower for k in ("form", "dialog", "editor", "wizard")):
            return "form"
        if any(k in name_lower for k in ("list", "table", "grid", "tree", "chart")):
            return "data_display"
        if framework in ("Seaside",) and "component" in name_lower:
            return "page"
        return "widget"

    @staticmethod
    def _extract_module_prefix(cls_name: str) -> str:
        """Extract a module prefix from a class name for MFE grouping."""
        parts = re.findall(r"[A-Z][a-z]+", cls_name)
        if len(parts) >= 2:
            return parts[0]
        return cls_name

    @staticmethod
    def _detect_shared_state(content: str, components: List[str]) -> List[str]:
        """Detect shared state variables across a group of components."""
        shared: List[str] = []
        var_sets: List[set] = []

        for cls_name in components:
            ivar_match = re.search(
                rf"{cls_name}\s+.*?instanceVariableNames:\s*'([^']*)'",
                content,
            )
            if ivar_match:
                var_sets.append(set(ivar_match.group(1).split()))

        if len(var_sets) >= 2:
            common = var_sets[0]
            for vs in var_sets[1:]:
                common = common & vs
            shared = sorted(common)

        return shared

    # ------------------------------------------------------------------
    # Mock helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _mock_form_state_map() -> List[Dict[str, Any]]:
        return [
            {
                "form_name": "CustomerForm",
                "react_component": "CustomerFormForm",
                "fields": [
                    {"name": "name", "type": "string", "validation": [{"rule": "required"}], "default_value": ""},
                    {"name": "email", "type": "string", "validation": [{"rule": "required"}, {"rule": "pattern"}], "default_value": ""},
                    {"name": "phone", "type": "string", "validation": [], "default_value": ""},
                    {"name": "address", "type": "string", "validation": [], "default_value": ""},
                ],
                "validation_rules": [{"rule": "required", "pattern": "ifEmpty:"}],
                "submit_action": "saveCustomer",
                "source_framework": "Form",
            },
            {
                "form_name": "LoginDialog",
                "react_component": "LoginDialogForm",
                "fields": [
                    {"name": "username", "type": "string", "validation": [{"rule": "required"}], "default_value": ""},
                    {"name": "password", "type": "string", "validation": [{"rule": "required"}], "default_value": ""},
                ],
                "validation_rules": [{"rule": "required", "pattern": "isNil\\s+ifTrue:"}],
                "submit_action": "authenticate",
                "source_framework": "Dialog",
            },
        ]

    @staticmethod
    def _mock_navigation_map() -> List[Dict[str, str]]:
        return [
            {"from_component": "MainMenu", "to_component": "CustomerList", "trigger": "call", "route": "/customerList"},
            {"from_component": "CustomerList", "to_component": "CustomerForm", "trigger": "call_new", "route": "/customerForm"},
            {"from_component": "CustomerForm", "to_component": "CustomerList", "trigger": "redirect", "route": "/customerList"},
            {"from_component": "MainMenu", "to_component": "ReportDashboard", "trigger": "call", "route": "/reportDashboard"},
        ]

    @staticmethod
    def _mock_widget_inventory() -> List[Dict[str, Any]]:
        return [
            {
                "smalltalk_widget": "ButtonMorph",
                "occurrences": 8,
                "html_equivalent": "button",
                "react_equivalent": "<Button />",
                "import_from": "@mui/material/Button",
                "category": "action",
                "props": ["className", "style", "onClick", "disabled", "variant", "children"],
                "notes": "",
            },
            {
                "smalltalk_widget": "TextMorph",
                "occurrences": 12,
                "html_equivalent": "input/textarea",
                "react_equivalent": "<TextField />",
                "import_from": "@mui/material/TextField",
                "category": "input",
                "props": ["className", "style", "value", "onChange", "placeholder", "label"],
                "notes": "",
            },
            {
                "smalltalk_widget": "PluggableListMorph",
                "occurrences": 4,
                "html_equivalent": "select/list",
                "react_equivalent": "<List />",
                "import_from": "@mui/material/List",
                "category": "data_display",
                "props": ["className", "style", "data", "columns", "onRowClick", "pagination"],
                "notes": "",
            },
            {
                "smalltalk_widget": "PanelMorph",
                "occurrences": 6,
                "html_equivalent": "div/section",
                "react_equivalent": "<Paper />",
                "import_from": "@mui/material/Paper",
                "category": "layout",
                "props": ["className", "style"],
                "notes": "",
            },
            {
                "smalltalk_widget": "DialogWindow",
                "occurrences": 3,
                "html_equivalent": "dialog/modal",
                "react_equivalent": "<Dialog />",
                "import_from": "@mui/material/Dialog",
                "category": "container",
                "props": ["className", "style", "open", "onClose", "title", "children"],
                "notes": "",
            },
        ]

    @staticmethod
    def _mock_design_system_mapping() -> Dict[str, Any]:
        return {
            "colors": ["blue", "red", "gray", "white", "black"],
            "fonts": ["Arial", "Helvetica", "12"],
            "layouts": ["TableLayout", "ProportionalLayout"],
            "target_system": "mui",
            "token_mapping": {
                "Color_primary": "theme.palette.primary.main",
                "Color_secondary": "theme.palette.secondary.main",
                "Color_error": "theme.palette.error.main",
                "Color_background": "theme.palette.background.default",
            },
        }

    @staticmethod
    def _mock_component_tree() -> List[Dict[str, Any]]:
        return [
            {
                "name": "MainApplicationWindow",
                "react_component": "MainApplication",
                "source_class": "MainApplicationWindow",
                "source_framework": "Window",
                "superclass": "SystemWindow",
                "children": ["NavigationPanel", "ContentPanel", "StatusBar"],
                "props": [{"name": "title", "type": "string", "required": "true"}],
                "events": {"on:send:": "onClick / onEvent"},
                "component_type": "page",
            },
            {
                "name": "NavigationPanel",
                "react_component": "Navigation",
                "source_class": "NavigationPanel",
                "source_framework": "Panel",
                "superclass": "PanelMorph",
                "children": ["MenuMorph"],
                "props": [{"name": "items", "type": "array", "required": "true"}],
                "events": {},
                "component_type": "layout",
            },
            {
                "name": "CustomerFormDialog",
                "react_component": "CustomerForm",
                "source_class": "CustomerFormDialog",
                "source_framework": "Dialog",
                "superclass": "DialogWindow",
                "children": ["TextMorph", "ButtonMorph"],
                "props": [
                    {"name": "customer", "type": "object", "required": "false"},
                    {"name": "onSave", "type": "function", "required": "true"},
                ],
                "events": {"callback:": "onSubmit / callback prop", "changed:": "onChange"},
                "component_type": "form",
            },
        ]

    @staticmethod
    def _mock_microfrontend_boundaries() -> List[Dict[str, Any]]:
        return [
            {
                "module_name": "CustomerModule",
                "components": ["CustomerList", "CustomerForm", "CustomerDetail", "CustomerSearch"],
                "component_count": 4,
                "shared_state": ["selectedCustomer", "customerList"],
                "routes": ["/customer/list", "/customer/form", "/customer/detail"],
                "rationale": "Cohesive group of 4 UI classes sharing 'Customer' namespace",
            },
            {
                "module_name": "ReportModule",
                "components": ["ReportDashboard", "ReportGenerator", "ReportViewer"],
                "component_count": 3,
                "shared_state": ["reportData"],
                "routes": ["/report/dashboard", "/report/generator", "/report/viewer"],
                "rationale": "Cohesive group of 3 UI classes sharing 'Report' namespace",
            },
            {
                "module_name": "AdminModule",
                "components": ["AdminPanel", "AdminSettings", "AdminUserManager"],
                "component_count": 3,
                "shared_state": ["currentUser", "permissions"],
                "routes": ["/admin/panel", "/admin/settings", "/admin/userManager"],
                "rationale": "Cohesive group of 3 UI classes sharing 'Admin' namespace",
            },
        ]
