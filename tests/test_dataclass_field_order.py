"""Regression: default dataclass field before non-default = import crash.

PR #168 added `printed_page_end: int = 0` before pdf_page_index/text/
score in RetrievedChunk; Core crash-looped on import while gateway
stayed up (demo login 503). Scan core+rag dataclasses statically.
"""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_no_default_before_nondefault_dataclass_fields():
    bad = []
    for base in ("core", "rag", "gateway"):
        for path in (ROOT / base).rglob("*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                if not isinstance(node, ast.ClassDef):
                    continue
                if not any(
                    getattr(d, "id", "") == "dataclass"
                    or getattr(d, "attr", "") == "dataclass"
                    for d in node.decorator_list
                ):
                    continue
                seen_default = False
                for stmt in node.body:
                    if isinstance(stmt, ast.AnnAssign) and isinstance(
                        stmt.target, ast.Name
                    ):
                        if stmt.value is not None:
                            seen_default = True
                        elif seen_default:
                            bad.append(f"{path}:{node.name}.{stmt.target.id}")
    assert not bad, bad
