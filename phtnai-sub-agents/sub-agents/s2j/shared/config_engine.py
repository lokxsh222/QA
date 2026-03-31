"""Generic config-driven execution engine for S2J sub-agents.

Loads PHTN-AGENT.json and dispatches to the correct engine based on agent category.
This is the ONLY execution entry point — no agent-specific code needed.
"""

import json
import logging
from pathlib import Path
from typing import Dict, Any, Tuple, Optional

from .engines.smalltalk_analyzer import SmalltalkAnalyzerEngine
from .engines.type_inference import TypeInferenceEngine
from .engines.code_transformation import CodeTransformationEngine
from .engines.framework_platform import FrameworkPlatformEngine
from .engines.test_conversion import TestConversionEngine
from .engines.validation_fix import ValidationFixEngine
from .engines.ui_analyzer import UIAnalyzerEngine
from .engines.react_generator import ReactGeneratorEngine
from .engines.sql_analyzer import SQLAnalyzerEngine
from .engines.mongodb_migrator import MongoDBMigratorEngine

logger = logging.getLogger(__name__)

_ENGINE_MAP = {
    "ST_ANALYSIS": SmalltalkAnalyzerEngine,
    "TYPE_INFERENCE": TypeInferenceEngine,
    "CODE_TRANSFORMATION": CodeTransformationEngine,
    "FRAMEWORK_MIGRATION": FrameworkPlatformEngine,
    "TEST_CONVERSION": TestConversionEngine,
    "VALIDATION_FIX": ValidationFixEngine,
    "UI_ANALYSIS": UIAnalyzerEngine,
    "REACT_GENERATION": ReactGeneratorEngine,
    "SQL_ANALYSIS": SQLAnalyzerEngine,
    "MONGODB_MIGRATION": MongoDBMigratorEngine,
}


class ConfigEngine:
    """Reads PHTN-AGENT.json once and creates the appropriate execution engine."""

    def __init__(self, config_path: Optional[Path] = None, config: Optional[Dict[str, Any]] = None):
        if config:
            self.config = config
        elif config_path:
            with open(config_path) as f:
                self.config = json.load(f)
        else:
            raise ValueError("Either config_path or config must be provided")

        self.agent_id = self.config.get("agent_id", "unknown")
        self.name = self.config.get("name", "Unknown Agent")
        self.category = self.config.get("category", "").upper()

        engine_cls = _ENGINE_MAP.get(self.category)
        if not engine_cls:
            raise ValueError(
                f"Unsupported agent category '{self.category}'. "
                f"Supported: {list(_ENGINE_MAP.keys())}"
            )

        self.engine = engine_cls(self.config)
        logger.info(f"ConfigEngine initialized: {self.name} ({self.agent_id}) category={self.category}")

    async def execute(self, input_data: Dict[str, Any], context: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Execute the agent's logic based entirely on PHTN-AGENT.json config."""
        return await self.engine.execute(input_data, context)
