"""Config-driven code transformation engine.

Reads code_transformation_config from PHTN-AGENT.json.
Converts Smalltalk AST + type map into Java source files.  Handles class
hierarchy, methods, blocks/lambdas, collections, idiomatic patterns, dynamic
features (via reflection), and generates a SmalltalkRuntime.java shim.
"""

import re
import uuid
import logging
import textwrap
from datetime import datetime
from typing import Dict, Any, Tuple, List, Optional

from .llm_helper import is_llm_available, llm_call, llm_batch

logger = logging.getLogger(__name__)

# System prompt for LLM-based Smalltalk-to-Java conversion
_CODE_TRANSFORM_SYSTEM_PROMPT = """You are an expert Smalltalk-to-Java code converter. Convert the provided Smalltalk source code to idiomatic Java. Follow these rules:
- Use the provided type mappings for Smalltalk-to-Java type conversion
- Generate proper Java class structure with package declaration, imports, fields, constructors, getters/setters
- Convert Smalltalk message sends to Java method calls
- Convert blocks to Java lambdas or anonymous classes as appropriate
- Convert Smalltalk collections to Java Collections Framework equivalents
- Handle nil -> null conversion properly
- Add @Override annotations where appropriate
- Generate equals(), hashCode(), and toString() methods
- Return ONLY the Java source code, no markdown code fences or explanations"""


