"""Config-driven Smalltalk analysis engine.

Reads smalltalk_analysis_config from PHTN-AGENT.json.
Parses Smalltalk source into AST, builds class hierarchy, classifies message
sends and blocks, detects dynamic features, and catalogs framework usage.
"""

import re
import uuid
import logging
from datetime import datetime
from typing import Dict, Any, Tuple, List, Optional

from .llm_helper import is_llm_available, llm_json

logger = logging.getLogger(__name__)

_LLM_SYSTEM_PROMPT = """You are an expert Smalltalk and Java architect. Analyze the provided Smalltalk source code and return a JSON object with:
- design_patterns: list of design patterns detected (e.g., "Observer", "Strategy", "Singleton")
- class_responsibilities: dict mapping class name to a brief responsibility description
- framework_usage: list of frameworks/libraries detected with usage context
- conversion_complexity: "LOW", "MEDIUM", "HIGH", or "CRITICAL" with reasoning
- hitl_recommendations: list of items needing human review, each with {area, reason, severity}
"""

_LLM_MODULE_BOUNDARIES_PROMPT = """You are an expert Smalltalk architect specializing in modular design. Analyze the provided Smalltalk source code and return a JSON object with:
- modules: list of detected modules, each with {id, name, classes (list of class names), estimated_complexity ("LOW"/"MEDIUM"/"HIGH")}
- inter_module_dependencies: list of {source (module id), target (module id), dependency_count}
- boundary_confidence: "LOW", "MEDIUM", or "HIGH" indicating confidence in detected boundaries
- refactoring_suggestions: list of suggestions for cleaner module separation
"""

_LLM_CINCOM_DIALECT_PROMPT = """You are an expert in Cincom Object Studio 8.8 Smalltalk dialect. Analyze the provided Smalltalk source code and return a JSON object with:
- detected_patterns: list of Cincom-specific patterns found (e.g., "Os* class usage", "CwWidget hierarchy")
- ui_classes: list of Cincom UI classes detected with usage context
- cincom_specific_apis: list of Cincom-specific API calls found with migration notes
- dialect_compatibility_notes: list of notes about dialect-specific features that need attention during conversion
- migration_complexity: "LOW", "MEDIUM", "HIGH", or "CRITICAL" for Cincom-specific migration effort
"""


