"""Config-driven SQL/SP analysis engine.

Reads sql_analysis_config from PHTN-AGENT.json.
Parses T-SQL and PostgreSQL stored procedures into AST, extracts business
logic, maps table relationships, and analyzes index usage patterns for
MongoDB migration planning.
"""

import re
import uuid
import logging
from datetime import datetime
from typing import Dict, Any, Tuple, List, Optional

from .llm_helper import is_llm_available, llm_json

logger = logging.getLogger(__name__)

_LLM_SYSTEM_PROMPT = """You are an expert SQL database architect specializing in migrating relational databases (SQL Server / PostgreSQL) to MongoDB. Analyze the provided SQL stored procedures and schema definitions and return a JSON object with:
- business_logic: list of {sp_name, purpose, complexity, data_access_patterns, side_effects}
- embedding_vs_reference: list of {parent_table, child_table, recommendation, reasoning, access_pattern}
- index_recommendations: list of {collection, fields, type, reasoning}
- data_volume_estimates: dict mapping table name to {estimated_rows, growth_rate, hot_data_pct}
- hitl_recommendations: list of {area, reason, severity}
"""

# Regex patterns for SQL parsing
_RE_CREATE_PROC = re.compile(
    r"CREATE\s+(?:OR\s+REPLACE\s+)?(?:PROC(?:EDURE)?)\s+"
    r"(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)",
    re.IGNORECASE,
)
_RE_PROC_PARAM = re.compile(
    r"@(\w+)\s+([\w()]+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)"
    r"(?:\s*=\s*[^,)]+)?(?:\s+(?:OUT(?:PUT)?))?",
    re.IGNORECASE,
)
_RE_CREATE_TABLE = re.compile(
    r"CREATE\s+TABLE\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)\s*\(",
    re.IGNORECASE,
)
_RE_COLUMN_DEF = re.compile(
    r"(?:\[?(\w+)\]?)\s+([\w()]+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)"
    r"(?:\s+(?:NOT\s+)?NULL)?(?:\s+(?:PRIMARY\s+KEY|UNIQUE|DEFAULT\s+[^,)]+))?",
    re.IGNORECASE,
)
_RE_CREATE_INDEX = re.compile(
    r"CREATE\s+(?:(UNIQUE|CLUSTERED|NONCLUSTERED)\s+)?INDEX\s+\[?(\w+)\]?\s+"
    r"ON\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)\s*\(([^)]+)\)",
    re.IGNORECASE,
)
_RE_FK_CONSTRAINT = re.compile(
    r"FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+"
    r"(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)\s*\(([^)]+)\)",
    re.IGNORECASE,
)
_RE_ALTER_ADD_FK = re.compile(
    r"ALTER\s+TABLE\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)\s+"
    r"ADD\s+(?:CONSTRAINT\s+\[?\w+\]?\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+"
    r"REFERENCES\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)\s*\(([^)]+)\)",
    re.IGNORECASE,
)


