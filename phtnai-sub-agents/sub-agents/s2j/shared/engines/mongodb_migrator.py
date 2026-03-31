"""Config-driven MongoDB migration engine.

Reads mongodb_migrator_config from PHTN-AGENT.json.
Generates MongoDB document schemas, Spring Data repositories, aggregation
pipelines, ETL migration scripts, and index definitions from relational
database analysis (stored-procedure ASTs, business-logic maps, relational
schemas, and relationship graphs).
"""

import json
import logging
import uuid
from datetime import datetime
from typing import Dict, Any, Tuple, List, Optional

from .llm_helper import is_llm_available, llm_json

logger = logging.getLogger(__name__)

_MONGODB_MIGRATOR_SYSTEM_PROMPT = """You are an expert database migration architect specialising in converting relational databases (SQL Server, PostgreSQL) to MongoDB document models. Given relational schema analysis, stored procedure ASTs, business logic maps, and relationship graphs, generate production-quality MongoDB migration artifacts. Follow these rules:
- Design document schemas that leverage MongoDB's flexible document model (embedding vs referencing based on access patterns)
- Generate JSON Schema validation rules for each collection
- Convert stored procedure logic to MongoDB aggregation pipelines using $match, $group, $lookup, $unwind, $project, etc.
- Generate Spring Data MongoDB repository interfaces with custom query methods
- Produce ETL scripts that handle data type conversion, denormalisation, and referential integrity
- Define indexes that support the identified query patterns (single-field, compound, text, TTL, partial)
- Return ONLY valid JSON, no markdown code fences or explanations"""


