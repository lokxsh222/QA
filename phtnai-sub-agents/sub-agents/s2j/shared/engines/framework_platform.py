"""Config-driven framework/platform migration engine.

Reads framework_migration_config from PHTN-AGENT.json.
Maps Smalltalk ecosystem constructs (UI, web, DB, concurrency, libraries)
to their Java equivalents and generates migration artifacts.
"""

import uuid
import logging
from datetime import datetime
from typing import Dict, Any, Tuple, List

from .llm_helper import is_llm_available, llm_call

logger = logging.getLogger(__name__)


class FrameworkPlatformEngine:
    """Fully config-driven Smalltalk-to-Java framework migration executor."""

    SKILLS = (
        "migrate.ui",
        "migrate.web",
        "migrate.database",
        "migrate.concurrency",
        "migrate.libraries",
        "generate.config",
        "migrate.ui.react",
        "migrate.db.mongodb",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        fm = config.get("framework_migration_config", {})
        self.enabled = fm.get("enabled", True)
        self.ui_mapping = fm.get("ui_mapping", {})
        self.web_mapping = fm.get("web_mapping", {})
        self.db_mapping = fm.get("db_mapping", {})
        self.concurrency_mapping = fm.get("concurrency_mapping", {})
        self.library_mapping = fm.get("library_mapping", {})
        self.config_templates = fm.get("config_templates", {})
        self.max_hitl_escalations = fm.get("max_hitl_escalations", 10)

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any]
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        skill_id = input_data.get("skill")

        if not skill_id:
            inventory = input_data.get("framework_usage_inventory", {})
            if inventory.get("ui_frameworks"):
                skill_id = "migrate.ui"
            elif inventory.get("web_frameworks"):
                skill_id = "migrate.web"
            elif inventory.get("db_frameworks"):
                skill_id = "migrate.database"
            elif inventory.get("concurrency_constructs"):
                skill_id = "migrate.concurrency"
            elif inventory.get("libraries"):
                skill_id = "migrate.libraries"
            else:
                skill_id = "generate.config"

        dispatch = {
            "migrate.ui": self._migrate_ui,
            "migrate.web": self._migrate_web,
            "migrate.database": self._migrate_database,
            "migrate.concurrency": self._migrate_concurrency,
            "migrate.libraries": self._migrate_libraries,
            "generate.config": self._generate_config,
            "migrate.ui.react": self._migrate_ui_react,
            "migrate.db.mongodb": self._migrate_db_mongodb,
        }
        handler = dispatch.get(skill_id, self._migrate_ui)
        result = await handler(input_data)

        result["capability"] = "FRAMEWORK_MIGRATION"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "framework_platform_agent")

        updated_context = {
            **context,
            "framework_migration": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "files_generated": result.get("files_generated", 0),
                "hitl_escalations": len(result.get("hitl_escalations", [])),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill handlers
    # ------------------------------------------------------------------

    async def _migrate_ui(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Morphic / VisualWorks -> JavaFX / Swing."""
        inventory = input_data.get("framework_usage_inventory", {})
        ui_items = inventory.get("ui_frameworks", [])
        class_hierarchy = input_data.get("class_hierarchy", {})
        fix_instructions = input_data.get("fix_instructions", [])

        ui_source_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []

        for item in ui_items or [{"name": "MorphicPanel"}]:
            cls_name = item if isinstance(item, str) else item.get("name", "UnknownUI")
            java_cls = cls_name.replace("Morph", "").replace("Panel", "Pane") + "View"
            ui_source_files[f"src/main/java/ui/{java_cls}.java"] = (
                f"package ui;\n\n"
                f"import javafx.scene.layout.BorderPane;\n"
                f"import javafx.scene.control.*;\n\n"
                f"/**\n * Migrated from Smalltalk {cls_name} (Morphic/VisualWorks).\n */\n"
                f"public class {java_cls} extends BorderPane {{\n\n"
                f"    public {java_cls}() {{\n"
                f"        Label title = new Label(\"{java_cls}\");\n"
                f"        setTop(title);\n"
                f"        // TODO: migrate child morphs from {cls_name}\n"
                f"    }}\n}}\n"
            )

        if not ui_items:
            hitl.append({
                "id": f"hitl-ui-{uuid.uuid4().hex[:8]}",
                "reason": "No UI framework inventory provided; generated placeholder",
                "severity": "info",
            })

        return {
            "ui_source_files": ui_source_files,
            "files_generated": len(ui_source_files),
            "compatibility_shims": {},
            "hitl_escalations": hitl,
            "skill_used": "migrate.ui",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _migrate_web(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Seaside -> Spring Boot controllers + templates."""
        inventory = input_data.get("framework_usage_inventory", {})
        web_items = inventory.get("web_frameworks", [])
        conversion_config = input_data.get("conversion_config", {})

        web_source_files: Dict[str, str] = {}
        config_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []

        items_to_process = web_items if web_items else [{"name": "SeasideRoot", "routes": ["/", "/api/health"]}]

        for item in items_to_process:
            cls_name = item if isinstance(item, str) else item.get("name", "SeasideComponent")
            routes = item.get("routes", ["/"]) if isinstance(item, dict) else ["/"]
            controller = cls_name.replace("Seaside", "").replace("Component", "") + "Controller"

            route_methods = ""
            for route in routes:
                method_name = route.strip("/").replace("/", "_") or "index"
                route_methods += (
                    f"    @GetMapping(\"{route}\")\n"
                    f"    public ResponseEntity<String> {method_name}() {{\n"
                    f"        // TODO: migrate rendering from {cls_name}#{method_name}\n"
                    f"        return ResponseEntity.ok(\"migrated\");\n"
                    f"    }}\n\n"
                )

            template_output = (
                f"package web;\n\n"
                f"import org.springframework.http.ResponseEntity;\n"
                f"import org.springframework.web.bind.annotation.*;\n\n"
                f"/**\n * Migrated from Seaside component {cls_name}.\n */\n"
                f"@RestController\n"
                f"@RequestMapping(\"/api\")\n"
                f"public class {controller} {{\n\n"
                f"{route_methods}"
                f"}}\n"
            )

            # LLM enhancement: if LLM available and we have actual web_items from inventory
            if is_llm_available() and web_items:
                component_info = item if isinstance(item, dict) else {"name": str(item), "routes": ["/"]}
                user_prompt = (
                    f"Convert this Smalltalk Seaside web component to a Spring Boot REST controller. "
                    f"Component: {component_info}. "
                    f"Generate complete Java source with proper Spring annotations, request mappings, "
                    f"and response handling. Output only the Java source code, no markdown or explanation."
                )
                llm_output = await llm_call(
                    "You are an expert at migrating Smalltalk Seaside applications to Spring Boot. "
                    "Generate valid, compilable Java code.",
                    user_prompt,
                    temperature=0.2,
                    max_tokens=4096,
                )
                if llm_output and llm_output.strip():
                    # Extract code block if LLM wrapped it in markdown
                    code = llm_output.strip()
                    if "```java" in code:
                        start = code.find("```java") + len("```java")
                        end = code.find("```", start)
                        if end > start:
                            code = code[start:end].strip()
                    elif "```" in code:
                        start = code.find("```") + 3
                        end = code.find("```", start)
                        if end > start:
                            code = code[start:end].strip()
                    web_source_files[f"src/main/java/web/{controller}.java"] = code
                else:
                    web_source_files[f"src/main/java/web/{controller}.java"] = template_output
            else:
                web_source_files[f"src/main/java/web/{controller}.java"] = template_output

        config_files["src/main/resources/application.yml"] = (
            "server:\n"
            "  port: 8080\n"
            "spring:\n"
            "  application:\n"
            "    name: migrated-app\n"
            "  datasource:\n"
            "    url: jdbc:postgresql://localhost:5432/migrated_db\n"
            "    driver-class-name: org.postgresql.Driver\n"
            "  jpa:\n"
            "    hibernate:\n"
            "      ddl-auto: validate\n"
            "    show-sql: false\n"
        )

        return {
            "web_source_files": web_source_files,
            "config_files": config_files,
            "files_generated": len(web_source_files) + len(config_files),
            "hitl_escalations": hitl,
            "skill_used": "migrate.web",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _migrate_database(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """GemStone / GLORP -> JPA entities + repositories."""
        inventory = input_data.get("framework_usage_inventory", {})
        db_items = inventory.get("db_frameworks", [])
        type_map = input_data.get("type_map", {})

        db_source_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []

        for item in db_items or [{"name": "CustomerModel", "fields": ["name:String", "email:String", "balance:BigDecimal"]}]:
            cls_name = item if isinstance(item, str) else item.get("name", "UnknownEntity")
            fields = item.get("fields", ["id:Long"]) if isinstance(item, dict) else ["id:Long"]
            entity_name = cls_name.replace("Model", "").replace("Descriptor", "") + "Entity"

            field_lines = ""
            for f in fields:
                parts = f.split(":")
                fname = parts[0]
                ftype = parts[1] if len(parts) > 1 else "String"
                field_lines += f"    private {ftype} {fname};\n"

            db_source_files[f"src/main/java/entity/{entity_name}.java"] = (
                f"package entity;\n\n"
                f"import jakarta.persistence.*;\n\n"
                f"/**\n * JPA entity migrated from GLORP/GemStone descriptor {cls_name}.\n */\n"
                f"@Entity\n"
                f"@Table(name = \"{entity_name.lower()}s\")\n"
                f"public class {entity_name} {{\n\n"
                f"    @Id\n"
                f"    @GeneratedValue(strategy = GenerationType.IDENTITY)\n"
                f"    private Long id;\n\n"
                f"{field_lines}\n"
                f"    // TODO: migrate GLORP mappings and relationships\n"
                f"}}\n"
            )

            repo_name = entity_name.replace("Entity", "Repository")
            db_source_files[f"src/main/java/repository/{repo_name}.java"] = (
                f"package repository;\n\n"
                f"import entity.{entity_name};\n"
                f"import org.springframework.data.jpa.repository.JpaRepository;\n\n"
                f"public interface {repo_name} extends JpaRepository<{entity_name}, Long> {{\n"
                f"    // TODO: migrate custom GLORP queries\n"
                f"}}\n"
            )

        return {
            "db_source_files": db_source_files,
            "files_generated": len(db_source_files),
            "hitl_escalations": hitl,
            "skill_used": "migrate.database",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _migrate_concurrency(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Process/Semaphore/SharedQueue -> Thread/ExecutorService/BlockingQueue."""
        inventory = input_data.get("framework_usage_inventory", {})
        conc_items = inventory.get("concurrency_constructs", [])

        concurrency_patches: Dict[str, str] = {}
        compatibility_shims: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []

        st_to_java = {
            "Process": ("Thread", "java.lang.Thread"),
            "Semaphore": ("Semaphore", "java.util.concurrent.Semaphore"),
            "SharedQueue": ("BlockingQueue", "java.util.concurrent.LinkedBlockingQueue"),
            "Mutex": ("ReentrantLock", "java.util.concurrent.locks.ReentrantLock"),
            "Delay": ("ScheduledExecutorService", "java.util.concurrent.Executors"),
        }

        for item in conc_items or [{"construct": "Process", "usages": 5}, {"construct": "SharedQueue", "usages": 3}]:
            construct = item if isinstance(item, str) else item.get("construct", "Process")
            java_cls, java_import = st_to_java.get(construct, ("Thread", "java.lang.Thread"))

            concurrency_patches[f"patch_{construct.lower()}_to_{java_cls.lower()}.java"] = (
                f"// Migration patch: Smalltalk {construct} -> Java {java_cls}\n"
                f"import {java_import};\n\n"
                f"/**\n"
                f" * Replace Smalltalk '{construct}' usages with Java '{java_cls}'.\n"
                f" * Original pattern: {construct} fork: [ ... ]\n"
                f" * Java pattern:     new {java_cls}(() -> {{ ... }}).start();\n"
                f" */\n"
            )

        compatibility_shims["src/main/java/shim/SmalltalkProcess.java"] = (
            "package shim;\n\n"
            "import java.util.concurrent.ExecutorService;\n"
            "import java.util.concurrent.Executors;\n\n"
            "/**\n * Compatibility shim bridging Smalltalk Process semantics to Java threads.\n */\n"
            "public class SmalltalkProcess {\n\n"
            "    private static final ExecutorService POOL = Executors.newCachedThreadPool();\n\n"
            "    public static void fork(Runnable block) {\n"
            "        POOL.submit(block);\n"
            "    }\n\n"
            "    public static void yield_() {\n"
            "        Thread.yield();\n"
            "    }\n}\n"
        )

        return {
            "concurrency_patches": concurrency_patches,
            "compatibility_shims": compatibility_shims,
            "files_generated": len(concurrency_patches) + len(compatibility_shims),
            "hitl_escalations": hitl,
            "skill_used": "migrate.concurrency",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _migrate_libraries(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Fuel/Magritte/Glamour/etc. -> Jackson/Bean Validation/JavaFX/etc."""
        inventory = input_data.get("framework_usage_inventory", {})
        lib_items = inventory.get("libraries", [])

        default_replacements = {
            "Fuel": {"java_lib": "Jackson", "maven": "com.fasterxml.jackson.core:jackson-databind"},
            "STON": {"java_lib": "Gson", "maven": "com.google.code.gson:gson"},
            "Magritte": {"java_lib": "Bean Validation (JSR-380)", "maven": "jakarta.validation:jakarta.validation-api"},
            "Glamour": {"java_lib": "JavaFX TreeView/TableView", "maven": "org.openjfx:javafx-controls"},
            "Roassal": {"java_lib": "JFreeChart", "maven": "org.jfree:jfreechart"},
            "Zinc": {"java_lib": "OkHttp", "maven": "com.squareup.okhttp3:okhttp"},
        }

        library_replacement_files: Dict[str, str] = {}
        hitl: List[Dict[str, Any]] = []

        for item in lib_items or [{"name": "Fuel"}, {"name": "STON"}, {"name": "Zinc"}]:
            lib_name = item if isinstance(item, str) else item.get("name", "Unknown")
            replacement = default_replacements.get(lib_name, {})
            java_lib = replacement.get("java_lib", f"{lib_name}JavaEquivalent")
            maven_coord = replacement.get("maven", f"com.example:{lib_name.lower()}")

            library_replacement_files[f"migration_notes/{lib_name}_to_{java_lib.split()[0]}.md"] = (
                f"# {lib_name} -> {java_lib}\n\n"
                f"Maven dependency: `{maven_coord}`\n\n"
                f"## Migration steps\n"
                f"1. Replace {lib_name} serialization calls with {java_lib} equivalents\n"
                f"2. Update import statements\n"
                f"3. Adjust API usage patterns\n"
            )

            if not replacement:
                hitl.append({
                    "id": f"hitl-lib-{uuid.uuid4().hex[:8]}",
                    "reason": f"No known Java equivalent for Smalltalk library '{lib_name}'",
                    "severity": "warning",
                })

        return {
            "library_replacement_files": library_replacement_files,
            "files_generated": len(library_replacement_files),
            "hitl_escalations": hitl,
            "skill_used": "migrate.libraries",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_config(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate build config (pom.xml / build.gradle) and application config."""
        conversion_config = input_data.get("conversion_config", {})
        build_tool = conversion_config.get("build_tool", "maven")

        config_files: Dict[str, str] = {}

        # Check if conversion_config has specific framework/version info for LLM enhancement
        has_framework_version_info = bool(
            conversion_config.get("java_version")
            or conversion_config.get("spring_version")
            or conversion_config.get("spring_boot_version")
        )

        if is_llm_available() and has_framework_version_info:
            java_version = conversion_config.get("java_version", "17")
            spring_version = (
                conversion_config.get("spring_boot_version")
                or conversion_config.get("spring_version")
                or "3.2.0"
            )
            user_prompt = (
                f"Generate a complete {build_tool} build file for a Spring Boot Java project. "
                f"Target Java version: {java_version}. Spring Boot version: {spring_version}. "
                f"Include correct dependency versions matching the target Java version and Spring version. "
                f"Required dependencies: spring-boot-starter-web, spring-boot-starter-data-jpa, "
                f"javafx-controls (version matching Java), jackson-databind, postgresql. "
                f"Output only the raw {('build.gradle' if build_tool == 'gradle' else 'pom.xml')} content, "
                f"no markdown or explanation."
            )
            llm_output = await llm_call(
                "You are an expert at Java/Spring Boot build configuration. "
                "Generate valid, complete build files with correct dependency versions.",
                user_prompt,
                temperature=0.2,
                max_tokens=4096,
            )
            if llm_output and llm_output.strip():
                code = llm_output.strip()
                if build_tool == "gradle":
                    if "```groovy" in code:
                        start = code.find("```groovy") + len("```groovy")
                        end = code.find("```", start)
                        if end > start:
                            code = code[start:end].strip()
                    elif "```" in code:
                        start = code.find("```") + 3
                        end = code.find("```", start)
                        if end > start:
                            code = code[start:end].strip()
                    config_files["build.gradle"] = code
                else:
                    if "```xml" in code:
                        start = code.find("```xml") + len("```xml")
                        end = code.find("```", start)
                        if end > start:
                            code = code[start:end].strip()
                    elif "```" in code:
                        start = code.find("```") + 3
                        end = code.find("```", start)
                        if end > start:
                            code = code[start:end].strip()
                    config_files["pom.xml"] = code

        # Fallback: use template if LLM did not produce valid output
        if build_tool == "gradle" and "build.gradle" not in config_files:
            config_files["build.gradle"] = (
                "plugins {\n"
                "    id 'org.springframework.boot' version '3.2.0'\n"
                "    id 'io.spring.dependency-management' version '1.1.4'\n"
                "    id 'java'\n"
                "}\n\n"
                "group = 'com.migrated'\nversion = '1.0.0'\n\n"
                "java { sourceCompatibility = '17' }\n\n"
                "dependencies {\n"
                "    implementation 'org.springframework.boot:spring-boot-starter-web'\n"
                "    implementation 'org.springframework.boot:spring-boot-starter-data-jpa'\n"
                "    implementation 'org.openjfx:javafx-controls:21'\n"
                "    implementation 'com.fasterxml.jackson.core:jackson-databind'\n"
                "    runtimeOnly 'org.postgresql:postgresql'\n"
                "    testImplementation 'org.springframework.boot:spring-boot-starter-test'\n"
                "}\n"
            )
        elif build_tool != "gradle" and "pom.xml" not in config_files:
            config_files["pom.xml"] = (
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
                "<project xmlns=\"http://maven.apache.org/POM/4.0.0\"\n"
                "         xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n"
                "         xsi:schemaLocation=\"http://maven.apache.org/POM/4.0.0 "
                "http://maven.apache.org/xsd/maven-4.0.0.xsd\">\n"
                "    <modelVersion>4.0.0</modelVersion>\n"
                "    <parent>\n"
                "        <groupId>org.springframework.boot</groupId>\n"
                "        <artifactId>spring-boot-starter-parent</artifactId>\n"
                "        <version>3.2.0</version>\n"
                "    </parent>\n"
                "    <groupId>com.migrated</groupId>\n"
                "    <artifactId>smalltalk-migration</artifactId>\n"
                "    <version>1.0.0</version>\n"
                "    <properties>\n"
                "        <java.version>17</java.version>\n"
                "    </properties>\n"
                "    <dependencies>\n"
                "        <dependency>\n"
                "            <groupId>org.springframework.boot</groupId>\n"
                "            <artifactId>spring-boot-starter-web</artifactId>\n"
                "        </dependency>\n"
                "        <dependency>\n"
                "            <groupId>org.springframework.boot</groupId>\n"
                "            <artifactId>spring-boot-starter-data-jpa</artifactId>\n"
                "        </dependency>\n"
                "        <dependency>\n"
                "            <groupId>org.openjfx</groupId>\n"
                "            <artifactId>javafx-controls</artifactId>\n"
                "            <version>21</version>\n"
                "        </dependency>\n"
                "        <dependency>\n"
                "            <groupId>com.fasterxml.jackson.core</groupId>\n"
                "            <artifactId>jackson-databind</artifactId>\n"
                "        </dependency>\n"
                "        <dependency>\n"
                "            <groupId>org.postgresql</groupId>\n"
                "            <artifactId>postgresql</artifactId>\n"
                "            <scope>runtime</scope>\n"
                "        </dependency>\n"
                "        <dependency>\n"
                "            <groupId>org.springframework.boot</groupId>\n"
                "            <artifactId>spring-boot-starter-test</artifactId>\n"
                "            <scope>test</scope>\n"
                "        </dependency>\n"
                "    </dependencies>\n"
                "</project>\n"
            )

        config_files["src/main/resources/application.yml"] = (
            "server:\n"
            "  port: 8080\n"
            "spring:\n"
            "  application:\n"
            "    name: smalltalk-migration\n"
            "  datasource:\n"
            "    url: jdbc:postgresql://localhost:5432/migrated_db\n"
            "    driver-class-name: org.postgresql.Driver\n"
            "  jpa:\n"
            "    hibernate:\n"
            "      ddl-auto: validate\n"
            "logging:\n"
            "  level:\n"
            "    root: INFO\n"
            "    com.migrated: DEBUG\n"
        )

        return {
            "config_files": config_files,
            "files_generated": len(config_files),
            "build_tool": build_tool,
            "hitl_escalations": [],
            "skill_used": "generate.config",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _migrate_ui_react(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Delegation skill: prepare UI migration context for Agent 7/8 (React)."""
        inventory = input_data.get("framework_usage_inventory", {})
        ui_items = inventory.get("ui_frameworks", [])
        class_hierarchy = input_data.get("class_hierarchy", {})

        known_ui_frameworks = {"Morphic", "Seaside", "Spec", "CwWidget", "VisualWorks"}
        ui_frameworks_detected: List[str] = []
        ui_class_count = 0

        for item in ui_items or []:
            name = item if isinstance(item, str) else item.get("name", "")
            count = item.get("class_count", 1) if isinstance(item, dict) else 1
            for fw in known_ui_frameworks:
                if fw.lower() in name.lower():
                    if fw not in ui_frameworks_detected:
                        ui_frameworks_detected.append(fw)
                    break
            else:
                if name and name not in ui_frameworks_detected:
                    ui_frameworks_detected.append(name)
            ui_class_count += count

        if not ui_frameworks_detected and ui_items:
            ui_frameworks_detected = [
                (item if isinstance(item, str) else item.get("name", "Unknown"))
                for item in ui_items
            ]

        react_pattern_map = {
            "Morphic": {"component_model": "functional_components", "state": "useState/useReducer", "layout": "flexbox_grid"},
            "Seaside": {"component_model": "page_components", "state": "react_router_state", "layout": "css_modules"},
            "Spec": {"component_model": "presenter_components", "state": "context_api", "layout": "material_ui"},
            "CwWidget": {"component_model": "widget_components", "state": "useState", "layout": "styled_components"},
        }

        recommended_react_patterns: Dict[str, Any] = {}
        for fw in ui_frameworks_detected:
            pattern = react_pattern_map.get(fw)
            if pattern:
                recommended_react_patterns[fw] = pattern
            else:
                recommended_react_patterns[fw] = {
                    "component_model": "functional_components",
                    "state": "useState",
                    "layout": "css_modules",
                }

        hitl: List[Dict[str, Any]] = []

        if is_llm_available() and ui_items:
            fw_summary = ", ".join(ui_frameworks_detected) if ui_frameworks_detected else "unknown"
            user_prompt = (
                f"Given a Smalltalk application using these UI frameworks: {fw_summary} "
                f"with {ui_class_count} UI classes, recommend React migration patterns. "
                f"For each framework, suggest: component model (functional vs class), "
                f"state management approach, layout strategy, and any specific React libraries. "
                f"Return a JSON object mapping each framework name to its recommended patterns. "
                f"Output only valid JSON, no markdown or explanation."
            )
            llm_output = await llm_call(
                "You are an expert at migrating Smalltalk UI frameworks to React. "
                "Provide practical, specific migration pattern recommendations as JSON.",
                user_prompt,
                temperature=0.2,
                max_tokens=2048,
            )
            if llm_output and llm_output.strip():
                import json as _json
                raw = llm_output.strip()
                if "```json" in raw:
                    start = raw.find("```json") + len("```json")
                    end = raw.find("```", start)
                    if end > start:
                        raw = raw[start:end].strip()
                elif "```" in raw:
                    start = raw.find("```") + 3
                    end = raw.find("```", start)
                    if end > start:
                        raw = raw[start:end].strip()
                try:
                    llm_patterns = _json.loads(raw)
                    if isinstance(llm_patterns, dict):
                        recommended_react_patterns = llm_patterns
                except (_json.JSONDecodeError, ValueError):
                    hitl.append({
                        "id": f"hitl-ui-react-{uuid.uuid4().hex[:8]}",
                        "reason": "LLM returned non-JSON for React pattern recommendations; using defaults",
                        "severity": "info",
                    })

        if not ui_items:
            hitl.append({
                "id": f"hitl-ui-react-{uuid.uuid4().hex[:8]}",
                "reason": "No UI framework inventory provided; delegation context may be incomplete",
                "severity": "warning",
            })

        ui_migration_context = {
            "ui_frameworks_detected": ui_frameworks_detected,
            "ui_class_count": ui_class_count,
            "recommended_react_patterns": recommended_react_patterns,
            "delegation_ready": bool(ui_frameworks_detected),
        }

        return {
            "ui_migration_context": ui_migration_context,
            "delegation_target": "agent_7_8",
            "files_generated": 0,
            "hitl_escalations": hitl,
            "skill_used": "migrate.ui.react",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _migrate_db_mongodb(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Delegation skill: prepare DB migration context for Agent 9/10 (MongoDB)."""
        inventory = input_data.get("framework_usage_inventory", {})
        db_items = inventory.get("db_frameworks", [])
        type_map = input_data.get("type_map", {})

        known_db_frameworks = {"GLORP", "TopLink", "SQL", "ODBC", "GemStone", "Store"}
        db_frameworks_detected: List[str] = []
        data_access_patterns: List[str] = []

        pattern_indicators = {
            "GLORP": ["orm_mapping", "descriptor_based_access", "unit_of_work"],
            "TopLink": ["orm_mapping", "session_based_access", "query_framework"],
            "SQL": ["direct_sql", "raw_queries", "prepared_statements"],
            "ODBC": ["odbc_connection", "cursor_based_access", "result_set_iteration"],
            "GemStone": ["object_persistence", "transparent_access", "object_identity"],
            "Store": ["image_based_persistence", "binary_storage"],
        }

        for item in db_items or []:
            name = item if isinstance(item, str) else item.get("name", "")
            for fw in known_db_frameworks:
                if fw.lower() in name.lower():
                    if fw not in db_frameworks_detected:
                        db_frameworks_detected.append(fw)
                    patterns = pattern_indicators.get(fw, [])
                    for p in patterns:
                        if p not in data_access_patterns:
                            data_access_patterns.append(p)
                    break
            else:
                if name and name not in db_frameworks_detected:
                    db_frameworks_detected.append(name)

        if not db_frameworks_detected and db_items:
            db_frameworks_detected = [
                (item if isinstance(item, str) else item.get("name", "Unknown"))
                for item in db_items
            ]

        if isinstance(db_items, list):
            for item in db_items:
                if isinstance(item, dict):
                    item_patterns = item.get("access_patterns", [])
                    for p in item_patterns:
                        if p not in data_access_patterns:
                            data_access_patterns.append(p)

        mongodb_pattern_map = {
            "GLORP": {"schema_design": "document_per_entity", "driver": "pymongo_or_spring_data_mongo", "migration": "glorp_descriptor_to_collection"},
            "TopLink": {"schema_design": "document_per_entity", "driver": "spring_data_mongodb", "migration": "toplink_session_to_repository"},
            "SQL": {"schema_design": "denormalized_documents", "driver": "mongodb_native", "migration": "sql_tables_to_collections"},
            "ODBC": {"schema_design": "denormalized_documents", "driver": "mongodb_native", "migration": "odbc_resultset_to_documents"},
            "GemStone": {"schema_design": "object_graph_documents", "driver": "spring_data_mongodb", "migration": "gemstone_objects_to_documents"},
        }

        recommended_mongodb_patterns: Dict[str, Any] = {}
        for fw in db_frameworks_detected:
            pattern = mongodb_pattern_map.get(fw)
            if pattern:
                recommended_mongodb_patterns[fw] = pattern
            else:
                recommended_mongodb_patterns[fw] = {
                    "schema_design": "document_per_entity",
                    "driver": "spring_data_mongodb",
                    "migration": "generic_to_collection",
                }

        hitl: List[Dict[str, Any]] = []

        if is_llm_available() and db_items:
            fw_summary = ", ".join(db_frameworks_detected) if db_frameworks_detected else "unknown"
            pattern_summary = ", ".join(data_access_patterns) if data_access_patterns else "none identified"
            user_prompt = (
                f"Given a Smalltalk application using these DB frameworks: {fw_summary} "
                f"with data access patterns: {pattern_summary}, recommend MongoDB migration patterns. "
                f"For each framework, suggest: schema design approach, recommended MongoDB driver/library, "
                f"migration strategy, and indexing recommendations. "
                f"Return a JSON object mapping each framework name to its recommended patterns. "
                f"Output only valid JSON, no markdown or explanation."
            )
            llm_output = await llm_call(
                "You are an expert at migrating Smalltalk persistence frameworks to MongoDB. "
                "Provide practical, specific migration pattern recommendations as JSON.",
                user_prompt,
                temperature=0.2,
                max_tokens=2048,
            )
            if llm_output and llm_output.strip():
                import json as _json
                raw = llm_output.strip()
                if "```json" in raw:
                    start = raw.find("```json") + len("```json")
                    end = raw.find("```", start)
                    if end > start:
                        raw = raw[start:end].strip()
                elif "```" in raw:
                    start = raw.find("```") + 3
                    end = raw.find("```", start)
                    if end > start:
                        raw = raw[start:end].strip()
                try:
                    llm_patterns = _json.loads(raw)
                    if isinstance(llm_patterns, dict):
                        recommended_mongodb_patterns = llm_patterns
                except (_json.JSONDecodeError, ValueError):
                    hitl.append({
                        "id": f"hitl-db-mongo-{uuid.uuid4().hex[:8]}",
                        "reason": "LLM returned non-JSON for MongoDB pattern recommendations; using defaults",
                        "severity": "info",
                    })

        if not db_items:
            hitl.append({
                "id": f"hitl-db-mongo-{uuid.uuid4().hex[:8]}",
                "reason": "No DB framework inventory provided; delegation context may be incomplete",
                "severity": "warning",
            })

        db_migration_context = {
            "db_frameworks_detected": db_frameworks_detected,
            "data_access_patterns": data_access_patterns,
            "recommended_mongodb_patterns": recommended_mongodb_patterns,
            "delegation_ready": bool(db_frameworks_detected),
        }

        return {
            "db_migration_context": db_migration_context,
            "delegation_target": "agent_9_10",
            "files_generated": 0,
            "hitl_escalations": hitl,
            "skill_used": "migrate.db.mongodb",
            "timestamp": datetime.utcnow().isoformat(),
        }