class SmalltalkAnalyzerEngine:
    """Fully config-driven Smalltalk source analysis engine."""

    SKILLS = (
        "parse.source",
        "build.hierarchy",
        "classify.messages",
        "classify.blocks",
        "detect.dynamics",
        "catalog.frameworks",
        "detect.module_boundaries",
        "detect.cincom_dialect",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        sa_cfg = config.get("smalltalk_analysis_config", {})

        self.parser_cfg = sa_cfg.get("parser", {})
        self.hierarchy_cfg = sa_cfg.get("hierarchy", {})
        self.message_cfg = sa_cfg.get("message_classification", {})
        self.block_cfg = sa_cfg.get("block_classification", {})
        self.dynamics_cfg = sa_cfg.get("dynamic_features", {})
        self.framework_cfg = sa_cfg.get("framework_catalog", {})
        self.module_boundary_cfg = sa_cfg.get("module_boundaries", {})
        self.cincom_dialect_cfg = sa_cfg.get("cincom_dialect", {})

        self.dynamic_patterns: Dict[str, str] = self.dynamics_cfg.get("patterns", {
            "perform:": "TRANSLATABLE",
            "doesNotUnderstand:": "NEEDS_SHIM",
            "become:": "MANUAL_REVIEW",
            "thisContext": "NEEDS_SHIM",
            "Compiler evaluate:": "MANUAL_REVIEW",
        })

        self.known_frameworks: List[str] = self.framework_cfg.get("known", [
            "Morphic", "Seaside", "GLORP", "Magritte", "Roassal",
            "Zinc", "Pillar", "Spec", "Glamour", "Fuel",
        ])

        self.cincom_class_prefixes: List[str] = self.cincom_dialect_cfg.get("class_prefixes", [
            "Os", "Cw", "Ep", "Ew",
        ])
        self.cincom_ui_classes: List[str] = self.cincom_dialect_cfg.get("ui_classes", [
            "CwWidget", "CwWindow", "CwDialog", "CwComposite",
            "CwTopLevelShell", "CwMainWindow", "CwForm",
            "CwDrawingArea", "CwList", "CwText", "CwLabel",
            "CwPushButton", "CwToggleButton", "CwScrolledWindow",
        ])
        self.cincom_pragmas: List[str] = self.cincom_dialect_cfg.get("pragmas", [
            "<primitive:", "<apicall:", "<callback:", "<resource:",
        ])

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Route to the correct analysis skill and return (result, context)."""
        skill_id = input_data.get("skill")

        if not skill_id:
            skill_id = "parse.source"

        dispatch = {
            "parse.source": self._parse_source,
            "build.hierarchy": self._build_hierarchy,
            "classify.messages": self._classify_messages,
            "classify.blocks": self._classify_blocks,
            "detect.dynamics": self._detect_dynamics,
            "catalog.frameworks": self._catalog_frameworks,
            "detect.module_boundaries": self._detect_module_boundaries,
            "detect.cincom_dialect": self._detect_cincom_dialect,
        }
        handler = dispatch.get(skill_id, self._parse_source)
        result = await handler(input_data)

        result["capability"] = "SMALLTALK_ANALYSIS"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "smalltalk_analyzer_agent")

        updated_context = {
            **context,
            "smalltalk_analysis": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "source_count": len(input_data.get("smalltalk_sources", [])),
                "success": result.get("success", True),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill implementations (mock / lightweight real parsing)
    # ------------------------------------------------------------------

    async def _parse_source(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Parse Smalltalk sources into AST forest and source maps."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        conversion_cfg = input_data.get("conversion_config", {})

        ast_forest: List[Dict[str, Any]] = []
        source_maps: List[Dict[str, Any]] = []
        total_classes = 0
        total_methods = 0

        for src in sources:
            filename = src.get("filename", "unknown.st")
            content = src.get("content", "")

            classes = re.findall(
                r"(\w+)\s+subclass:\s*#(\w+)", content,
            )
            methods = re.findall(
                r">>?\s*(\w[\w:]*)", content,
            )

            class_nodes = []
            for superclass, classname in classes:
                class_nodes.append({
                    "type": "ClassDefinition",
                    "name": classname,
                    "superclass": superclass,
                    "source_file": filename,
                })
            total_classes += len(class_nodes)

            method_nodes = []
            for m in methods:
                method_nodes.append({
                    "type": "MethodDefinition",
                    "selector": m,
                    "source_file": filename,
                })
            total_methods += len(method_nodes)

            ast_forest.append({
                "file": filename,
                "classes": class_nodes,
                "methods": method_nodes,
                "loc": content.count("\n") + 1,
            })
            source_maps.append({
                "file": filename,
                "byte_length": len(content),
                "class_count": len(class_nodes),
                "method_count": len(method_nodes),
            })

        if not sources:
            ast_forest = [self._mock_ast_node()]
            source_maps = [{"file": "MockSample.st", "byte_length": 512, "class_count": 2, "method_count": 5}]
            total_classes, total_methods = 2, 5

        result = {
            "success": True,
            "ast_forest": ast_forest,
            "source_maps": source_maps,
            "total_classes": total_classes,
            "total_methods": total_methods,
            "complexity_estimates": {
                "total_loc": sum(a.get("loc", 0) for a in ast_forest),
                "avg_methods_per_class": round(total_methods / max(total_classes, 1), 2),
            },
            "hitl_escalations": [],
            "skill_used": "parse.source",
            "timestamp": datetime.utcnow().isoformat(),
        }

        # LLM enhancement: only when LLM is available AND we have real sources (not mock)
        if is_llm_available() and sources:
            await self._llm_enhance_analysis(sources, result)

        return result

    async def _llm_enhance_analysis(
        self, sources: List[Dict[str, str]], result: Dict[str, Any]
    ) -> None:
        """Enrich parse result with LLM insights (design patterns, responsibilities, etc.)."""
        user_prompt = "\n\n---\n\n".join(
            f"File: {s.get('filename', 'unknown.st')}\n{s.get('content', '')}"
            for s in sources
        )
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_SYSTEM_PROMPT, user_prompt)
        if llm_out is None:
            return

        estimates = result.get("complexity_estimates", {})
        escalations = result.get("hitl_escalations", [])

        if "design_patterns" in llm_out and isinstance(llm_out["design_patterns"], list):
            estimates["design_patterns"] = llm_out["design_patterns"]
        if "class_responsibilities" in llm_out and isinstance(llm_out["class_responsibilities"], dict):
            estimates["class_responsibilities"] = llm_out["class_responsibilities"]
        if "framework_usage" in llm_out and isinstance(llm_out["framework_usage"], list):
            estimates["framework_usage"] = llm_out["framework_usage"]
        if "conversion_complexity" in llm_out:
            val = llm_out["conversion_complexity"]
            if isinstance(val, dict):
                estimates["conversion_complexity"] = val
            else:
                estimates["conversion_complexity"] = {"level": str(val), "reasoning": ""}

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

        result["complexity_estimates"] = estimates
        result["hitl_escalations"] = escalations

    async def _build_hierarchy(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Build class hierarchy and dependency graph from AST forest."""
        ast_forest = input_data.get("ast_forest", [])

        hierarchy: Dict[str, Any] = {}
        dependency_edges: List[Dict[str, str]] = []

        for file_ast in ast_forest:
            for cls in file_ast.get("classes", []):
                name = cls.get("name", "Unknown")
                superclass = cls.get("superclass", "Object")
                hierarchy[name] = {
                    "superclass": superclass,
                    "source_file": cls.get("source_file"),
                    "depth": 0,
                }
                dependency_edges.append({"from": name, "to": superclass, "type": "inherits"})

        for name, info in hierarchy.items():
            depth, current = 0, name
            while current in hierarchy and depth < 20:
                current = hierarchy[current]["superclass"]
                depth += 1
            info["depth"] = depth

        if not hierarchy:
            hierarchy = self._mock_hierarchy()
            dependency_edges = [
                {"from": "Person", "to": "Object", "type": "inherits"},
                {"from": "Employee", "to": "Person", "type": "inherits"},
            ]

        return {
            "success": True,
            "class_hierarchy": hierarchy,
            "dependency_graph": {"nodes": list(hierarchy.keys()), "edges": dependency_edges},
            "total_classes": len(hierarchy),
            "max_depth": max((h["depth"] for h in hierarchy.values()), default=0),
            "hitl_escalations": [],
            "skill_used": "build.hierarchy",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _classify_messages(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Classify message sends: unary, binary, keyword, cascade."""
        ast_forest = input_data.get("ast_forest", [])
        catalog: Dict[str, List[str]] = {
            "unary": [], "binary": [], "keyword": [], "cascade": [],
        }

        for file_ast in ast_forest:
            for method in file_ast.get("methods", []):
                selector = method.get("selector", "")
                if ":" in selector:
                    catalog["keyword"].append(selector)
                elif re.match(r"^[+\-*/=<>&|~@%]+$", selector):
                    catalog["binary"].append(selector)
                else:
                    catalog["unary"].append(selector)

        if not any(catalog.values()):
            catalog = {
                "unary": ["size", "printString", "yourself", "isNil"],
                "binary": ["+", "-", "=", "<"],
                "keyword": ["at:put:", "ifTrue:ifFalse:", "do:", "collect:"],
                "cascade": ["add:; add:; yourself"],
            }

        return {
            "success": True,
            "message_send_catalog": catalog,
            "counts": {k: len(v) for k, v in catalog.items()},
            "total_messages": sum(len(v) for v in catalog.values()),
            "hitl_escalations": [],
            "skill_used": "classify.messages",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _classify_blocks(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Classify blocks into categories for Java lambda/control-flow mapping."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = " ".join(s.get("content", "") for s in sources)

        classification: Dict[str, int] = {
            "inline_control": 0,
            "collection_iteration": 0,
            "exception_handler": 0,
            "general_closure": 0,
            "non_local_return": 0,
        }

        control_kw = ["ifTrue:", "ifFalse:", "ifTrue:ifFalse:", "whileTrue:", "whileFalse:", "timesRepeat:"]
        iter_kw = ["do:", "collect:", "select:", "reject:", "inject:into:", "detect:"]
        exc_kw = ["on:do:", "ensure:", "ifCurtailed:"]

        for kw in control_kw:
            classification["inline_control"] += content.count(kw)
        for kw in iter_kw:
            classification["collection_iteration"] += content.count(kw)
        for kw in exc_kw:
            classification["exception_handler"] += content.count(kw)

        block_count = content.count("[")
        accounted = sum(classification.values())
        classification["general_closure"] = max(0, block_count - accounted)

        non_local = len(re.findall(r"\[\s*\^", content))
        classification["non_local_return"] = non_local

        if block_count == 0:
            classification = {
                "inline_control": 8,
                "collection_iteration": 5,
                "exception_handler": 2,
                "general_closure": 3,
                "non_local_return": 1,
            }

        escalations = []
        if classification["non_local_return"] > 0:
            escalations.append({
                "type": "non_local_return",
                "count": classification["non_local_return"],
                "severity": "medium",
                "note": "Non-local returns require special Java handling (exception-based or refactoring)",
            })

        return {
            "success": True,
            "block_classification_map": classification,
            "total_blocks": sum(classification.values()),
            "hitl_escalations": escalations,
            "skill_used": "classify.blocks",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _detect_dynamics(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Detect dynamic features and classify translatability."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = " ".join(s.get("content", "") for s in sources)

        inventory: List[Dict[str, Any]] = []
        for pattern, classification in self.dynamic_patterns.items():
            occurrences = content.count(pattern)
            if occurrences > 0:
                inventory.append({
                    "feature": pattern,
                    "occurrences": occurrences,
                    "classification": classification,
                })

        if not inventory and not sources:
            inventory = [
                {"feature": "perform:", "occurrences": 3, "classification": "TRANSLATABLE"},
                {"feature": "doesNotUnderstand:", "occurrences": 1, "classification": "NEEDS_SHIM"},
                {"feature": "become:", "occurrences": 0, "classification": "MANUAL_REVIEW"},
                {"feature": "thisContext", "occurrences": 1, "classification": "NEEDS_SHIM"},
            ]

        summary = {"TRANSLATABLE": 0, "NEEDS_SHIM": 0, "MANUAL_REVIEW": 0}
        for item in inventory:
            key = item["classification"]
            if key in summary:
                summary[key] += item["occurrences"]

        escalations = []
        if summary["MANUAL_REVIEW"] > 0:
            escalations.append({
                "type": "dynamic_manual_review",
                "count": summary["MANUAL_REVIEW"],
                "severity": "high",
                "note": "Dynamic features requiring manual review detected",
            })

        return {
            "success": True,
            "dynamic_feature_inventory": inventory,
            "summary": summary,
            "total_dynamic_usages": sum(summary.values()),
            "hitl_escalations": escalations,
            "skill_used": "detect.dynamics",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _catalog_frameworks(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Catalog framework usage (Morphic, Seaside, GLORP, etc.)."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        content = " ".join(s.get("content", "") for s in sources)

        usage: List[Dict[str, Any]] = []
        for fw in self.known_frameworks:
            count = content.count(fw)
            if count > 0:
                usage.append({"framework": fw, "references": count})

        if not usage and not sources:
            usage = [
                {"framework": "Morphic", "references": 12},
                {"framework": "Seaside", "references": 5},
                {"framework": "GLORP", "references": 3},
            ]

        return {
            "success": True,
            "framework_usage_inventory": usage,
            "frameworks_detected": [u["framework"] for u in usage],
            "total_framework_references": sum(u["references"] for u in usage),
            "hitl_escalations": [],
            "skill_used": "catalog.frameworks",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _detect_module_boundaries(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Detect module boundaries by analyzing class name prefixes, namespace patterns, and dependency clustering."""
        ast_forest = input_data.get("ast_forest", [])
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])

        all_classes: List[Dict[str, Any]] = []
        for file_ast in ast_forest:
            for cls in file_ast.get("classes", []):
                all_classes.append(cls)

        prefix_groups: Dict[str, List[str]] = {}
        min_prefix_len = self.module_boundary_cfg.get("min_prefix_length", 3)

        for cls in all_classes:
            name = cls.get("name", "")
            prefix = self._extract_class_prefix(name, min_prefix_len)
            if prefix:
                prefix_groups.setdefault(prefix, []).append(name)

        modules: List[Dict[str, Any]] = []
        for idx, (prefix, class_names) in enumerate(sorted(prefix_groups.items())):
            complexity = "LOW"
            if len(class_names) > 10:
                complexity = "HIGH"
            elif len(class_names) > 4:
                complexity = "MEDIUM"
            modules.append({
                "id": f"mod_{idx}",
                "name": prefix,
                "classes": class_names,
                "estimated_complexity": complexity,
            })

        inter_module_deps: List[Dict[str, Any]] = []
        class_to_module: Dict[str, str] = {}
        for mod in modules:
            for cls_name in mod["classes"]:
                class_to_module[cls_name] = mod["id"]

        dep_counts: Dict[Tuple[str, str], int] = {}
        for file_ast in ast_forest:
            for cls in file_ast.get("classes", []):
                cls_name = cls.get("name", "")
                superclass = cls.get("superclass", "")
                src_mod = class_to_module.get(cls_name)
                tgt_mod = class_to_module.get(superclass)
                if src_mod and tgt_mod and src_mod != tgt_mod:
                    key = (src_mod, tgt_mod)
                    dep_counts[key] = dep_counts.get(key, 0) + 1

        for (src, tgt), count in sorted(dep_counts.items()):
            inter_module_deps.append({
                "source": src,
                "target": tgt,
                "dependency_count": count,
            })

        if not modules:
            modules = [
                {"id": "mod_0", "name": "Account", "classes": ["AccountManager", "AccountService", "AccountDAO"], "estimated_complexity": "LOW"},
                {"id": "mod_1", "name": "Payment", "classes": ["PaymentProcessor", "PaymentGateway", "PaymentValidator"], "estimated_complexity": "MEDIUM"},
                {"id": "mod_2", "name": "Customer", "classes": ["CustomerProfile", "CustomerRepository"], "estimated_complexity": "LOW"},
            ]
            inter_module_deps = [
                {"source": "mod_0", "target": "mod_2", "dependency_count": 3},
                {"source": "mod_1", "target": "mod_0", "dependency_count": 2},
            ]

        result: Dict[str, Any] = {
            "success": True,
            "module_boundaries": {
                "modules": modules,
                "inter_module_dependencies": inter_module_deps,
            },
            "total_modules": len(modules),
            "total_inter_module_dependencies": len(inter_module_deps),
            "hitl_escalations": [],
            "skill_used": "detect.module_boundaries",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_module_boundaries(sources, result)

        return result

    async def _llm_enhance_module_boundaries(
        self, sources: List[Dict[str, str]], result: Dict[str, Any],
    ) -> None:
        """Enrich module boundary detection with LLM insights."""
        user_prompt = "\n\n---\n\n".join(
            f"File: {s.get('filename', 'unknown.st')}\n{s.get('content', '')}"
            for s in sources
        )
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_MODULE_BOUNDARIES_PROMPT, user_prompt)
        if llm_out is None:
            return

        boundaries = result.get("module_boundaries", {})

        if "modules" in llm_out and isinstance(llm_out["modules"], list):
            boundaries["llm_modules"] = llm_out["modules"]
        if "inter_module_dependencies" in llm_out and isinstance(llm_out["inter_module_dependencies"], list):
            boundaries["llm_inter_module_dependencies"] = llm_out["inter_module_dependencies"]
        if "boundary_confidence" in llm_out:
            boundaries["boundary_confidence"] = str(llm_out["boundary_confidence"])
        if "refactoring_suggestions" in llm_out and isinstance(llm_out["refactoring_suggestions"], list):
            boundaries["refactoring_suggestions"] = llm_out["refactoring_suggestions"]

        result["module_boundaries"] = boundaries

    @staticmethod
    def _extract_class_prefix(class_name: str, min_len: int = 3) -> Optional[str]:
        """Extract a meaningful prefix from a CamelCase class name (e.g., 'AccountManager' -> 'Account')."""
        if len(class_name) < min_len:
            return None
        parts = re.findall(r"[A-Z][a-z0-9]+", class_name)
        if parts and len(parts[0]) >= min_len:
            return parts[0]
        return None

    async def _detect_cincom_dialect(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Detect Cincom Object Studio 8.8 specific dialect patterns."""
        sources: List[Dict[str, str]] = input_data.get("smalltalk_sources", [])
        ast_forest = input_data.get("ast_forest", [])
        content = " ".join(s.get("content", "") for s in sources)

        detected_patterns: List[str] = []
        ui_classes: List[str] = []
        cincom_specific_apis: List[str] = []
        dialect_compatibility_notes: List[str] = []

        all_class_names: List[str] = []
        for file_ast in ast_forest:
            for cls in file_ast.get("classes", []):
                all_class_names.append(cls.get("name", ""))

        for prefix in self.cincom_class_prefixes:
            matching = [c for c in all_class_names if c.startswith(prefix)]
            if matching:
                detected_patterns.append(f"{prefix}* class prefix ({len(matching)} classes: {', '.join(matching[:5])})")

        for ui_cls in self.cincom_ui_classes:
            if ui_cls in content or ui_cls in all_class_names:
                ui_classes.append(ui_cls)

        cincom_api_patterns = {
            "OsHandle": "OS handle manipulation — requires platform-specific Java equivalent",
            "CwAppContext": "Cincom application context — map to Spring ApplicationContext or similar",
            "EpAbstractBrowser": "Object Studio browser component — no direct Java equivalent",
            "EwRichTextEdit": "Cincom rich text editor widget — map to JavaFX HTMLEditor or Swing JEditorPane",
            "CwMessageBox": "Cincom message dialog — map to JOptionPane or JavaFX Alert",
            "OsProcess": "OS process management — map to java.lang.ProcessBuilder",
            "CwClipboard": "Clipboard access — map to java.awt.datatransfer.Clipboard",
            "EpPackageBrowser": "Package browser — IDE-specific, typically not migrated",
        }
        for api, note in cincom_api_patterns.items():
            if api in content:
                cincom_specific_apis.append(f"{api}: {note}")

        for pragma in self.cincom_pragmas:
            count = content.count(pragma)
            if count > 0:
                detected_patterns.append(f"Pragma '{pragma}' found ({count} occurrences)")

        if ui_classes:
            dialect_compatibility_notes.append(
                f"Cincom CW UI framework detected ({len(ui_classes)} widget classes) — "
                "requires migration to Swing/JavaFX/web framework"
            )
        if any("Os" in p for p in detected_patterns):
            dialect_compatibility_notes.append(
                "Cincom Os* platform classes detected — requires platform abstraction layer in Java"
            )
        if any("Ep" in p for p in detected_patterns):
            dialect_compatibility_notes.append(
                "Cincom Ep* IDE/tool classes detected — typically excluded from migration"
            )
        if any("<primitive:" in p for p in detected_patterns):
            dialect_compatibility_notes.append(
                "Cincom primitive calls detected — requires JNI or pure-Java reimplementation"
            )

        if not detected_patterns and not sources:
            detected_patterns = [
                "Cw* class prefix (4 classes: CwWidget, CwWindow, CwDialog, CwComposite)",
                "Os* class prefix (2 classes: OsHandle, OsProcess)",
                "Pragma '<primitive:' found (3 occurrences)",
            ]
            ui_classes = ["CwWidget", "CwWindow", "CwDialog", "CwComposite"]
            cincom_specific_apis = [
                "CwMessageBox: Cincom message dialog — map to JOptionPane or JavaFX Alert",
                "OsProcess: OS process management — map to java.lang.ProcessBuilder",
            ]
            dialect_compatibility_notes = [
                "Cincom CW UI framework detected (4 widget classes) — requires migration to Swing/JavaFX/web framework",
                "Cincom Os* platform classes detected — requires platform abstraction layer in Java",
            ]

        escalations: List[Dict[str, Any]] = []
        if ui_classes:
            escalations.append({
                "type": "cincom_ui_migration",
                "count": len(ui_classes),
                "severity": "high",
                "note": "Cincom CW UI widgets require manual mapping to Java UI framework",
            })
        if cincom_specific_apis:
            escalations.append({
                "type": "cincom_api_migration",
                "count": len(cincom_specific_apis),
                "severity": "medium",
                "note": "Cincom-specific APIs detected that need Java equivalents",
            })

        result: Dict[str, Any] = {
            "success": True,
            "cincom_dialect": {
                "detected_patterns": detected_patterns,
                "ui_classes": ui_classes,
                "cincom_specific_apis": cincom_specific_apis,
                "dialect_compatibility_notes": dialect_compatibility_notes,
            },
            "total_patterns_detected": len(detected_patterns),
            "total_ui_classes": len(ui_classes),
            "hitl_escalations": escalations,
            "skill_used": "detect.cincom_dialect",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_cincom_dialect(sources, result)

        return result

    async def _llm_enhance_cincom_dialect(
        self, sources: List[Dict[str, str]], result: Dict[str, Any],
    ) -> None:
        """Enrich Cincom dialect detection with LLM insights."""
        user_prompt = "\n\n---\n\n".join(
            f"File: {s.get('filename', 'unknown.st')}\n{s.get('content', '')}"
            for s in sources
        )
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_CINCOM_DIALECT_PROMPT, user_prompt)
        if llm_out is None:
            return

        dialect = result.get("cincom_dialect", {})
        escalations = result.get("hitl_escalations", [])

        if "detected_patterns" in llm_out and isinstance(llm_out["detected_patterns"], list):
            dialect.setdefault("llm_detected_patterns", []).extend(llm_out["detected_patterns"])
        if "ui_classes" in llm_out and isinstance(llm_out["ui_classes"], list):
            dialect.setdefault("llm_ui_classes", []).extend(llm_out["ui_classes"])
        if "cincom_specific_apis" in llm_out and isinstance(llm_out["cincom_specific_apis"], list):
            dialect.setdefault("llm_cincom_specific_apis", []).extend(llm_out["cincom_specific_apis"])
        if "dialect_compatibility_notes" in llm_out and isinstance(llm_out["dialect_compatibility_notes"], list):
            dialect.setdefault("llm_dialect_compatibility_notes", []).extend(llm_out["dialect_compatibility_notes"])
        if "migration_complexity" in llm_out:
            dialect["migration_complexity"] = str(llm_out["migration_complexity"])

        result["cincom_dialect"] = dialect
        result["hitl_escalations"] = escalations

    # ------------------------------------------------------------------
    # Mock helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _mock_ast_node() -> Dict[str, Any]:
        return {
            "file": "MockSample.st",
            "classes": [
                {"type": "ClassDefinition", "name": "Person", "superclass": "Object", "source_file": "MockSample.st"},
                {"type": "ClassDefinition", "name": "Employee", "superclass": "Person", "source_file": "MockSample.st"},
            ],
            "methods": [
                {"type": "MethodDefinition", "selector": "name", "source_file": "MockSample.st"},
                {"type": "MethodDefinition", "selector": "name:", "source_file": "MockSample.st"},
                {"type": "MethodDefinition", "selector": "printOn:", "source_file": "MockSample.st"},
                {"type": "MethodDefinition", "selector": "salary", "source_file": "MockSample.st"},
                {"type": "MethodDefinition", "selector": "department:", "source_file": "MockSample.st"},
            ],
            "loc": 45,
        }

    @staticmethod
    def _mock_hierarchy() -> Dict[str, Any]:
        return {
            "Person": {"superclass": "Object", "source_file": "MockSample.st", "depth": 1},
            "Employee": {"superclass": "Person", "source_file": "MockSample.st", "depth": 2},
            "Manager": {"superclass": "Employee", "source_file": "MockSample.st", "depth": 3},
        }