class MongoDBMigratorEngine:
    """Fully config-driven relational-to-MongoDB migration engine."""

    SKILLS = (
        "generate.document_schemas",
        "generate.repositories",
        "convert.sp_to_aggregation",
        "generate.etl_scripts",
        "generate.indexes",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        mm_cfg = config.get("mongodb_migrator_config", {})

        self.schema_cfg = mm_cfg.get("schema_generation", {})
        self.repo_cfg = mm_cfg.get("repository_generation", {})
        self.aggregation_cfg = mm_cfg.get("aggregation_conversion", {})
        self.etl_cfg = mm_cfg.get("etl_generation", {})
        self.index_cfg = mm_cfg.get("index_generation", {})

        self.target_db_name = mm_cfg.get("target_db_name", "migrated_db")
        self.package_prefix = mm_cfg.get("package_prefix", "com.migrated.mongodb")
        self.source_db_type = mm_cfg.get("source_db_type", "sqlserver")
        self.embedding_threshold = mm_cfg.get("embedding_threshold", 100)
        self.max_document_depth = mm_cfg.get("max_document_depth", 3)

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Route to the correct migration skill and return (result, context)."""
        skill_id = input_data.get("skill")

        if not skill_id:
            skill_id = "generate.document_schemas"

        dispatch = {
            "generate.document_schemas": self._generate_document_schemas,
            "generate.repositories": self._generate_repositories,
            "convert.sp_to_aggregation": self._convert_sp_to_aggregation,
            "generate.etl_scripts": self._generate_etl_scripts,
            "generate.indexes": self._generate_indexes,
        }
        handler = dispatch.get(skill_id, self._generate_document_schemas)
        result = await handler(input_data)

        result["capability"] = "MONGODB_MIGRATION"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "mongodb_migrator_agent")

        updated_context = {
            **context,
            "mongodb_migration": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "collections_generated": len(result.get("mongodb_schemas", {})),
                "success": result.get("success", True),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill implementations
    # ------------------------------------------------------------------

    async def _generate_document_schemas(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate MongoDB document schemas with JSON Schema validation."""
        relational_schema = input_data.get("relational_schema", {})
        relationship_graph = input_data.get("relationship_graph", {})
        embedding_recs = input_data.get("embedding_vs_reference_recommendations", {})
        business_logic_map = input_data.get("business_logic_map", {})

        mongodb_schemas: Dict[str, Any] = {}
        traceability: List[Dict[str, str]] = []
        notes: List[str] = []
        hitl: List[Dict[str, Any]] = []

        tables = relational_schema.get("tables", {})
        for table_name, table_def in tables.items():
            collection_name = self._table_to_collection(table_name)
            columns = table_def.get("columns", [])
            pk = table_def.get("primary_key", "id")

            rec = embedding_recs.get(table_name, {})
            strategy = rec.get("strategy", "reference")
            embed_children = rec.get("embed", [])

            properties: Dict[str, Any] = {}
            required: List[str] = []
            for col in columns:
                col_name = col.get("name", "unknown")
                col_type = col.get("type", "VARCHAR")
                nullable = col.get("nullable", True)
                bson_type = self._sql_type_to_bson(col_type)
                properties[col_name] = {"bsonType": bson_type}
                if col.get("description"):
                    properties[col_name]["description"] = col["description"]
                if not nullable:
                    required.append(col_name)

            for child_table in embed_children:
                child_def = tables.get(child_table, {})
                child_cols = child_def.get("columns", [])
                child_props = {}
                for cc in child_cols:
                    child_props[cc.get("name", "unknown")] = {
                        "bsonType": self._sql_type_to_bson(cc.get("type", "VARCHAR")),
                    }
                properties[self._table_to_collection(child_table)] = {
                    "bsonType": "array",
                    "items": {
                        "bsonType": "object",
                        "properties": child_props,
                    },
                }

            schema = {
                "collection": collection_name,
                "source_table": table_name,
                "strategy": strategy,
                "validator": {
                    "$jsonSchema": {
                        "bsonType": "object",
                        "required": required or ["_id"],
                        "properties": {
                            "_id": {"bsonType": "objectId"},
                            **properties,
                        },
                    },
                },
                "embedded_children": embed_children,
            }
            mongodb_schemas[collection_name] = schema
            traceability.append({
                "source": f"table::{table_name}",
                "target": f"collection::{collection_name}",
                "strategy": strategy,
            })

        if not mongodb_schemas:
            mongodb_schemas, traceability = self._mock_document_schemas()
            notes.append("Mock output generated — no relational schema provided")

        if is_llm_available() and tables:
            llm_result = await self._llm_enhance_schemas(
                mongodb_schemas, relational_schema, relationship_graph,
                embedding_recs, business_logic_map,
            )
            if llm_result:
                mongodb_schemas = llm_result.get("mongodb_schemas", mongodb_schemas)
                notes.append("LLM-enhanced document schemas applied")

        return {
            "success": True,
            "mongodb_schemas": mongodb_schemas,
            "spring_data_repositories": {},
            "aggregation_pipelines": {},
            "service_layer_files": {},
            "etl_migration_scripts": {},
            "mongodb_index_definitions": {},
            "data_validation_tests": self._generate_validation_tests(mongodb_schemas),
            "traceability_entries": traceability,
            "conversion_notes": notes,
            "hitl_escalations": hitl,
            "skill_used": "generate.document_schemas",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_repositories(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate Spring Data MongoDB repository interfaces."""
        mongodb_schemas = input_data.get("mongodb_schemas", {})
        business_logic_map = input_data.get("business_logic_map", {})
        java_source_files = input_data.get("java_source_files", {})

        repositories: Dict[str, str] = {}
        service_files: Dict[str, str] = {}
        notes: List[str] = []
        hitl: List[Dict[str, Any]] = []

        schemas = mongodb_schemas if mongodb_schemas else self._mock_document_schemas()[0]

        for collection_name, schema in schemas.items():
            entity_class = self._collection_to_class(collection_name)
            repo_class = f"{entity_class}Repository"
            service_class = f"{entity_class}Service"

            entity_src = self._render_entity_class(entity_class, schema)
            entity_path = f"src/main/java/{self.package_prefix.replace('.', '/')}/model/{entity_class}.java"
            repositories[entity_path] = entity_src

            repo_src = self._render_repository_interface(
                repo_class, entity_class, schema, business_logic_map,
            )
            repo_path = f"src/main/java/{self.package_prefix.replace('.', '/')}/repository/{repo_class}.java"
            repositories[repo_path] = repo_src

            svc_src = self._render_service_class(
                service_class, repo_class, entity_class, schema,
            )
            svc_path = f"src/main/java/{self.package_prefix.replace('.', '/')}/service/{service_class}.java"
            service_files[svc_path] = svc_src

        if not mongodb_schemas:
            notes.append("Mock repositories generated — no mongodb_schemas provided")

        if is_llm_available() and mongodb_schemas:
            llm_result = await self._llm_enhance_repositories(
                repositories, mongodb_schemas, business_logic_map,
            )
            if llm_result:
                for path, content in llm_result.get("repositories", {}).items():
                    if content and content.strip():
                        repositories[path] = content
                notes.append("LLM-enhanced repository interfaces applied")

        return {
            "success": True,
            "mongodb_schemas": mongodb_schemas,
            "spring_data_repositories": repositories,
            "aggregation_pipelines": {},
            "service_layer_files": service_files,
            "etl_migration_scripts": {},
            "mongodb_index_definitions": {},
            "data_validation_tests": {},
            "traceability_entries": [
                {"source": coll, "target": f"repository::{self._collection_to_class(coll)}Repository"}
                for coll in schemas
            ],
            "conversion_notes": notes,
            "hitl_escalations": hitl,
            "skill_used": "generate.repositories",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _convert_sp_to_aggregation(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Convert stored procedure logic to MongoDB aggregation pipelines."""
        sp_ast = input_data.get("sp_ast", {})
        business_logic_map = input_data.get("business_logic_map", {})
        mongodb_schemas = input_data.get("mongodb_schemas", {})

        pipelines: Dict[str, Any] = {}
        notes: List[str] = []
        hitl: List[Dict[str, Any]] = []

        procedures = sp_ast.get("procedures", {})
        for sp_name, sp_def in procedures.items():
            body = sp_def.get("body", "")
            params = sp_def.get("parameters", [])
            tables_used = sp_def.get("tables_referenced", [])

            target_collection = None
            for t in tables_used:
                coll = self._table_to_collection(t)
                if coll in mongodb_schemas:
                    target_collection = coll
                    break
            if not target_collection and tables_used:
                target_collection = self._table_to_collection(tables_used[0])

            pipeline_stages = self._sp_to_pipeline_stages(sp_def)

            pipelines[sp_name] = {
                "source_procedure": sp_name,
                "target_collection": target_collection or "unknown",
                "parameters": params,
                "pipeline": pipeline_stages,
                "tables_referenced": tables_used,
                "complexity": sp_def.get("complexity", "medium"),
            }

        if not pipelines:
            pipelines = self._mock_aggregation_pipelines()
            notes.append("Mock aggregation pipelines generated — no sp_ast provided")

        if is_llm_available() and procedures:
            llm_result = await self._llm_enhance_pipelines(
                pipelines, sp_ast, mongodb_schemas, business_logic_map,
            )
            if llm_result:
                for sp_name, enhanced in llm_result.get("pipelines", {}).items():
                    if enhanced and isinstance(enhanced, dict):
                        if sp_name in pipelines:
                            pipelines[sp_name]["pipeline"] = enhanced.get(
                                "pipeline", pipelines[sp_name]["pipeline"],
                            )
                notes.append("LLM-enhanced aggregation pipelines applied")

        complex_sps = [
            name for name, p in pipelines.items()
            if p.get("complexity") == "high"
        ]
        if complex_sps:
            hitl.append({
                "id": f"hitl-agg-{uuid.uuid4().hex[:8]}",
                "type": "complex_aggregation_review",
                "procedures": complex_sps,
                "severity": "high",
                "note": "High-complexity stored procedures require manual review of aggregation pipeline correctness",
            })

        return {
            "success": True,
            "mongodb_schemas": mongodb_schemas,
            "spring_data_repositories": {},
            "aggregation_pipelines": pipelines,
            "service_layer_files": {},
            "etl_migration_scripts": {},
            "mongodb_index_definitions": {},
            "data_validation_tests": {},
            "traceability_entries": [
                {"source": f"sp::{name}", "target": f"pipeline::{name}"}
                for name in pipelines
            ],
            "conversion_notes": notes,
            "hitl_escalations": hitl,
            "skill_used": "convert.sp_to_aggregation",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_etl_scripts(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate ETL migration scripts (SQL Server/PostgreSQL to MongoDB)."""
        relational_schema = input_data.get("relational_schema", {})
        mongodb_schemas = input_data.get("mongodb_schemas", {})
        relationship_graph = input_data.get("relationship_graph", {})
        embedding_recs = input_data.get("embedding_vs_reference_recommendations", {})

        etl_scripts: Dict[str, str] = {}
        notes: List[str] = []
        hitl: List[Dict[str, Any]] = []

        tables = relational_schema.get("tables", {})
        schemas = mongodb_schemas if mongodb_schemas else self._mock_document_schemas()[0]

        for collection_name, schema in schemas.items():
            source_table = schema.get("source_table", collection_name)
            strategy = schema.get("strategy", "reference")
            embedded_children = schema.get("embedded_children", [])

            script = self._render_etl_script(
                source_table, collection_name, strategy,
                embedded_children, tables,
            )
            script_path = f"etl/migrate_{source_table.lower()}_to_{collection_name}.py"
            etl_scripts[script_path] = script

        master_script = self._render_master_etl_script(etl_scripts, schemas)
        etl_scripts["etl/run_migration.py"] = master_script

        if not tables:
            notes.append("Mock ETL scripts generated — no relational schema provided")

        if is_llm_available() and tables:
            llm_result = await self._llm_enhance_etl(
                etl_scripts, relational_schema, mongodb_schemas, embedding_recs,
            )
            if llm_result:
                for path, content in llm_result.get("etl_scripts", {}).items():
                    if content and content.strip():
                        etl_scripts[path] = content
                notes.append("LLM-enhanced ETL scripts applied")

        return {
            "success": True,
            "mongodb_schemas": mongodb_schemas,
            "spring_data_repositories": {},
            "aggregation_pipelines": {},
            "service_layer_files": {},
            "etl_migration_scripts": etl_scripts,
            "mongodb_index_definitions": {},
            "data_validation_tests": {},
            "traceability_entries": [
                {"source": s.get("source_table", "?"), "target": f"etl::{coll}"}
                for coll, s in schemas.items()
            ],
            "conversion_notes": notes,
            "hitl_escalations": hitl,
            "skill_used": "generate.etl_scripts",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _generate_indexes(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Generate MongoDB index definitions."""
        mongodb_schemas = input_data.get("mongodb_schemas", {})
        sp_ast = input_data.get("sp_ast", {})
        business_logic_map = input_data.get("business_logic_map", {})
        relational_schema = input_data.get("relational_schema", {})

        index_definitions: Dict[str, List[Dict[str, Any]]] = {}
        notes: List[str] = []
        hitl: List[Dict[str, Any]] = []

        schemas = mongodb_schemas if mongodb_schemas else self._mock_document_schemas()[0]
        tables = relational_schema.get("tables", {})

        for collection_name, schema in schemas.items():
            indexes: List[Dict[str, Any]] = []
            source_table = schema.get("source_table", collection_name)
            table_def = tables.get(source_table, {})

            existing_indexes = table_def.get("indexes", [])
            for idx in existing_indexes:
                idx_columns = idx.get("columns", [])
                idx_unique = idx.get("unique", False)
                if idx_columns:
                    keys = {col: 1 for col in idx_columns}
                    indexes.append({
                        "name": f"idx_{'_'.join(idx_columns)}",
                        "keys": keys,
                        "unique": idx_unique,
                        "source_index": idx.get("name", ""),
                    })

            fk_fields = table_def.get("foreign_keys", [])
            for fk in fk_fields:
                fk_col = fk.get("column", "")
                if fk_col and not any(
                    fk_col in idx.get("keys", {}) for idx in indexes
                ):
                    indexes.append({
                        "name": f"idx_{fk_col}",
                        "keys": {fk_col: 1},
                        "unique": False,
                        "source_index": f"fk_{fk_col}",
                    })

            if not indexes:
                indexes = self._default_indexes_for_collection(collection_name, schema)

            index_definitions[collection_name] = indexes

        if not tables:
            notes.append("Mock index definitions generated — no relational schema provided")

        if is_llm_available() and tables:
            llm_result = await self._llm_enhance_indexes(
                index_definitions, mongodb_schemas, sp_ast, business_logic_map,
            )
            if llm_result:
                for coll, idxs in llm_result.get("indexes", {}).items():
                    if idxs and isinstance(idxs, list):
                        index_definitions[coll] = idxs
                notes.append("LLM-enhanced index definitions applied")

        return {
            "success": True,
            "mongodb_schemas": mongodb_schemas,
            "spring_data_repositories": {},
            "aggregation_pipelines": {},
            "service_layer_files": {},
            "etl_migration_scripts": {},
            "mongodb_index_definitions": index_definitions,
            "data_validation_tests": {},
            "traceability_entries": [
                {"source": coll, "target": f"indexes::{coll}", "count": len(idxs)}
                for coll, idxs in index_definitions.items()
            ],
            "conversion_notes": notes,
            "hitl_escalations": hitl,
            "skill_used": "generate.indexes",
            "timestamp": datetime.utcnow().isoformat(),
        }

    # ------------------------------------------------------------------
    # LLM enhancement helpers
    # ------------------------------------------------------------------

    async def _llm_enhance_schemas(
        self,
        schemas: Dict[str, Any],
        relational_schema: Dict[str, Any],
        relationship_graph: Dict[str, Any],
        embedding_recs: Dict[str, Any],
        business_logic_map: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        user_prompt = (
            "Analyse the following relational schema and generate optimised MongoDB document schemas.\n\n"
            f"Relational schema:\n{json.dumps(relational_schema, indent=2, default=str)}\n\n"
            f"Relationship graph:\n{json.dumps(relationship_graph, indent=2, default=str)}\n\n"
            f"Embedding vs reference recommendations:\n{json.dumps(embedding_recs, indent=2, default=str)}\n\n"
            f"Business logic map:\n{json.dumps(business_logic_map, indent=2, default=str)}\n\n"
            f"Current rule-based schemas:\n{json.dumps(schemas, indent=2, default=str)}\n\n"
            "Return JSON with 'mongodb_schemas' key containing improved schemas with "
            "JSON Schema validators, embedding decisions, and denormalisation notes."
        )
        return await llm_json(_MONGODB_MIGRATOR_SYSTEM_PROMPT, user_prompt, max_tokens=8192)

    async def _llm_enhance_repositories(
        self,
        repositories: Dict[str, str],
        mongodb_schemas: Dict[str, Any],
        business_logic_map: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        user_prompt = (
            "Generate Spring Data MongoDB repository interfaces for these collections.\n\n"
            f"MongoDB schemas:\n{json.dumps(mongodb_schemas, indent=2, default=str)}\n\n"
            f"Business logic map:\n{json.dumps(business_logic_map, indent=2, default=str)}\n\n"
            f"Current template repositories:\n{json.dumps(list(repositories.keys()), indent=2)}\n\n"
            "Return JSON with 'repositories' key mapping file paths to Java source code strings. "
            "Include custom query methods, aggregation annotations, and proper Spring Data MongoDB annotations."
        )
        return await llm_json(_MONGODB_MIGRATOR_SYSTEM_PROMPT, user_prompt, max_tokens=8192)

    async def _llm_enhance_pipelines(
        self,
        pipelines: Dict[str, Any],
        sp_ast: Dict[str, Any],
        mongodb_schemas: Dict[str, Any],
        business_logic_map: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        user_prompt = (
            "Convert these stored procedures to MongoDB aggregation pipelines.\n\n"
            f"Stored procedure ASTs:\n{json.dumps(sp_ast, indent=2, default=str)}\n\n"
            f"MongoDB schemas:\n{json.dumps(mongodb_schemas, indent=2, default=str)}\n\n"
            f"Business logic map:\n{json.dumps(business_logic_map, indent=2, default=str)}\n\n"
            f"Current rule-based pipelines:\n{json.dumps(pipelines, indent=2, default=str)}\n\n"
            "Return JSON with 'pipelines' key mapping procedure names to objects with "
            "'pipeline' (array of aggregation stages) and 'notes' fields."
        )
        return await llm_json(_MONGODB_MIGRATOR_SYSTEM_PROMPT, user_prompt, max_tokens=8192)

    async def _llm_enhance_etl(
        self,
        etl_scripts: Dict[str, str],
        relational_schema: Dict[str, Any],
        mongodb_schemas: Dict[str, Any],
        embedding_recs: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        user_prompt = (
            "Generate production-quality ETL migration scripts.\n\n"
            f"Relational schema:\n{json.dumps(relational_schema, indent=2, default=str)}\n\n"
            f"MongoDB schemas:\n{json.dumps(mongodb_schemas, indent=2, default=str)}\n\n"
            f"Embedding recommendations:\n{json.dumps(embedding_recs, indent=2, default=str)}\n\n"
            f"Current template scripts:\n{json.dumps(list(etl_scripts.keys()), indent=2)}\n\n"
            "Return JSON with 'etl_scripts' key mapping file paths to Python script content strings. "
            "Scripts should use pymongo and handle batching, error recovery, and data validation."
        )
        return await llm_json(_MONGODB_MIGRATOR_SYSTEM_PROMPT, user_prompt, max_tokens=8192)

    async def _llm_enhance_indexes(
        self,
        index_definitions: Dict[str, List[Dict[str, Any]]],
        mongodb_schemas: Dict[str, Any],
        sp_ast: Dict[str, Any],
        business_logic_map: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        user_prompt = (
            "Optimise MongoDB index definitions for these collections.\n\n"
            f"MongoDB schemas:\n{json.dumps(mongodb_schemas, indent=2, default=str)}\n\n"
            f"Stored procedure ASTs (query patterns):\n{json.dumps(sp_ast, indent=2, default=str)}\n\n"
            f"Business logic map:\n{json.dumps(business_logic_map, indent=2, default=str)}\n\n"
            f"Current index definitions:\n{json.dumps(index_definitions, indent=2, default=str)}\n\n"
            "Return JSON with 'indexes' key mapping collection names to arrays of index definitions. "
            "Each index should have 'name', 'keys', 'unique', and optional 'partialFilterExpression' or 'expireAfterSeconds'."
        )
        return await llm_json(_MONGODB_MIGRATOR_SYSTEM_PROMPT, user_prompt, max_tokens=4096)

    # ------------------------------------------------------------------
    # Rendering helpers
    # ------------------------------------------------------------------

    def _render_entity_class(self, class_name: str, schema: Dict[str, Any]) -> str:
        validator = schema.get("validator", {})
        json_schema = validator.get("$jsonSchema", {})
        properties = json_schema.get("properties", {})

        fields = ""
        getters_setters = ""
        for prop_name, prop_def in properties.items():
            if prop_name == "_id":
                continue
            bson_type = prop_def.get("bsonType", "string")
            java_type = self._bson_to_java_type(bson_type)
            fields += f"    private {java_type} {prop_name};\n"

            cap = prop_name[0].upper() + prop_name[1:]
            getters_setters += (
                f"    public {java_type} get{cap}() {{ return this.{prop_name}; }}\n"
                f"    public void set{cap}({java_type} {prop_name}) {{ this.{prop_name} = {prop_name}; }}\n\n"
            )

        collection_name = schema.get("collection", class_name.lower() + "s")
        return (
            f"package {self.package_prefix}.model;\n\n"
            f"import org.springframework.data.annotation.Id;\n"
            f"import org.springframework.data.mongodb.core.mapping.Document;\n"
            f"import java.util.*;\n\n"
            f"@Document(collection = \"{collection_name}\")\n"
            f"public class {class_name} {{\n\n"
            f"    @Id\n"
            f"    private String id;\n\n"
            f"{fields}\n"
            f"    public String getId() {{ return this.id; }}\n"
            f"    public void setId(String id) {{ this.id = id; }}\n\n"
            f"{getters_setters}"
            f"}}\n"
        )

    def _render_repository_interface(
        self, repo_class: str, entity_class: str,
        schema: Dict[str, Any], business_logic_map: Dict[str, Any],
    ) -> str:
        validator = schema.get("validator", {})
        json_schema = validator.get("$jsonSchema", {})
        properties = json_schema.get("properties", {})

        custom_queries = ""
        for prop_name, prop_def in properties.items():
            if prop_name == "_id":
                continue
            bson_type = prop_def.get("bsonType", "string")
            java_type = self._bson_to_java_type(bson_type)
            cap = prop_name[0].upper() + prop_name[1:]
            if bson_type == "string":
                custom_queries += f"    List<{entity_class}> findBy{cap}(String {prop_name});\n\n"
            elif bson_type in ("int", "long", "double", "decimal"):
                custom_queries += (
                    f"    List<{entity_class}> findBy{cap}GreaterThan({java_type} {prop_name});\n\n"
                )
            elif bson_type == "bool":
                custom_queries += f"    List<{entity_class}> findBy{cap}(boolean {prop_name});\n\n"

        return (
            f"package {self.package_prefix}.repository;\n\n"
            f"import {self.package_prefix}.model.{entity_class};\n"
            f"import org.springframework.data.mongodb.repository.MongoRepository;\n"
            f"import org.springframework.data.mongodb.repository.Query;\n"
            f"import java.util.List;\n"
            f"import java.util.Optional;\n\n"
            f"public interface {repo_class} extends MongoRepository<{entity_class}, String> {{\n\n"
            f"{custom_queries}"
            f"}}\n"
        )

    def _render_service_class(
        self, service_class: str, repo_class: str,
        entity_class: str, schema: Dict[str, Any],
    ) -> str:
        repo_field = repo_class[0].lower() + repo_class[1:]
        return (
            f"package {self.package_prefix}.service;\n\n"
            f"import {self.package_prefix}.model.{entity_class};\n"
            f"import {self.package_prefix}.repository.{repo_class};\n"
            f"import org.springframework.stereotype.Service;\n"
            f"import java.util.List;\n"
            f"import java.util.Optional;\n\n"
            f"@Service\n"
            f"public class {service_class} {{\n\n"
            f"    private final {repo_class} {repo_field};\n\n"
            f"    public {service_class}({repo_class} {repo_field}) {{\n"
            f"        this.{repo_field} = {repo_field};\n"
            f"    }}\n\n"
            f"    public List<{entity_class}> findAll() {{\n"
            f"        return {repo_field}.findAll();\n"
            f"    }}\n\n"
            f"    public Optional<{entity_class}> findById(String id) {{\n"
            f"        return {repo_field}.findById(id);\n"
            f"    }}\n\n"
            f"    public {entity_class} save({entity_class} entity) {{\n"
            f"        return {repo_field}.save(entity);\n"
            f"    }}\n\n"
            f"    public void deleteById(String id) {{\n"
            f"        {repo_field}.deleteById(id);\n"
            f"    }}\n"
            f"}}\n"
        )

    def _render_etl_script(
        self, source_table: str, collection_name: str,
        strategy: str, embedded_children: List[str],
        tables: Dict[str, Any],
    ) -> str:
        db_type = self.source_db_type
        conn_module = "pyodbc" if db_type == "sqlserver" else "psycopg2"
        conn_str_example = (
            "DRIVER={ODBC Driver 17 for SQL Server};SERVER=localhost;DATABASE=source_db;UID=sa;PWD=password"
            if db_type == "sqlserver"
            else "host=localhost dbname=source_db user=postgres password=password"
        )

        embed_logic = ""
        if embedded_children:
            for child in embedded_children:
                child_coll = self._table_to_collection(child)
                embed_logic += (
                    f"\n"
                    f"    # Embed {child} documents\n"
                    f"    child_cursor.execute('SELECT * FROM {child} WHERE parent_id = ?', (row['id'],))\n"
                    f"    doc['{child_coll}'] = [dict(zip(child_cols, r)) for r in child_cursor.fetchall()]\n"
                )

        return (
            f'"""ETL script: {source_table} -> {collection_name}\n'
            f"\n"
            f"Migrates data from {db_type} table '{source_table}' to MongoDB collection '{collection_name}'.\n"
            f'Strategy: {strategy}\n"""\n\n'
            f"import logging\n"
            f"import {conn_module}\n"
            f"from pymongo import MongoClient, InsertOne\n"
            f"from pymongo.errors import BulkWriteError\n\n"
            f"logger = logging.getLogger(__name__)\n\n"
            f"BATCH_SIZE = 1000\n"
            f"SOURCE_CONN_STR = '{conn_str_example}'\n"
            f"MONGO_URI = 'mongodb://localhost:27017'\n"
            f"MONGO_DB = '{self.target_db_name}'\n\n\n"
            f"def migrate_{source_table.lower()}_to_{collection_name}():\n"
            f"    source_conn = {conn_module}.connect(SOURCE_CONN_STR)\n"
            f"    cursor = source_conn.cursor()\n"
            f"    {'child_cursor = source_conn.cursor()' if embedded_children else ''}\n\n"
            f"    mongo_client = MongoClient(MONGO_URI)\n"
            f"    collection = mongo_client[MONGO_DB]['{collection_name}']\n\n"
            f"    cursor.execute('SELECT * FROM {source_table}')\n"
            f"    columns = [desc[0] for desc in cursor.description]\n"
            f"    {'child_cols = None' if embedded_children else ''}\n\n"
            f"    batch = []\n"
            f"    total = 0\n"
            f"    errors = 0\n\n"
            f"    for row_tuple in cursor:\n"
            f"        row = dict(zip(columns, row_tuple))\n"
            f"        doc = {{k: v for k, v in row.items()}}\n"
            f"{embed_logic}\n"
            f"        batch.append(InsertOne(doc))\n"
            f"        if len(batch) >= BATCH_SIZE:\n"
            f"            try:\n"
            f"                collection.bulk_write(batch, ordered=False)\n"
            f"                total += len(batch)\n"
            f"            except BulkWriteError as bwe:\n"
            f"                errors += len(bwe.details.get('writeErrors', []))\n"
            f"                total += bwe.details.get('nInserted', 0)\n"
            f"                logger.warning('Bulk write errors: %s', bwe.details)\n"
            f"            batch = []\n\n"
            f"    if batch:\n"
            f"        try:\n"
            f"            collection.bulk_write(batch, ordered=False)\n"
            f"            total += len(batch)\n"
            f"        except BulkWriteError as bwe:\n"
            f"            errors += len(bwe.details.get('writeErrors', []))\n"
            f"            total += bwe.details.get('nInserted', 0)\n"
            f"            logger.warning('Bulk write errors: %s', bwe.details)\n\n"
            f"    cursor.close()\n"
            f"    source_conn.close()\n"
            f"    mongo_client.close()\n\n"
            f"    logger.info('Migrated %d rows to %s (%d errors)', total, '{collection_name}', errors)\n"
            f"    return {{'total': total, 'errors': errors, 'collection': '{collection_name}'}}\n\n\n"
            f"if __name__ == '__main__':\n"
            f"    logging.basicConfig(level=logging.INFO)\n"
            f"    migrate_{source_table.lower()}_to_{collection_name}()\n"
        )

    def _render_master_etl_script(
        self, etl_scripts: Dict[str, str], schemas: Dict[str, Any],
    ) -> str:
        imports = ""
        calls = ""
        for collection_name, schema in schemas.items():
            source_table = schema.get("source_table", collection_name)
            func_name = f"migrate_{source_table.lower()}_to_{collection_name}"
            module_name = f"migrate_{source_table.lower()}_to_{collection_name}"
            imports += f"from {module_name} import {func_name}\n"
            calls += (
                f"    logger.info('Starting migration: {source_table} -> {collection_name}')\n"
                f"    results.append({func_name}())\n"
            )

        return (
            f'"""Master ETL migration runner.\n\n'
            f"Executes all collection migrations in dependency order.\n"
            f'"""\n\n'
            f"import logging\n"
            f"import sys\n\n"
            f"{imports}\n"
            f"logger = logging.getLogger(__name__)\n\n\n"
            f"def run_full_migration():\n"
            f"    results = []\n"
            f"{calls}\n"
            f"    total_rows = sum(r.get('total', 0) for r in results)\n"
            f"    total_errors = sum(r.get('errors', 0) for r in results)\n"
            f"    logger.info('Migration complete: %d rows, %d errors', total_rows, total_errors)\n"
            f"    return results\n\n\n"
            f"if __name__ == '__main__':\n"
            f"    logging.basicConfig(level=logging.INFO)\n"
            f"    results = run_full_migration()\n"
            f"    if any(r.get('errors', 0) > 0 for r in results):\n"
            f"        sys.exit(1)\n"
        )

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _table_to_collection(table_name: str) -> str:
        name = table_name.lower().replace(" ", "_")
        if not name.endswith("s"):
            name += "s"
        return name

    @staticmethod
    def _collection_to_class(collection_name: str) -> str:
        parts = collection_name.rstrip("s").split("_")
        return "".join(p.capitalize() for p in parts)

    @staticmethod
    def _sql_type_to_bson(sql_type: str) -> str:
        sql_upper = sql_type.upper().split("(")[0].strip()
        mapping = {
            "INT": "int",
            "INTEGER": "int",
            "SMALLINT": "int",
            "TINYINT": "int",
            "BIGINT": "long",
            "FLOAT": "double",
            "REAL": "double",
            "DOUBLE": "double",
            "NUMERIC": "decimal",
            "DECIMAL": "decimal",
            "MONEY": "decimal",
            "SMALLMONEY": "decimal",
            "BIT": "bool",
            "BOOLEAN": "bool",
            "VARCHAR": "string",
            "NVARCHAR": "string",
            "CHAR": "string",
            "NCHAR": "string",
            "TEXT": "string",
            "NTEXT": "string",
            "DATE": "date",
            "DATETIME": "date",
            "DATETIME2": "date",
            "TIMESTAMP": "date",
            "TIMESTAMPTZ": "date",
            "TIME": "string",
            "UNIQUEIDENTIFIER": "string",
            "UUID": "string",
            "BINARY": "binData",
            "VARBINARY": "binData",
            "IMAGE": "binData",
            "XML": "string",
            "JSON": "object",
            "JSONB": "object",
        }
        return mapping.get(sql_upper, "string")

    @staticmethod
    def _bson_to_java_type(bson_type: str) -> str:
        mapping = {
            "string": "String",
            "int": "int",
            "long": "long",
            "double": "double",
            "decimal": "java.math.BigDecimal",
            "bool": "boolean",
            "date": "java.util.Date",
            "objectId": "String",
            "binData": "byte[]",
            "object": "java.util.Map<String, Object>",
            "array": "java.util.List<Object>",
        }
        return mapping.get(bson_type, "Object")

    def _sp_to_pipeline_stages(self, sp_def: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Convert a stored procedure definition to a list of aggregation stages."""
        stages: List[Dict[str, Any]] = []
        body = sp_def.get("body", "").upper()
        params = sp_def.get("parameters", [])
        tables = sp_def.get("tables_referenced", [])

        if "WHERE" in body or params:
            match_fields = {}
            for p in params:
                p_name = p.get("name", "param") if isinstance(p, dict) else str(p)
                match_fields[p_name.lstrip("@")] = f"${{param_{p_name.lstrip('@')}}}"
            stages.append({"$match": match_fields if match_fields else {"status": "active"}})

        if "JOIN" in body and len(tables) > 1:
            for t in tables[1:]:
                stages.append({
                    "$lookup": {
                        "from": self._table_to_collection(t),
                        "localField": f"{t.lower()}_id",
                        "foreignField": "_id",
                        "as": self._table_to_collection(t),
                    },
                })
                stages.append({"$unwind": f"${self._table_to_collection(t)}"})

        if "GROUP BY" in body or "SUM(" in body or "COUNT(" in body or "AVG(" in body:
            group_stage: Dict[str, Any] = {"_id": "$group_field"}
            if "SUM(" in body:
                group_stage["total"] = {"$sum": "$amount"}
            if "COUNT(" in body:
                group_stage["count"] = {"$sum": 1}
            if "AVG(" in body:
                group_stage["average"] = {"$avg": "$value"}
            stages.append({"$group": group_stage})

        if "ORDER BY" in body:
            stages.append({"$sort": {"_id": 1}})

        if "TOP " in body or "LIMIT " in body:
            stages.append({"$limit": 100})

        if not stages:
            stages.append({"$match": {}})
            stages.append({"$project": {"_id": 0}})

        return stages

    def _default_indexes_for_collection(
        self, collection_name: str, schema: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        indexes: List[Dict[str, Any]] = []
        validator = schema.get("validator", {})
        json_schema = validator.get("$jsonSchema", {})
        properties = json_schema.get("properties", {})

        for prop_name, prop_def in properties.items():
            if prop_name == "_id":
                continue
            if prop_name.endswith("_id") or prop_name == "email" or prop_name == "code":
                indexes.append({
                    "name": f"idx_{prop_name}",
                    "keys": {prop_name: 1},
                    "unique": prop_name == "email" or prop_name == "code",
                })
            elif prop_name in ("status", "type", "category"):
                indexes.append({
                    "name": f"idx_{prop_name}",
                    "keys": {prop_name: 1},
                    "unique": False,
                })
            elif prop_name in ("created_at", "updated_at"):
                indexes.append({
                    "name": f"idx_{prop_name}",
                    "keys": {prop_name: -1},
                    "unique": False,
                })

        if not indexes:
            indexes.append({
                "name": f"idx_{collection_name}_created",
                "keys": {"created_at": -1},
                "unique": False,
            })

        return indexes

    def _generate_validation_tests(
        self, mongodb_schemas: Dict[str, Any],
    ) -> Dict[str, str]:
        tests: Dict[str, str] = {}
        for collection_name, schema in mongodb_schemas.items():
            validator = schema.get("validator", {})
            json_schema = validator.get("$jsonSchema", {})
            required = json_schema.get("required", [])

            test_name = f"test_validate_{collection_name}"
            test_src = (
                f"def {test_name}(db):\n"
                f"    collection = db['{collection_name}']\n"
                f"    # Verify collection exists\n"
                f"    assert '{collection_name}' in db.list_collection_names()\n\n"
                f"    # Verify required fields on sample documents\n"
                f"    sample = collection.find_one()\n"
                f"    if sample:\n"
            )
            for field in required:
                if field != "_id":
                    test_src += f"        assert '{field}' in sample, 'Missing required field: {field}'\n"
            test_src += (
                f"\n"
                f"    # Verify document count\n"
                f"    count = collection.count_documents({{}})\n"
                f"    assert count > 0, 'Collection {collection_name} is empty after migration'\n"
            )
            tests[test_name] = test_src

        return tests

    # ------------------------------------------------------------------
    # Mock / fallback data
    # ------------------------------------------------------------------

    def _mock_document_schemas(self) -> Tuple[Dict[str, Any], List[Dict[str, str]]]:
        schemas = {
            "customers": {
                "collection": "customers",
                "source_table": "Customer",
                "strategy": "reference",
                "validator": {
                    "$jsonSchema": {
                        "bsonType": "object",
                        "required": ["_id", "name", "email"],
                        "properties": {
                            "_id": {"bsonType": "objectId"},
                            "name": {"bsonType": "string"},
                            "email": {"bsonType": "string"},
                            "phone": {"bsonType": "string"},
                            "created_at": {"bsonType": "date"},
                        },
                    },
                },
                "embedded_children": [],
            },
            "orders": {
                "collection": "orders",
                "source_table": "Order",
                "strategy": "embed",
                "validator": {
                    "$jsonSchema": {
                        "bsonType": "object",
                        "required": ["_id", "customer_id", "order_date"],
                        "properties": {
                            "_id": {"bsonType": "objectId"},
                            "customer_id": {"bsonType": "string"},
                            "order_date": {"bsonType": "date"},
                            "total_amount": {"bsonType": "decimal"},
                            "status": {"bsonType": "string"},
                            "order_items": {
                                "bsonType": "array",
                                "items": {
                                    "bsonType": "object",
                                    "properties": {
                                        "product_id": {"bsonType": "string"},
                                        "quantity": {"bsonType": "int"},
                                        "unit_price": {"bsonType": "decimal"},
                                    },
                                },
                            },
                        },
                    },
                },
                "embedded_children": ["OrderItem"],
            },
            "products": {
                "collection": "products",
                "source_table": "Product",
                "strategy": "reference",
                "validator": {
                    "$jsonSchema": {
                        "bsonType": "object",
                        "required": ["_id", "name", "price"],
                        "properties": {
                            "_id": {"bsonType": "objectId"},
                            "name": {"bsonType": "string"},
                            "description": {"bsonType": "string"},
                            "price": {"bsonType": "decimal"},
                            "category": {"bsonType": "string"},
                            "stock_quantity": {"bsonType": "int"},
                        },
                    },
                },
                "embedded_children": [],
            },
        }
        traceability = [
            {"source": "table::Customer", "target": "collection::customers", "strategy": "reference"},
            {"source": "table::Order", "target": "collection::orders", "strategy": "embed"},
            {"source": "table::Product", "target": "collection::products", "strategy": "reference"},
        ]
        return schemas, traceability

    def _mock_aggregation_pipelines(self) -> Dict[str, Any]:
        return {
            "sp_GetCustomerOrders": {
                "source_procedure": "sp_GetCustomerOrders",
                "target_collection": "orders",
                "parameters": [{"name": "@CustomerId", "type": "INT"}],
                "pipeline": [
                    {"$match": {"customer_id": "${param_CustomerId}"}},
                    {"$lookup": {
                        "from": "customers",
                        "localField": "customer_id",
                        "foreignField": "_id",
                        "as": "customer",
                    }},
                    {"$unwind": "$customer"},
                    {"$sort": {"order_date": -1}},
                ],
                "tables_referenced": ["Order", "Customer"],
                "complexity": "low",
            },
            "sp_GetSalesSummary": {
                "source_procedure": "sp_GetSalesSummary",
                "target_collection": "orders",
                "parameters": [
                    {"name": "@StartDate", "type": "DATETIME"},
                    {"name": "@EndDate", "type": "DATETIME"},
                ],
                "pipeline": [
                    {"$match": {
                        "order_date": {
                            "$gte": "${param_StartDate}",
                            "$lte": "${param_EndDate}",
                        },
                    }},
                    {"$group": {
                        "_id": {"$dateToString": {"format": "%Y-%m", "date": "$order_date"}},
                        "total_sales": {"$sum": "$total_amount"},
                        "order_count": {"$sum": 1},
                        "avg_order_value": {"$avg": "$total_amount"},
                    }},
                    {"$sort": {"_id": 1}},
                ],
                "tables_referenced": ["Order"],
                "complexity": "medium",
            },
        }