class SQLAnalyzerEngine:
    """Fully config-driven SQL/SP analysis engine for MongoDB migration."""

    SKILLS = (
        "parse.stored_procedures",
        "parse.schemas",
        "extract.business_logic",
        "map.relationships",
        "analyze.indexes",
    )

    def __init__(self, config: Dict[str, Any]):
        self.config = config
        sa_cfg = config.get("sql_analysis_config", {})

        self.sp_cfg = sa_cfg.get("stored_procedures", {})
        self.schema_cfg = sa_cfg.get("schema_parsing", {})
        self.logic_cfg = sa_cfg.get("business_logic", {})
        self.relationship_cfg = sa_cfg.get("relationships", {})
        self.index_cfg = sa_cfg.get("index_analysis", {})

        self.supported_dialects: List[str] = sa_cfg.get("dialects", [
            "tsql", "postgresql",
        ])
        self.max_sp_size: int = sa_cfg.get("max_sp_size_bytes", 500_000)
        self.cardinality_defaults: Dict[str, str] = sa_cfg.get("cardinality_defaults", {
            "one_to_one": "EMBED",
            "one_to_many_small": "EMBED",
            "one_to_many_large": "REFERENCE",
            "many_to_many": "REFERENCE",
        })

    async def execute(
        self, input_data: Dict[str, Any], context: Dict[str, Any],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Route to the correct analysis skill and return (result, context)."""
        skill_id = input_data.get("skill")

        if not skill_id:
            skill_id = "parse.stored_procedures"

        dispatch = {
            "parse.stored_procedures": self._parse_stored_procedures,
            "parse.schemas": self._parse_schemas,
            "extract.business_logic": self._extract_business_logic,
            "map.relationships": self._map_relationships,
            "analyze.indexes": self._analyze_indexes,
        }
        handler = dispatch.get(skill_id, self._parse_stored_procedures)
        result = await handler(input_data)

        result["capability"] = "SQL_ANALYSIS"
        result["skill_executed"] = skill_id
        result["status"] = "success"
        result["agent"] = self.config.get("agent_id", "sql_analyzer_agent")

        updated_context = {
            **context,
            "sql_analysis": {
                "executed_at": datetime.utcnow().isoformat(),
                "skill": skill_id,
                "source_count": len(input_data.get("sql_sources", [])),
                "success": result.get("success", True),
            },
        }
        return result, updated_context

    # ------------------------------------------------------------------
    # Skill implementations
    # ------------------------------------------------------------------

    async def _parse_stored_procedures(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Parse T-SQL / PostgreSQL stored procedures into AST nodes."""
        sources: List[Dict[str, str]] = input_data.get("sql_sources", [])

        sp_ast: List[Dict[str, Any]] = []
        total_sps = 0

        for src in sources:
            filename = src.get("filename", "unknown.sql")
            content = src.get("content", "")

            for match in _RE_CREATE_PROC.finditer(content):
                schema_name = match.group(1) or "dbo"
                sp_name = match.group(2)

                sp_start = match.start()
                sp_body = self._extract_sp_body(content, sp_start)

                params = self._extract_sp_params(sp_body)
                tables_referenced = self._extract_referenced_tables(sp_body)
                has_transaction = bool(re.search(
                    r"\b(?:BEGIN\s+TRAN(?:SACTION)?|COMMIT|ROLLBACK)\b",
                    sp_body, re.IGNORECASE,
                ))
                has_cursor = bool(re.search(
                    r"\bDECLARE\s+\w+\s+CURSOR\b", sp_body, re.IGNORECASE,
                ))
                has_dynamic_sql = bool(re.search(
                    r"\bEXEC(?:UTE)?\s*\(", sp_body, re.IGNORECASE,
                ))
                has_temp_tables = bool(re.search(
                    r"#\w+", sp_body,
                ))

                sp_ast.append({
                    "type": "StoredProcedure",
                    "schema": schema_name,
                    "name": sp_name,
                    "source_file": filename,
                    "parameters": params,
                    "tables_referenced": tables_referenced,
                    "has_transaction": has_transaction,
                    "has_cursor": has_cursor,
                    "has_dynamic_sql": has_dynamic_sql,
                    "has_temp_tables": has_temp_tables,
                    "body_length": len(sp_body),
                    "line_count": sp_body.count("\n") + 1,
                })
                total_sps += 1

        if not sources:
            sp_ast = self._mock_sp_ast()
            total_sps = len(sp_ast)

        result: Dict[str, Any] = {
            "success": True,
            "sp_ast": sp_ast,
            "total_stored_procedures": total_sps,
            "complexity_estimates": {
                "total_sps": total_sps,
                "with_transactions": sum(1 for sp in sp_ast if sp.get("has_transaction")),
                "with_cursors": sum(1 for sp in sp_ast if sp.get("has_cursor")),
                "with_dynamic_sql": sum(1 for sp in sp_ast if sp.get("has_dynamic_sql")),
                "with_temp_tables": sum(1 for sp in sp_ast if sp.get("has_temp_tables")),
                "avg_body_length": round(
                    sum(sp.get("body_length", 0) for sp in sp_ast) / max(total_sps, 1), 1,
                ),
            },
            "hitl_escalations": [],
            "skill_used": "parse.stored_procedures",
            "timestamp": datetime.utcnow().isoformat(),
        }

        escalations = result["hitl_escalations"]
        for sp in sp_ast:
            if sp.get("has_dynamic_sql"):
                escalations.append({
                    "type": "dynamic_sql",
                    "sp_name": sp["name"],
                    "severity": "high",
                    "note": f"SP '{sp['name']}' uses dynamic SQL — manual review required for MongoDB migration",
                })
            if sp.get("has_cursor"):
                escalations.append({
                    "type": "cursor_usage",
                    "sp_name": sp["name"],
                    "severity": "medium",
                    "note": f"SP '{sp['name']}' uses cursors — consider aggregation pipeline replacement",
                })

        if is_llm_available() and sources:
            await self._llm_enhance_sp_analysis(sources, result)

        return result

    async def _parse_schemas(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Parse DDL schemas: tables, views, indexes, constraints."""
        sources: List[Dict[str, str]] = input_data.get("sql_sources", [])

        relational_schema: List[Dict[str, Any]] = []
        index_inventory: List[Dict[str, Any]] = []
        fk_constraints: List[Dict[str, Any]] = []

        for src in sources:
            filename = src.get("filename", "unknown.sql")
            content = src.get("content", "")

            for match in _RE_CREATE_TABLE.finditer(content):
                schema_name = match.group(1) or "dbo"
                table_name = match.group(2)

                table_start = match.start()
                table_body = self._extract_parenthesized_block(content, match.end() - 1)
                columns = self._extract_columns(table_body)
                pk_columns = self._extract_primary_key(table_body)

                inline_fks = self._extract_inline_fks(table_body, table_name)
                fk_constraints.extend(inline_fks)

                relational_schema.append({
                    "type": "Table",
                    "schema": schema_name,
                    "name": table_name,
                    "source_file": filename,
                    "columns": columns,
                    "primary_key": pk_columns,
                    "column_count": len(columns),
                })

            for match in _RE_CREATE_INDEX.finditer(content):
                index_type = (match.group(1) or "NONCLUSTERED").upper()
                index_name = match.group(2)
                idx_schema = match.group(3) or "dbo"
                idx_table = match.group(4)
                idx_columns = [c.strip().strip("[]") for c in match.group(5).split(",")]

                index_inventory.append({
                    "type": "Index",
                    "index_type": index_type,
                    "name": index_name,
                    "table": idx_table,
                    "schema": idx_schema,
                    "columns": idx_columns,
                    "source_file": filename,
                })

            for match in _RE_ALTER_ADD_FK.finditer(content):
                src_schema = match.group(1) or "dbo"
                src_table = match.group(2)
                src_cols = [c.strip().strip("[]") for c in match.group(3).split(",")]
                ref_schema = match.group(4) or "dbo"
                ref_table = match.group(5)
                ref_cols = [c.strip().strip("[]") for c in match.group(6).split(",")]

                fk_constraints.append({
                    "source_table": src_table,
                    "source_columns": src_cols,
                    "referenced_table": ref_table,
                    "referenced_columns": ref_cols,
                })

        if not sources:
            relational_schema = self._mock_relational_schema()
            index_inventory = self._mock_index_inventory()
            fk_constraints = self._mock_fk_constraints()

        return {
            "success": True,
            "relational_schema": relational_schema,
            "index_inventory": index_inventory,
            "fk_constraints": fk_constraints,
            "total_tables": len(relational_schema),
            "total_indexes": len(index_inventory),
            "total_fk_constraints": len(fk_constraints),
            "hitl_escalations": [],
            "skill_used": "parse.schemas",
            "timestamp": datetime.utcnow().isoformat(),
        }

    async def _extract_business_logic(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Extract business logic from stored procedures."""
        sp_ast: List[Dict[str, Any]] = input_data.get("sp_ast", [])
        sources: List[Dict[str, str]] = input_data.get("sql_sources", [])

        business_logic_map: List[Dict[str, Any]] = []

        for sp in sp_ast:
            sp_name = sp.get("name", "unknown")
            params = sp.get("parameters", [])
            tables = sp.get("tables_referenced", [])
            has_tx = sp.get("has_transaction", False)

            crud_ops = self._classify_crud(sp_name, tables)
            complexity = self._estimate_sp_complexity(sp)

            logic_entry = {
                "sp_name": sp_name,
                "schema": sp.get("schema", "dbo"),
                "parameter_count": len(params),
                "tables_accessed": tables,
                "crud_operations": crud_ops,
                "uses_transaction": has_tx,
                "complexity": complexity,
                "migration_strategy": self._suggest_migration_strategy(sp),
            }
            business_logic_map.append(logic_entry)

        if not sp_ast:
            business_logic_map = self._mock_business_logic()

        escalations = []
        for entry in business_logic_map:
            if entry.get("complexity") == "CRITICAL":
                escalations.append({
                    "type": "critical_sp_complexity",
                    "sp_name": entry["sp_name"],
                    "severity": "critical",
                    "note": f"SP '{entry['sp_name']}' has critical complexity — requires architect review",
                })

        result: Dict[str, Any] = {
            "success": True,
            "business_logic_map": business_logic_map,
            "total_sps_analyzed": len(business_logic_map),
            "complexity_distribution": self._complexity_distribution(business_logic_map),
            "hitl_escalations": escalations,
            "skill_used": "extract.business_logic",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_business_logic(sources, result)

        return result

    async def _map_relationships(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Map table relationships, foreign keys, and cardinality."""
        relational_schema: List[Dict[str, Any]] = input_data.get("relational_schema", [])
        fk_constraints: List[Dict[str, Any]] = input_data.get("fk_constraints", [])
        sources: List[Dict[str, str]] = input_data.get("sql_sources", [])

        relationship_graph: Dict[str, Any] = {"nodes": [], "edges": []}
        embedding_vs_reference: List[Dict[str, Any]] = []

        table_names = [t.get("name", "") for t in relational_schema]
        relationship_graph["nodes"] = [
            {"name": t.get("name"), "schema": t.get("schema", "dbo"), "column_count": t.get("column_count", 0)}
            for t in relational_schema
        ]

        for fk in fk_constraints:
            src_table = fk.get("source_table", "")
            ref_table = fk.get("referenced_table", "")
            src_cols = fk.get("source_columns", [])
            ref_cols = fk.get("referenced_columns", [])

            cardinality = self._infer_cardinality(fk, relational_schema)

            relationship_graph["edges"].append({
                "from": src_table,
                "to": ref_table,
                "source_columns": src_cols,
                "referenced_columns": ref_cols,
                "cardinality": cardinality,
            })

            recommendation = self.cardinality_defaults.get(cardinality, "REFERENCE")
            embedding_vs_reference.append({
                "parent_table": ref_table,
                "child_table": src_table,
                "cardinality": cardinality,
                "recommendation": recommendation,
                "reasoning": self._embedding_reasoning(cardinality, src_table, ref_table),
            })

        if not relational_schema and not fk_constraints:
            relationship_graph = self._mock_relationship_graph()
            embedding_vs_reference = self._mock_embedding_recommendations()

        result: Dict[str, Any] = {
            "success": True,
            "relationship_graph": relationship_graph,
            "embedding_vs_reference_recommendations": embedding_vs_reference,
            "total_relationships": len(relationship_graph.get("edges", [])),
            "total_tables": len(relationship_graph.get("nodes", [])),
            "data_volume_estimates": {},
            "hitl_escalations": [],
            "skill_used": "map.relationships",
            "timestamp": datetime.utcnow().isoformat(),
        }

        if is_llm_available() and sources:
            await self._llm_enhance_relationships(sources, result)

        return result

    async def _analyze_indexes(self, input_data: Dict[str, Any]) -> Dict[str, Any]:
        """Analyze index usage patterns and recommend MongoDB indexes."""
        index_inventory: List[Dict[str, Any]] = input_data.get("index_inventory", [])
        relational_schema: List[Dict[str, Any]] = input_data.get("relational_schema", [])
        sp_ast: List[Dict[str, Any]] = input_data.get("sp_ast", [])

        mongo_index_recommendations: List[Dict[str, Any]] = []
        index_usage_analysis: List[Dict[str, Any]] = []

        for idx in index_inventory:
            idx_name = idx.get("name", "unknown")
            idx_table = idx.get("table", "unknown")
            idx_cols = idx.get("columns", [])
            idx_type = idx.get("index_type", "NONCLUSTERED")

            mongo_collection = self._table_to_collection(idx_table)

            if idx_type == "CLUSTERED":
                mongo_type = "compound"
                reasoning = "Clustered index maps to compound index on primary access pattern"
            elif idx_type == "UNIQUE":
                mongo_type = "unique"
                reasoning = "Unique constraint preserved as unique index"
            else:
                mongo_type = "compound" if len(idx_cols) > 1 else "single"
                reasoning = "Non-clustered index maps to standard MongoDB index"

            mongo_index_recommendations.append({
                "source_index": idx_name,
                "source_table": idx_table,
                "mongo_collection": mongo_collection,
                "mongo_fields": idx_cols,
                "mongo_index_type": mongo_type,
                "reasoning": reasoning,
            })

            index_usage_analysis.append({
                "index_name": idx_name,
                "table": idx_table,
                "columns": idx_cols,
                "type": idx_type,
                "referenced_by_sps": self._find_sps_using_table(idx_table, sp_ast),
            })

        if not index_inventory:
            mongo_index_recommendations = self._mock_mongo_index_recommendations()
            index_usage_analysis = self._mock_index_usage_analysis()

        escalations = []
        for rec in mongo_index_recommendations:
            if len(rec.get("mongo_fields", [])) > 3:
                escalations.append({
                    "type": "wide_index",
                    "index": rec["source_index"],
                    "severity": "medium",
                    "note": f"Index '{rec['source_index']}' has {len(rec['mongo_fields'])} fields — review for MongoDB compound index limits",
                })

        return {
            "success": True,
            "index_inventory": index_inventory,
            "mongo_index_recommendations": mongo_index_recommendations,
            "index_usage_analysis": index_usage_analysis,
            "total_source_indexes": len(index_inventory),
            "total_mongo_indexes_recommended": len(mongo_index_recommendations),
            "hitl_escalations": escalations,
            "skill_used": "analyze.indexes",
            "timestamp": datetime.utcnow().isoformat(),
        }

    # ------------------------------------------------------------------
    # LLM enhancement helpers
    # ------------------------------------------------------------------

    async def _llm_enhance_sp_analysis(
        self, sources: List[Dict[str, str]], result: Dict[str, Any],
    ) -> None:
        """Enrich SP parse results with LLM insights."""
        user_prompt = self._build_source_prompt(sources)
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_SYSTEM_PROMPT, user_prompt)
        if llm_out is None:
            return

        self._apply_llm_hitl(llm_out, result)

    async def _llm_enhance_business_logic(
        self, sources: List[Dict[str, str]], result: Dict[str, Any],
    ) -> None:
        """Enrich business logic extraction with LLM analysis."""
        user_prompt = (
            "Analyze these SQL stored procedures and extract business logic, "
            "data access patterns, and side effects:\n\n"
            + self._build_source_prompt(sources)
        )
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_SYSTEM_PROMPT, user_prompt)
        if llm_out is None:
            return

        if "business_logic" in llm_out and isinstance(llm_out["business_logic"], list):
            existing_names = {e["sp_name"] for e in result.get("business_logic_map", [])}
            for bl in llm_out["business_logic"]:
                if isinstance(bl, dict) and bl.get("sp_name") not in existing_names:
                    result["business_logic_map"].append(bl)

        self._apply_llm_hitl(llm_out, result)

    async def _llm_enhance_relationships(
        self, sources: List[Dict[str, str]], result: Dict[str, Any],
    ) -> None:
        """Enrich relationship mapping with LLM embedding/reference recommendations."""
        user_prompt = (
            "Analyze these SQL schemas and recommend embedding vs referencing "
            "for MongoDB migration. Consider access patterns, data volume, "
            "and update frequency:\n\n"
            + self._build_source_prompt(sources)
        )
        if not user_prompt.strip():
            return

        llm_out = await llm_json(_LLM_SYSTEM_PROMPT, user_prompt)
        if llm_out is None:
            return

        if "embedding_vs_reference" in llm_out and isinstance(llm_out["embedding_vs_reference"], list):
            existing_pairs = {
                (e["parent_table"], e["child_table"])
                for e in result.get("embedding_vs_reference_recommendations", [])
            }
            for rec in llm_out["embedding_vs_reference"]:
                if isinstance(rec, dict):
                    pair = (rec.get("parent_table", ""), rec.get("child_table", ""))
                    if pair not in existing_pairs:
                        result["embedding_vs_reference_recommendations"].append(rec)

        if "data_volume_estimates" in llm_out and isinstance(llm_out["data_volume_estimates"], dict):
            result["data_volume_estimates"] = llm_out["data_volume_estimates"]

        if "index_recommendations" in llm_out and isinstance(llm_out["index_recommendations"], list):
            result["llm_index_recommendations"] = llm_out["index_recommendations"]

        self._apply_llm_hitl(llm_out, result)

    @staticmethod
    def _build_source_prompt(sources: List[Dict[str, str]]) -> str:
        return "\n\n---\n\n".join(
            f"File: {s.get('filename', 'unknown.sql')}\n{s.get('content', '')}"
            for s in sources
        )

    @staticmethod
    def _apply_llm_hitl(llm_out: Dict[str, Any], result: Dict[str, Any]) -> None:
        """Merge LLM hitl_recommendations into result escalations."""
        escalations = result.get("hitl_escalations", [])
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
    # SQL parsing helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _extract_sp_body(content: str, start: int) -> str:
        """Extract stored procedure body from CREATE PROCEDURE to the next GO or end."""
        remaining = content[start:]
        go_match = re.search(r"^\s*GO\s*$", remaining, re.MULTILINE | re.IGNORECASE)
        if go_match:
            return remaining[:go_match.start()]
        end_markers = [
            re.search(r"\bCREATE\s+(?:PROC|FUNCTION|TRIGGER|VIEW)\b", remaining[50:], re.IGNORECASE),
        ]
        for marker in end_markers:
            if marker:
                return remaining[:marker.start() + 50]
        return remaining

    @staticmethod
    def _extract_sp_params(sp_body: str) -> List[Dict[str, str]]:
        """Extract parameters from SP body."""
        params = []
        for match in _RE_PROC_PARAM.finditer(sp_body):
            params.append({
                "name": match.group(1),
                "data_type": match.group(2).strip(),
                "is_output": bool(re.search(r"OUT(?:PUT)?", match.group(0), re.IGNORECASE)),
            })
        return params

    @staticmethod
    def _extract_referenced_tables(sp_body: str) -> List[str]:
        """Extract table names referenced in SP body via FROM, JOIN, INSERT, UPDATE, DELETE."""
        tables: set = set()
        patterns = [
            r"\bFROM\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)",
            r"\bJOIN\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)",
            r"\bINSERT\s+INTO\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)",
            r"\bUPDATE\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)",
            r"\bDELETE\s+FROM\s+(?:\[?(\w+)\]?\.)?(?:\[?(\w+)\]?)",
        ]
        for pattern in patterns:
            for match in re.finditer(pattern, sp_body, re.IGNORECASE):
                table_name = match.group(2) or match.group(1)
                if table_name and table_name.upper() not in (
                    "SET", "WHERE", "AND", "OR", "AS", "ON", "INTO", "VALUES",
                    "SELECT", "NULL", "BEGIN", "END", "DECLARE",
                ):
                    tables.add(table_name)
        return sorted(tables)

    @staticmethod
    def _extract_parenthesized_block(content: str, open_paren_pos: int) -> str:
        """Extract text within balanced parentheses starting at open_paren_pos."""
        depth = 0
        start = open_paren_pos
        for i in range(open_paren_pos, len(content)):
            if content[i] == "(":
                depth += 1
            elif content[i] == ")":
                depth -= 1
                if depth == 0:
                    return content[start + 1:i]
        return content[start + 1:]

    @staticmethod
    def _extract_columns(table_body: str) -> List[Dict[str, str]]:
        """Extract column definitions from CREATE TABLE body."""
        columns = []
        skip_keywords = {"PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "CONSTRAINT", "INDEX"}
        for line in table_body.split(","):
            line = line.strip()
            if not line:
                continue
            first_word = line.split()[0].strip("[]").upper() if line.split() else ""
            if first_word in skip_keywords:
                continue
            match = _RE_COLUMN_DEF.match(line)
            if match:
                col_name = match.group(1)
                col_type = match.group(2)
                nullable = "NOT NULL" not in line.upper()
                columns.append({
                    "name": col_name,
                    "data_type": col_type,
                    "nullable": nullable,
                })
        return columns

    @staticmethod
    def _extract_primary_key(table_body: str) -> List[str]:
        """Extract primary key columns from table body."""
        pk_match = re.search(
            r"PRIMARY\s+KEY\s*(?:CLUSTERED\s*)?\(([^)]+)\)",
            table_body, re.IGNORECASE,
        )
        if pk_match:
            return [c.strip().strip("[]") for c in pk_match.group(1).split(",")]
        return []

    @staticmethod
    def _extract_inline_fks(table_body: str, table_name: str) -> List[Dict[str, Any]]:
        """Extract inline FOREIGN KEY constraints from table body."""
        fks = []
        for match in _RE_FK_CONSTRAINT.finditer(table_body):
            src_cols = [c.strip().strip("[]") for c in match.group(1).split(",")]
            ref_schema = match.group(2) or "dbo"
            ref_table = match.group(3)
            ref_cols = [c.strip().strip("[]") for c in match.group(4).split(",")]
            fks.append({
                "source_table": table_name,
                "source_columns": src_cols,
                "referenced_table": ref_table,
                "referenced_columns": ref_cols,
            })
        return fks

    # ------------------------------------------------------------------
    # Classification / inference helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _classify_crud(sp_name: str, tables: List[str]) -> List[str]:
        """Classify CRUD operations based on SP name conventions."""
        ops = []
        name_lower = sp_name.lower()
        if any(kw in name_lower for kw in ("get", "fetch", "find", "select", "list", "search", "read")):
            ops.append("READ")
        if any(kw in name_lower for kw in ("insert", "create", "add", "new")):
            ops.append("CREATE")
        if any(kw in name_lower for kw in ("update", "modify", "edit", "set", "save")):
            ops.append("UPDATE")
        if any(kw in name_lower for kw in ("delete", "remove", "drop", "purge")):
            ops.append("DELETE")
        if not ops:
            ops.append("UNKNOWN")
        return ops

    @staticmethod
    def _estimate_sp_complexity(sp: Dict[str, Any]) -> str:
        """Estimate SP migration complexity."""
        score = 0
        score += len(sp.get("tables_referenced", [])) * 2
        score += len(sp.get("parameters", []))
        if sp.get("has_transaction"):
            score += 5
        if sp.get("has_cursor"):
            score += 8
        if sp.get("has_dynamic_sql"):
            score += 10
        if sp.get("has_temp_tables"):
            score += 4
        if sp.get("body_length", 0) > 5000:
            score += 5

        if score <= 5:
            return "LOW"
        if score <= 15:
            return "MEDIUM"
        if score <= 30:
            return "HIGH"
        return "CRITICAL"

    @staticmethod
    def _suggest_migration_strategy(sp: Dict[str, Any]) -> str:
        """Suggest migration strategy for a stored procedure."""
        if sp.get("has_dynamic_sql"):
            return "MANUAL_REWRITE"
        if sp.get("has_cursor"):
            return "AGGREGATION_PIPELINE"
        if sp.get("has_transaction"):
            return "MULTI_DOCUMENT_TRANSACTION"
        tables = sp.get("tables_referenced", [])
        if len(tables) <= 1:
            return "DIRECT_QUERY"
        if len(tables) <= 3:
            return "LOOKUP_AGGREGATION"
        return "APPLICATION_LAYER"

    @staticmethod
    def _infer_cardinality(
        fk: Dict[str, Any], schema: List[Dict[str, Any]],
    ) -> str:
        """Infer cardinality from FK constraint and schema."""
        src_cols = fk.get("source_columns", [])
        ref_table_name = fk.get("referenced_table", "")

        ref_table = next(
            (t for t in schema if t.get("name") == ref_table_name), None,
        )
        if ref_table:
            pk = ref_table.get("primary_key", [])
            if set(src_cols) == set(pk):
                return "one_to_one"

        return "one_to_many_small"

    @staticmethod
    def _embedding_reasoning(cardinality: str, child: str, parent: str) -> str:
        """Generate reasoning for embedding vs referencing."""
        reasons = {
            "one_to_one": f"'{child}' has 1:1 with '{parent}' — embed for single-document reads",
            "one_to_many_small": f"'{child}' is small child set of '{parent}' — embed if bounded and frequently co-accessed",
            "one_to_many_large": f"'{child}' is large child set of '{parent}' — reference to avoid unbounded document growth",
            "many_to_many": f"'{child}' and '{parent}' have M:N — reference with array of ObjectIds on smaller side",
        }
        return reasons.get(cardinality, "Evaluate access patterns to determine embedding vs referencing")

    @staticmethod
    def _table_to_collection(table_name: str) -> str:
        """Convert SQL table name to MongoDB collection name (camelCase)."""
        parts = re.split(r"[_\s]+", table_name)
        if not parts:
            return table_name.lower()
        return parts[0].lower() + "".join(p.capitalize() for p in parts[1:])

    @staticmethod
    def _find_sps_using_table(table_name: str, sp_ast: List[Dict[str, Any]]) -> List[str]:
        """Find stored procedures that reference a given table."""
        return [
            sp["name"] for sp in sp_ast
            if table_name in sp.get("tables_referenced", [])
        ]

    @staticmethod
    def _complexity_distribution(logic_map: List[Dict[str, Any]]) -> Dict[str, int]:
        """Count SPs by complexity level."""
        dist: Dict[str, int] = {"LOW": 0, "MEDIUM": 0, "HIGH": 0, "CRITICAL": 0}
        for entry in logic_map:
            level = entry.get("complexity", "MEDIUM")
            if level in dist:
                dist[level] += 1
        return dist

    # ------------------------------------------------------------------
    # Mock helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _mock_sp_ast() -> List[Dict[str, Any]]:
        return [
            {
                "type": "StoredProcedure",
                "schema": "dbo",
                "name": "usp_GetCustomerOrders",
                "source_file": "mock_procedures.sql",
                "parameters": [
                    {"name": "CustomerID", "data_type": "INT", "is_output": False},
                    {"name": "StartDate", "data_type": "DATETIME", "is_output": False},
                    {"name": "TotalAmount", "data_type": "DECIMAL(18,2)", "is_output": True},
                ],
                "tables_referenced": ["Customers", "Orders", "OrderDetails", "Products"],
                "has_transaction": True,
                "has_cursor": False,
                "has_dynamic_sql": False,
                "has_temp_tables": True,
                "body_length": 2400,
                "line_count": 85,
            },
            {
                "type": "StoredProcedure",
                "schema": "dbo",
                "name": "usp_UpdateInventory",
                "source_file": "mock_procedures.sql",
                "parameters": [
                    {"name": "ProductID", "data_type": "INT", "is_output": False},
                    {"name": "Quantity", "data_type": "INT", "is_output": False},
                ],
                "tables_referenced": ["Products", "Inventory", "AuditLog"],
                "has_transaction": True,
                "has_cursor": False,
                "has_dynamic_sql": False,
                "has_temp_tables": False,
                "body_length": 1200,
                "line_count": 42,
            },
            {
                "type": "StoredProcedure",
                "schema": "dbo",
                "name": "usp_GenerateReport",
                "source_file": "mock_procedures.sql",
                "parameters": [
                    {"name": "ReportType", "data_type": "VARCHAR(50)", "is_output": False},
                    {"name": "DateRange", "data_type": "VARCHAR(20)", "is_output": False},
                ],
                "tables_referenced": ["Orders", "Customers", "Products", "OrderDetails", "Categories"],
                "has_transaction": False,
                "has_cursor": True,
                "has_dynamic_sql": True,
                "has_temp_tables": True,
                "body_length": 4800,
                "line_count": 165,
            },
        ]

    @staticmethod
    def _mock_relational_schema() -> List[Dict[str, Any]]:
        return [
            {
                "type": "Table", "schema": "dbo", "name": "Customers",
                "source_file": "mock_schema.sql",
                "columns": [
                    {"name": "CustomerID", "data_type": "INT", "nullable": False},
                    {"name": "Name", "data_type": "NVARCHAR(200)", "nullable": False},
                    {"name": "Email", "data_type": "NVARCHAR(255)", "nullable": True},
                    {"name": "CreatedAt", "data_type": "DATETIME", "nullable": False},
                ],
                "primary_key": ["CustomerID"], "column_count": 4,
            },
            {
                "type": "Table", "schema": "dbo", "name": "Orders",
                "source_file": "mock_schema.sql",
                "columns": [
                    {"name": "OrderID", "data_type": "INT", "nullable": False},
                    {"name": "CustomerID", "data_type": "INT", "nullable": False},
                    {"name": "OrderDate", "data_type": "DATETIME", "nullable": False},
                    {"name": "TotalAmount", "data_type": "DECIMAL(18,2)", "nullable": False},
                    {"name": "Status", "data_type": "VARCHAR(20)", "nullable": False},
                ],
                "primary_key": ["OrderID"], "column_count": 5,
            },
            {
                "type": "Table", "schema": "dbo", "name": "OrderDetails",
                "source_file": "mock_schema.sql",
                "columns": [
                    {"name": "DetailID", "data_type": "INT", "nullable": False},
                    {"name": "OrderID", "data_type": "INT", "nullable": False},
                    {"name": "ProductID", "data_type": "INT", "nullable": False},
                    {"name": "Quantity", "data_type": "INT", "nullable": False},
                    {"name": "UnitPrice", "data_type": "DECIMAL(18,2)", "nullable": False},
                ],
                "primary_key": ["DetailID"], "column_count": 5,
            },
            {
                "type": "Table", "schema": "dbo", "name": "Products",
                "source_file": "mock_schema.sql",
                "columns": [
                    {"name": "ProductID", "data_type": "INT", "nullable": False},
                    {"name": "Name", "data_type": "NVARCHAR(200)", "nullable": False},
                    {"name": "CategoryID", "data_type": "INT", "nullable": True},
                    {"name": "Price", "data_type": "DECIMAL(18,2)", "nullable": False},
                ],
                "primary_key": ["ProductID"], "column_count": 4,
            },
        ]

    @staticmethod
    def _mock_index_inventory() -> List[Dict[str, Any]]:
        return [
            {"type": "Index", "index_type": "CLUSTERED", "name": "PK_Customers", "table": "Customers", "schema": "dbo", "columns": ["CustomerID"], "source_file": "mock_schema.sql"},
            {"type": "Index", "index_type": "NONCLUSTERED", "name": "IX_Orders_CustomerID", "table": "Orders", "schema": "dbo", "columns": ["CustomerID", "OrderDate"], "source_file": "mock_schema.sql"},
            {"type": "Index", "index_type": "NONCLUSTERED", "name": "IX_OrderDetails_OrderID", "table": "OrderDetails", "schema": "dbo", "columns": ["OrderID"], "source_file": "mock_schema.sql"},
            {"type": "Index", "index_type": "UNIQUE", "name": "UX_Customers_Email", "table": "Customers", "schema": "dbo", "columns": ["Email"], "source_file": "mock_schema.sql"},
        ]

    @staticmethod
    def _mock_fk_constraints() -> List[Dict[str, Any]]:
        return [
            {"source_table": "Orders", "source_columns": ["CustomerID"], "referenced_table": "Customers", "referenced_columns": ["CustomerID"]},
            {"source_table": "OrderDetails", "source_columns": ["OrderID"], "referenced_table": "Orders", "referenced_columns": ["OrderID"]},
            {"source_table": "OrderDetails", "source_columns": ["ProductID"], "referenced_table": "Products", "referenced_columns": ["ProductID"]},
            {"source_table": "Products", "source_columns": ["CategoryID"], "referenced_table": "Categories", "referenced_columns": ["CategoryID"]},
        ]

    @staticmethod
    def _mock_business_logic() -> List[Dict[str, Any]]:
        return [
            {
                "sp_name": "usp_GetCustomerOrders",
                "schema": "dbo",
                "parameter_count": 3,
                "tables_accessed": ["Customers", "Orders", "OrderDetails", "Products"],
                "crud_operations": ["READ"],
                "uses_transaction": True,
                "complexity": "MEDIUM",
                "migration_strategy": "LOOKUP_AGGREGATION",
            },
            {
                "sp_name": "usp_UpdateInventory",
                "schema": "dbo",
                "parameter_count": 2,
                "tables_accessed": ["Products", "Inventory", "AuditLog"],
                "crud_operations": ["UPDATE"],
                "uses_transaction": True,
                "complexity": "MEDIUM",
                "migration_strategy": "MULTI_DOCUMENT_TRANSACTION",
            },
            {
                "sp_name": "usp_GenerateReport",
                "schema": "dbo",
                "parameter_count": 2,
                "tables_accessed": ["Orders", "Customers", "Products", "OrderDetails", "Categories"],
                "crud_operations": ["READ"],
                "uses_transaction": False,
                "complexity": "CRITICAL",
                "migration_strategy": "MANUAL_REWRITE",
            },
        ]

    @staticmethod
    def _mock_relationship_graph() -> Dict[str, Any]:
        return {
            "nodes": [
                {"name": "Customers", "schema": "dbo", "column_count": 4},
                {"name": "Orders", "schema": "dbo", "column_count": 5},
                {"name": "OrderDetails", "schema": "dbo", "column_count": 5},
                {"name": "Products", "schema": "dbo", "column_count": 4},
                {"name": "Categories", "schema": "dbo", "column_count": 3},
            ],
            "edges": [
                {"from": "Orders", "to": "Customers", "source_columns": ["CustomerID"], "referenced_columns": ["CustomerID"], "cardinality": "one_to_many_small"},
                {"from": "OrderDetails", "to": "Orders", "source_columns": ["OrderID"], "referenced_columns": ["OrderID"], "cardinality": "one_to_many_large"},
                {"from": "OrderDetails", "to": "Products", "source_columns": ["ProductID"], "referenced_columns": ["ProductID"], "cardinality": "one_to_many_small"},
                {"from": "Products", "to": "Categories", "source_columns": ["CategoryID"], "referenced_columns": ["CategoryID"], "cardinality": "one_to_many_small"},
            ],
        }

    @staticmethod
    def _mock_embedding_recommendations() -> List[Dict[str, Any]]:
        return [
            {
                "parent_table": "Customers",
                "child_table": "Orders",
                "cardinality": "one_to_many_small",
                "recommendation": "EMBED",
                "reasoning": "'Orders' is small child set of 'Customers' — embed if bounded and frequently co-accessed",
            },
            {
                "parent_table": "Orders",
                "child_table": "OrderDetails",
                "cardinality": "one_to_many_large",
                "recommendation": "EMBED",
                "reasoning": "'OrderDetails' always accessed with parent 'Orders' — embed as sub-documents",
            },
            {
                "parent_table": "Products",
                "child_table": "OrderDetails",
                "cardinality": "one_to_many_small",
                "recommendation": "REFERENCE",
                "reasoning": "'Products' referenced by many 'OrderDetails' — use ObjectId reference to avoid duplication",
            },
            {
                "parent_table": "Categories",
                "child_table": "Products",
                "cardinality": "one_to_many_small",
                "recommendation": "EMBED",
                "reasoning": "'Categories' is small and rarely changes — embed category info in 'Products'",
            },
        ]

    @staticmethod
    def _mock_mongo_index_recommendations() -> List[Dict[str, Any]]:
        return [
            {"source_index": "PK_Customers", "source_table": "Customers", "mongo_collection": "customers", "mongo_fields": ["_id"], "mongo_index_type": "compound", "reasoning": "Primary key maps to _id (default index)"},
            {"source_index": "IX_Orders_CustomerID", "source_table": "Orders", "mongo_collection": "orders", "mongo_fields": ["customerId", "orderDate"], "mongo_index_type": "compound", "reasoning": "Compound index for customer order lookups with date range"},
            {"source_index": "IX_OrderDetails_OrderID", "source_table": "OrderDetails", "mongo_collection": "orderDetails", "mongo_fields": ["orderId"], "mongo_index_type": "single", "reasoning": "Single field index for order detail lookups"},
            {"source_index": "UX_Customers_Email", "source_table": "Customers", "mongo_collection": "customers", "mongo_fields": ["email"], "mongo_index_type": "unique", "reasoning": "Unique constraint preserved for email lookups"},
        ]

    @staticmethod
    def _mock_index_usage_analysis() -> List[Dict[str, Any]]:
        return [
            {"index_name": "PK_Customers", "table": "Customers", "columns": ["CustomerID"], "type": "CLUSTERED", "referenced_by_sps": ["usp_GetCustomerOrders"]},
            {"index_name": "IX_Orders_CustomerID", "table": "Orders", "columns": ["CustomerID", "OrderDate"], "type": "NONCLUSTERED", "referenced_by_sps": ["usp_GetCustomerOrders", "usp_GenerateReport"]},
            {"index_name": "IX_OrderDetails_OrderID", "table": "OrderDetails", "columns": ["OrderID"], "type": "NONCLUSTERED", "referenced_by_sps": ["usp_GetCustomerOrders", "usp_GenerateReport"]},
            {"index_name": "UX_Customers_Email", "table": "Customers", "columns": ["Email"], "type": "UNIQUE", "referenced_by_sps": []},
        ]