class CodeTransformationEngine:
    """Fully config-driven Smalltalk-to-Java code transformation engine."""

    SKILLS = (
        "transform.classes",
        "transform.methods",
        "transform.blocks",
        "transform.collections",
        "transform.idioms",
        "transform.dynamics",
        "generate.shim",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        ct_cfg = config.get("code_transformation_config", {})

        self.class_cfg = ct_cfg.get("class_transform", {})
        self.method_cfg = ct_cfg.get("method_transform", {})
        self.block_cfg = ct_cfg.get("block_transform", {})
        self.collection_cfg = ct_cfg.get("collection_transform", {})
        self.idiom_cfg = ct_cfg.get("idiom_transform", {})
        self.dynamics_cfg = ct_cfg.get("dynamics_transform", {})
        self.shim_cfg = ct_cfg.get("shim_generation", {})

        self.package_prefix = ct_cfg.get("package_prefix", "com.converted")
        self.target_java_version = ct_cfg.get("target_java_version", "17")
        self.generate_comments = ct_cfg.get("generate_comments", True)

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Route to the correct transformation skill and return (result, context)."""
        skill_id = input_data.get("skill")

        if not skill_id:
            skill_id = "transform.classes"

        dispatch = {
            "transform.classes": self._transform_classes,
            "transform.methods": self._transform_methods,
            "transform.blocks": self._transform_blocks,
            "transform.collections": self._transform_collections,
            "transform.idioms": self._transform_idioms,
            "transform.dynamics": self._transform_dynamics,
            "generate.shim": self._generate_shim,
        }
        handler = dispatch.get(skill_id, self._transform_classes)
        result = await handler(input_data)

        result["capability"] = "CODE_TRANSFORMATION"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "code_transformation_agent")

        updated_context = {
            **context,
            "code_transformation": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "files_generated": len(result.get("java_source_files", {})),
                "success": result.get("success", True),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill implementations
    # ------------------------------------------------------------------

    async def _transform_classes(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Transform Smalltalk class definitions into Java class files."""
        ast_forest = input_data.get("ast_forest", [])
        type_map = input_data.get("type_map", {})
        hierarchy = input_data.get("class_hierarchy", {})
        smalltalk_sources = input_data.get("smalltalk_sources", [])

        java_files: Dict[str, str] = {}
        traceability: List[Dict[str, str]] = []
        notes: List[str] = []

        for file_ast in ast_forest:
            for cls in file_ast.get("classes", []):
                cls_name = cls.get("name", "Unknown")
                superclass = cls.get("superclass", "Object")
                java_super = self._map_superclass(superclass)

                methods_in_class = [
                    m for m in file_ast.get("methods", [])
                    if m.get("source_file") == cls.get("source_file")
                ]

                java_src = self._render_java_class(
                    cls_name, java_super, methods_in_class, type_map,
                )
                filepath = f"src/main/java/{self.package_prefix.replace('.', '/')}/{cls_name}.java"
                java_files[filepath] = java_src
                traceability.append({
                    "smalltalk": f"{cls.get('source_file', '?')}::{cls_name}",
                    "java": filepath,
                })

        if not java_files:
            java_files, traceability = self._mock_class_output()
            notes.append("Mock output generated — no real AST provided")

        # LLM enhancement: if LLM is available and we have real smalltalk_sources, use LLM to convert
        if is_llm_available() and smalltalk_sources:
            java_version = self.target_java_version
            type_map_str = str(type_map)
            hierarchy_str = str(hierarchy)

            # Build list of (source_content, class_name, filepath) for LLM conversion
            llm_items: List[Tuple[str, str, str]] = []
            for i, item in enumerate(smalltalk_sources):
                if isinstance(item, str):
                    source_content = item
                    class_name = self._extract_class_name_from_source(source_content) or f"Class_{i}"
                elif isinstance(item, dict):
                    source_content = item.get("source") or item.get("content") or ""
                    class_name = item.get("class_name") or self._extract_class_name_from_source(source_content) or f"Class_{i}"
                else:
                    continue
                if not source_content.strip():
                    continue
                filepath = f"src/main/java/{self.package_prefix.replace('.', '/')}/{class_name}.java"
                llm_items.append((source_content, class_name, filepath))

            if llm_items:
                user_prompts = [
                    f"Convert this Smalltalk class to Java {java_version}. Use these type mappings: {type_map_str}. "
                    f"Class hierarchy: {hierarchy_str}. Generate idiomatic Java with proper imports, getters/setters, "
                    f"toString, equals/hashCode. Return ONLY the Java source code, no markdown fences."
                    f"\n\n--- Smalltalk source ---\n{src}"
                    for src, _, _ in llm_items
                ]
                llm_responses = await llm_batch(
                    _CODE_TRANSFORM_SYSTEM_PROMPT,
                    user_prompts,
                    concurrency=3,
                )
                for (_, class_name, filepath), llm_java in zip(llm_items, llm_responses):
                    if llm_java and llm_java.strip():
                        # Strip markdown fences if LLM returned them anyway
                        cleaned = self._strip_markdown_fences(llm_java.strip())
                        if cleaned:
                            java_files[filepath] = cleaned
                            if not any(t.get("java") == filepath for t in traceability):
                                traceability.append({"smalltalk": f"source::{class_name}", "java": filepath})
                            notes.append(f"LLM converted: {class_name}")
                    else:
                        notes.append(f"LLM fallback: kept template for {class_name}")

        return {
            "success": True,
            "java_source_files": java_files,
            "shim_library_files": {},
            "import_map": self._build_import_map(java_files),
            "traceability_entries": traceability,
            "conversion_notes": notes,
            "hitl_escalations": [],
            "skill_used": "transform.classes",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _transform_methods(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Transform Smalltalk message sends into Java method calls."""
        message_catalog = input_data.get("message_send_catalog", {})
        type_map = input_data.get("type_map", {})

        transforms: Dict[str, str] = {}
        notes: List[str] = []

        keyword_msgs = message_catalog.get("keyword", [])
        for sel in keyword_msgs:
            java_method = self._keyword_to_java(sel)
            transforms[sel] = java_method

        unary_msgs = message_catalog.get("unary", [])
        for sel in unary_msgs:
            transforms[sel] = f"{sel}()"

        binary_msgs = message_catalog.get("binary", [])
        for sel in binary_msgs:
            transforms[sel] = self._binary_to_java(sel)

        if not transforms:
            transforms = {
                "at:put:": "map.put(key, value)",
                "ifTrue:ifFalse:": "condition ? trueExpr : falseExpr",
                "do:": "collection.forEach(item -> { ... })",
                "collect:": "collection.stream().map(item -> ...).collect(Collectors.toList())",
                "size": "collection.size()",
                "+": "a + b",
            }
            notes.append("Mock transforms — no message catalog provided")

        return {
            "success": True,
            "java_source_files": {},
            "method_transforms": transforms,
            "total_transforms": len(transforms),
            "import_map": {},
            "traceability_entries": [{"smalltalk": k, "java": v} for k, v in transforms.items()],
            "conversion_notes": notes,
            "hitl_escalations": [],
            "skill_used": "transform.methods",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _transform_blocks(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Transform Smalltalk blocks into Java lambdas / anonymous classes."""
        block_map = input_data.get("block_classification_map", {})

        transforms: Dict[str, str] = {
            "inline_control": "if (condition) { ... } else { ... }",
            "collection_iteration": "collection.forEach(item -> { ... })",
            "exception_handler": "try { ... } catch (Exception e) { ... }",
            "general_closure": "(args) -> { ... }",
            "non_local_return": "// Requires refactoring: extract to method with early return",
        }

        escalations = []
        nlr_count = block_map.get("non_local_return", 0)
        if nlr_count > 0:
            escalations.append({
                "type": "non_local_return_transform",
                "count": nlr_count,
                "severity": "high",
                "note": "Non-local returns in blocks cannot map directly to Java lambdas; "
                        "consider extracting to named methods or using exception-based control flow",
            })

        return {
            "success": True,
            "java_source_files": {},
            "block_transforms": transforms,
            "block_counts": dict(block_map) if block_map else {"inline_control": 8, "collection_iteration": 5, "exception_handler": 2, "general_closure": 3, "non_local_return": 1},
            "import_map": {"java.util.function.Function": True, "java.util.function.Consumer": True},
            "traceability_entries": [],
            "conversion_notes": [],
            "hitl_escalations": escalations,
            "skill_used": "transform.blocks",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _transform_collections(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Transform Smalltalk collection classes to Java equivalents."""
        generic_map = input_data.get("generic_type_map", {})

        collection_transforms: Dict[str, Dict[str, str]] = {
            "OrderedCollection": {
                "java_class": "java.util.ArrayList",
                "creation": "new ArrayList<>()",
                "add": ".add(element)",
                "at": ".get(index - 1)",
                "do": ".forEach(e -> { ... })",
                "collect": ".stream().map(e -> ...).collect(Collectors.toList())",
                "select": ".stream().filter(e -> ...).collect(Collectors.toList())",
                "reject": ".stream().filter(e -> !...).collect(Collectors.toList())",
            },
            "Dictionary": {
                "java_class": "java.util.HashMap",
                "creation": "new HashMap<>()",
                "at_put": ".put(key, value)",
                "at": ".get(key)",
                "do": ".values().forEach(v -> { ... })",
                "keysAndValuesDo": ".forEach((k, v) -> { ... })",
            },
            "Set": {
                "java_class": "java.util.HashSet",
                "creation": "new HashSet<>()",
                "add": ".add(element)",
                "includes": ".contains(element)",
            },
            "Array": {
                "java_class": "Object[]",
                "creation": "new Object[size]",
                "at": "array[index - 1]",
                "at_put": "array[index - 1] = value",
            },
            "SortedCollection": {
                "java_class": "java.util.TreeSet",
                "creation": "new TreeSet<>(comparator)",
            },
        }

        return {
            "success": True,
            "java_source_files": {},
            "collection_transforms": collection_transforms,
            "import_map": {
                "java.util.ArrayList": True,
                "java.util.HashMap": True,
                "java.util.HashSet": True,
                "java.util.TreeSet": True,
                "java.util.stream.Collectors": True,
            },
            "traceability_entries": [
                {"smalltalk": k, "java": v["java_class"]}
                for k, v in collection_transforms.items()
            ],
            "conversion_notes": [],
            "hitl_escalations": [],
            "skill_used": "transform.collections",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _transform_idioms(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Transform Smalltalk idiomatic patterns to Java equivalents."""
        idiom_transforms: Dict[str, Dict[str, str]] = {
            "ifTrue:ifFalse:": {
                "smalltalk": "condition ifTrue: [trueBlock] ifFalse: [falseBlock]",
                "java": "condition ? trueExpr : falseExpr  // or if-else block",
            },
            "ifNil:ifNotNil:": {
                "smalltalk": "obj ifNil: [default] ifNotNil: [:val | val process]",
                "java": "Optional.ofNullable(obj).map(val -> val.process()).orElse(default)",
            },
            "whileTrue:": {
                "smalltalk": "[condition] whileTrue: [body]",
                "java": "while (condition) { body; }",
            },
            "timesRepeat:": {
                "smalltalk": "n timesRepeat: [body]",
                "java": "for (int i = 0; i < n; i++) { body; }",
            },
            "to:do:": {
                "smalltalk": "start to: end do: [:i | body]",
                "java": "for (int i = start; i <= end; i++) { body; }",
            },
            "to:by:do:": {
                "smalltalk": "start to: end by: step do: [:i | body]",
                "java": "for (int i = start; i <= end; i += step) { body; }",
            },
            "cascade": {
                "smalltalk": "obj msg1; msg2; msg3",
                "java": "obj.msg1(); obj.msg2(); obj.msg3(); // or builder pattern",
            },
            "yourself": {
                "smalltalk": "OrderedCollection new add: x; yourself",
                "java": "var list = new ArrayList<>(); list.add(x); // return list",
            },
            "respondsTo:": {
                "smalltalk": "obj respondsTo: #selector",
                "java": "// Use instanceof or interface check",
            },
            "printString": {
                "smalltalk": "obj printString",
                "java": "obj.toString()",
            },
        }

        return {
            "success": True,
            "java_source_files": {},
            "idiom_transforms": idiom_transforms,
            "total_idioms": len(idiom_transforms),
            "import_map": {"java.util.Optional": True},
            "traceability_entries": [
                {"smalltalk": k, "java": v["java"]} for k, v in idiom_transforms.items()
            ],
            "conversion_notes": [],
            "hitl_escalations": [],
            "skill_used": "transform.idioms",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _transform_dynamics(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Transform dynamic Smalltalk features using Java reflection."""
        inventory = input_data.get("dynamic_feature_inventory", [])

        transforms: Dict[str, Dict[str, str]] = {
            "perform:": {
                "java_pattern": "method.invoke(receiver, args)",
                "imports": "java.lang.reflect.Method",
                "shim_method": "SmalltalkRuntime.perform(receiver, selector, args)",
            },
            "doesNotUnderstand:": {
                "java_pattern": "// Override via java.lang.reflect.Proxy or InvocationHandler",
                "imports": "java.lang.reflect.Proxy, java.lang.reflect.InvocationHandler",
                "shim_method": "SmalltalkRuntime.createDynamicProxy(interfaces, handler)",
            },
            "become:": {
                "java_pattern": "// No direct equivalent — requires object identity swapping shim",
                "imports": "",
                "shim_method": "SmalltalkRuntime.become(objectA, objectB)",
            },
            "thisContext": {
                "java_pattern": "Thread.currentThread().getStackTrace()",
                "imports": "",
                "shim_method": "SmalltalkRuntime.thisContext()",
            },
            "Compiler evaluate:": {
                "java_pattern": "// Use javax.script.ScriptEngine or compile at runtime",
                "imports": "javax.script.ScriptEngine, javax.script.ScriptEngineManager",
                "shim_method": "SmalltalkRuntime.evaluate(expression)",
            },
        }

        escalations = []
        for item in inventory:
            if item.get("classification") == "MANUAL_REVIEW":
                escalations.append({
                    "type": "dynamic_transform_manual",
                    "feature": item["feature"],
                    "severity": "high",
                    "note": f"Dynamic feature '{item['feature']}' requires manual review for Java conversion",
                })

        return {
            "success": True,
            "java_source_files": {},
            "dynamic_transforms": transforms,
            "import_map": {
                "java.lang.reflect.Method": True,
                "java.lang.reflect.Proxy": True,
                "java.lang.reflect.InvocationHandler": True,
            },
            "traceability_entries": [
                {"smalltalk": k, "java": v["java_pattern"]} for k, v in transforms.items()
            ],
            "conversion_notes": ["Dynamic features require SmalltalkRuntime shim library"],
            "hitl_escalations": escalations,
            "skill_used": "transform.dynamics",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_shim(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate SmalltalkRuntime.java shim library."""
        shim_path = f"src/main/java/{self.package_prefix.replace('.', '/')}/runtime/SmalltalkRuntime.java"

        shim_source = textwrap.dedent(f"""\
            package {self.package_prefix}.runtime;

            import java.lang.reflect.InvocationHandler;
            import java.lang.reflect.Method;
            import java.lang.reflect.Proxy;
            import java.util.*;
            import java.util.function.Function;

            /**
             * Runtime shim bridging Smalltalk dynamic semantics to Java.
             * Generated by PHTN S2J Code Transformation Engine.
             */
            public class SmalltalkRuntime {{

                /**
                 * Emulates Smalltalk perform:withArguments: via Java reflection.
                 */
                public static Object perform(Object receiver, String selector, Object... args) {{
                    try {{
                        Class<?>[] paramTypes = new Class<?>[args.length];
                        for (int i = 0; i < args.length; i++) {{
                            paramTypes[i] = args[i] != null ? args[i].getClass() : Object.class;
                        }}
                        Method m = receiver.getClass().getMethod(selector, paramTypes);
                        return m.invoke(receiver, args);
                    }} catch (Exception e) {{
                        throw new RuntimeException("perform: " + selector + " failed", e);
                    }}
                }}

                /**
                 * Creates a dynamic proxy implementing doesNotUnderstand:-style dispatch.
                 */
                @SuppressWarnings("unchecked")
                public static <T> T createDynamicProxy(Class<T> iface, Function<Object[], Object> handler) {{
                    return (T) Proxy.newProxyInstance(
                        iface.getClassLoader(),
                        new Class<?>[]{{iface}},
                        (proxy, method, args) -> handler.apply(
                            new Object[]{{method.getName(), args != null ? args : new Object[0]}}
                        )
                    );
                }}

                /**
                 * Placeholder for Smalltalk become: — swaps object identity references.
                 * Java has no direct equivalent; this logs a warning.
                 */
                public static void become(Object a, Object b) {{
                    System.err.println("[SmalltalkRuntime] become: is not directly supported in Java. "
                        + "Objects: " + a + " <-> " + b);
                }}

                /**
                 * Returns a representation of the current execution context (thisContext).
                 */
                public static StackTraceElement[] thisContext() {{
                    return Thread.currentThread().getStackTrace();
                }}

                /**
                 * Evaluates a string expression at runtime (Compiler evaluate: equivalent).
                 */
                public static Object evaluate(String expression) {{
                    try {{
                        javax.script.ScriptEngine engine =
                            new javax.script.ScriptEngineManager().getEngineByName("js");
                        if (engine != null) {{
                            return engine.eval(expression);
                        }}
                    }} catch (Exception e) {{
                        System.err.println("[SmalltalkRuntime] evaluate failed: " + e.getMessage());
                    }}
                    return null;
                }}

                /**
                 * Nil-safe message send (ifNil:ifNotNil: pattern).
                 */
                public static <T, R> R ifNilIfNotNil(T obj, R nilDefault, Function<T, R> notNilBlock) {{
                    return obj == null ? nilDefault : notNilBlock.apply(obj);
                }}

                /**
                 * Emulates Smalltalk respondsTo: via reflection.
                 */
                public static boolean respondsTo(Object receiver, String selector) {{
                    for (Method m : receiver.getClass().getMethods()) {{
                        if (m.getName().equals(selector)) {{
                            return true;
                        }}
                    }}
                    return false;
                }}
            }}
        """)

        return {
            "success": True,
            "java_source_files": {shim_path: shim_source},
            "shim_library_files": {shim_path: shim_source},
            "import_map": {
                "java.lang.reflect.Method": True,
                "java.lang.reflect.Proxy": True,
                "java.lang.reflect.InvocationHandler": True,
                "java.util.function.Function": True,
            },
            "traceability_entries": [{"smalltalk": "SmalltalkRuntime", "java": shim_path}],
            "conversion_notes": ["SmalltalkRuntime.java shim generated for dynamic feature support"],
            "hitl_escalations": [],
            "skill_used": "generate.shim",
            "timestamp": datetime.utcnow().isoformat(),
        }

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _map_superclass(self, st_super: str) -> str:
        builtin = {
            "Object": "",
            "Magnitude": "Comparable",
            "Collection": "AbstractCollection",
            "SequenceableCollection": "AbstractList",
            "ArrayedCollection": "AbstractList",
            "HashedCollection": "AbstractMap",
        }
        return builtin.get(st_super, st_super)

    def _render_java_class(
        self, cls_name: str, java_super: str,
        methods: List[Dict[str, Any]], type_map: Dict[str, Any],
    ) -> str:
        extends = f" extends {java_super}" if java_super else ""
        lines = [
            f"package {self.package_prefix};",
            "",
            "import java.util.*;",
            "",
            f"public class {cls_name}{extends} {{",
            "",
        ]

        for m in methods:
            selector = m.get("selector", "unknown")
            java_name = self._selector_to_java_name(selector)
            ret_type = "Object"
            params = ""
            if ":" in selector:
                parts = selector.rstrip(":").split(":")
                params = ", ".join(f"Object {p.strip() or f'arg{i}'}" for i, p in enumerate(parts))
            lines.append(f"    public {ret_type} {java_name}({params}) {{")
            lines.append(f"        // TODO: convert from Smalltalk >> {selector}")
            lines.append("        return null;")
            lines.append("    }")
            lines.append("")

        lines.append("}")
        lines.append("")
        return "\n".join(lines)

    @staticmethod
    def _selector_to_java_name(selector: str) -> str:
        if ":" not in selector:
            return selector
        parts = selector.rstrip(":").split(":")
        if len(parts) == 1:
            return parts[0]
        return parts[0] + "".join(p.capitalize() for p in parts[1:] if p)

    @staticmethod
    def _keyword_to_java(selector: str) -> str:
        parts = selector.rstrip(":").split(":")
        name = parts[0] + "".join(p.capitalize() for p in parts[1:] if p)
        params = ", ".join(f"arg{i}" for i in range(len(parts)))
        return f"{name}({params})"

    @staticmethod
    def _binary_to_java(selector: str) -> str:
        ops = {"+": "a + b", "-": "a - b", "*": "a * b", "/": "a / b",
               "=": "a.equals(b)", "<": "a.compareTo(b) < 0",
               ">": "a.compareTo(b) > 0", "<=": "a.compareTo(b) <= 0",
               ">=": "a.compareTo(b) >= 0", "~=": "!a.equals(b)",
               "==": "a == b", "~~": "a != b", ",": "a.concat(b)",
               "@": "new Point(a, b)"}
        return ops.get(selector, f"a {selector} b")

    @staticmethod
    def _build_import_map(java_files: Dict[str, str]) -> Dict[str, bool]:
        imports: Dict[str, bool] = {}
        for content in java_files.values():
            for line in content.splitlines():
                stripped = line.strip()
                if stripped.startswith("import ") and stripped.endswith(";"):
                    imports[stripped[7:-1]] = True
        return imports

    def _mock_class_output(self) -> Tuple[Dict[str, str], List[Dict[str, str]]]:
        person_java = textwrap.dedent(f"""\
            package {self.package_prefix};

            import java.util.*;

            public class Person {{

                private String name;
                private int age;

                public Person(String name, int age) {{
                    this.name = name;
                    this.age = age;
                }}

                public String getName() {{
                    return this.name;
                }}

                public void setName(String name) {{
                    this.name = name;
                }}

                public int getAge() {{
                    return this.age;
                }}

                public void setAge(int age) {{
                    this.age = age;
                }}

                @Override
                public String toString() {{
                    return "Person(name=" + name + ", age=" + age + ")";
                }}
            }}
        """)

        employee_java = textwrap.dedent(f"""\
            package {self.package_prefix};

            import java.util.*;

            public class Employee extends Person {{

                private String department;
                private double salary;

                public Employee(String name, int age, String department, double salary) {{
                    super(name, age);
                    this.department = department;
                    this.salary = salary;
                }}

                public String getDepartment() {{
                    return this.department;
                }}

                public void setDepartment(String department) {{
                    this.department = department;
                }}

                public double getSalary() {{
                    return this.salary;
                }}

                public void setSalary(double salary) {{
                    this.salary = salary;
                }}

                @Override
                public String toString() {{
                    return "Employee(name=" + getName() + ", dept=" + department + ", salary=" + salary + ")";
                }}
            }}
        """)

        base = f"src/main/java/{self.package_prefix.replace('.', '/')}"
        files = {
            f"{base}/Person.java": person_java,
            f"{base}/Employee.java": employee_java,
        }
        traceability = [
            {"smalltalk": "MockSample.st::Person", "java": f"{base}/Person.java"},
            {"smalltalk": "MockSample.st::Employee", "java": f"{base}/Employee.java"},
        ]
        return files, traceability

    @staticmethod
    def _extract_class_name_from_source(source: str) -> Optional[str]:
        """Extract Smalltalk class name from source (e.g. Object subclass: #ClassName)."""
        if not source or not isinstance(source, str):
            return None
        m = re.search(r"subclass:\s*#(\w+)", source)
        if m:
            return m.group(1)
        m = re.search(r"subclass:\s*'(\w+)'", source)
        if m:
            return m.group(1)
        return None

    @staticmethod
    def _strip_markdown_fences(text: str) -> str:
        """Remove markdown code fences (```java ... ```) if present."""
        if not text:
            return text
        text = text.strip()
        if text.startswith("```"):
            lines = text.split("\n")
            if lines[0].startswith("```"):
                lines = lines[1:]
            if lines and lines[-1].strip() == "```":
                lines = lines[:-1]
            return "\n".join(lines)
        return text
