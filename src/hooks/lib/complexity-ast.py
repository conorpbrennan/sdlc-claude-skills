"""Cognitive-complexity scorer and S5778 check.

Run as `python3 -I complexity-ast.py <file>`. Prints one JSON object:
  {"functions": [{"name", "start", "end", "score"}], "rules": {"s5778": [{"line", "calls"}]}}
or {"error": "syntax"} for a file that does not parse. Exits 0 in both cases.

Cognitive rules (after Sonar S3776). N is the current nesting level.
  R1. if, for, while, except handler, ternary: +1, plus N.
      A match statement: +1, plus N, once. Its cases add nothing; case
      bodies are scored at N+1. A guard's boolean operators count by R4.
  R2. elif and else: +1 each, no nesting bonus (the chain counts once per branch).
  R3. Each structure's body is scored at N+1.
  R4. A run of the same boolean operator: +1. Each change of operator: +1 more.
  R5. A nested function or lambda is scored inside its parent at N+1, and is
      also listed on its own, scored as if it stood alone.
  R6. A call to the function's own name (f(...) or self.f(...)): +1.
  R7. with, try, comprehensions and plain calls add nothing.

S5778 rule. Only in a file whose basename starts `test_` or ends `_test.py`:
  a `with pytest.raises(...)` whose body holds more than one call (a chained
  call, or a call with a nested call as argument) is reported, with the call
  count. One call with prepared arguments is not reported.
"""
import ast
import json
import os
import sys

KEY_ERROR = "error"
ERROR_SYNTAX = "syntax"
KEY_FUNCTIONS = "functions"
KEY_RULES = "rules"
KEY_S5778 = "s5778"
TEST_PREFIX = "test_"
TEST_SUFFIX = "_test.py"
RAISES_NAME = "raises"
PYTEST_NAME = "pytest"
SELF_NAME = "self"
FUNCTION_TYPES = (ast.FunctionDef, ast.AsyncFunctionDef)
# ast.Match exists only on Python 3.10 and later; None skips match scoring.
MATCH_TYPE = getattr(ast, "Match", None)
LOOP_TYPES = (ast.For, ast.AsyncFor, ast.While)
WITH_TYPES = (ast.With, ast.AsyncWith)
TRY_TYPES = tuple(t for t in (getattr(ast, "Try", None), getattr(ast, "TryStar", None)) if t)


def children_score(node, level, fn_name):
    """Sums the scores of a node's children at one nesting level.

    Args:
        node: AST node whose children are scored.
        level: Nesting level for the children.
        fn_name: Name of the function being scored, for the recursion rule.

    Returns:
        Integer score of all children.
    """
    return sum(score_node(c, level, fn_name) for c in ast.iter_child_nodes(node))


def body_score(nodes, level, fn_name):
    """Sums the scores of a list of statements at one nesting level.

    Args:
        nodes: List of AST statements.
        level: Nesting level for the statements.
        fn_name: Name of the function being scored.

    Returns:
        Integer score of the statements.
    """
    return sum(score_node(n, level, fn_name) for n in nodes)


def score_if(node, level, fn_name):
    """Scores an if statement and its elif/else chain (R1, R2, R3).

    Args:
        node: The ast.If at the head of the chain.
        level: Nesting level of the chain.
        fn_name: Name of the function being scored.

    Returns:
        Integer score of the whole chain.
    """
    total = 1 + level + score_node(node.test, level, fn_name)
    total += body_score(node.body, level + 1, fn_name)
    rest = node.orelse
    while len(rest) == 1 and isinstance(rest[0], ast.If):
        total += 1 + score_node(rest[0].test, level, fn_name)
        total += body_score(rest[0].body, level + 1, fn_name)
        rest = rest[0].orelse
    if rest:
        total += 1 + body_score(rest, level + 1, fn_name)
    return total


def score_try(node, level, fn_name):
    """Scores a try statement: each except handler is a structure (R1).

    Args:
        node: The ast.Try node.
        level: Nesting level of the try.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    total = body_score(node.body + node.orelse + node.finalbody, level, fn_name)
    for handler in node.handlers:
        total += 1 + level + body_score(handler.body, level + 1, fn_name)
    return total


def score_match(node, level, fn_name):
    """Scores a match statement once; cases add nothing (R1, R3, R4).

    Args:
        node: The ast.Match node.
        level: Nesting level of the match.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    total = 1 + level + score_node(node.subject, level, fn_name)
    for case in node.cases:
        if case.guard is not None:
            total += score_node(case.guard, level, fn_name)
        total += body_score(case.body, level + 1, fn_name)
    return total


def score_loop(node, level, fn_name):
    """Scores a for or while loop (R1, R3).

    Args:
        node: The ast.For, ast.AsyncFor or ast.While node.
        level: Nesting level of the loop.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    head = node.test if isinstance(node, ast.While) else node.iter
    total = 1 + level + score_node(head, level, fn_name)
    return total + body_score(node.body + node.orelse, level + 1, fn_name)


def score_ternary(node, level, fn_name):
    """Scores a conditional expression (R1, R3).

    Args:
        node: The ast.IfExp node.
        level: Nesting level of the expression.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    return 1 + level + children_score(node, level + 1, fn_name)


def score_bool(node, parent_op, fn_name):
    """Scores a boolean expression: one per operator sequence (R4).

    Args:
        node: The ast.BoolOp node.
        parent_op: Operator type of the BoolOp directly above, or None.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    op = type(node.op)
    total = 0 if parent_op == op else 1
    for value in node.values:
        if isinstance(value, ast.BoolOp):
            total += score_bool(value, op, fn_name)
        else:
            total += score_node(value, 0, fn_name)
    return total


def is_recursive_call(node, fn_name):
    """Tells whether a call targets the function being scored (R6).

    Args:
        node: The ast.Call node.
        fn_name: Name of the function being scored.

    Returns:
        True for f(...) or self.f(...).
    """
    func = node.func
    if isinstance(func, ast.Name):
        return func.id == fn_name
    return (isinstance(func, ast.Attribute) and func.attr == fn_name and
            isinstance(func.value, ast.Name) and func.value.id == SELF_NAME)


def score_call(node, level, fn_name):
    """Scores a call: +1 for recursion, then its children (R6).

    Args:
        node: The ast.Call node.
        level: Nesting level of the call.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    own = 1 if is_recursive_call(node, fn_name) else 0
    return own + children_score(node, level, fn_name)


def score_node(node, level, fn_name):
    """Scores one AST node and everything under it.

    Args:
        node: AST node.
        level: Current nesting level.
        fn_name: Name of the function being scored.

    Returns:
        Integer score.
    """
    if isinstance(node, ast.If):
        return score_if(node, level, fn_name)
    if isinstance(node, LOOP_TYPES):
        return score_loop(node, level, fn_name)
    if isinstance(node, TRY_TYPES):
        return score_try(node, level, fn_name)
    if isinstance(node, ast.IfExp):
        return score_ternary(node, level, fn_name)
    if isinstance(node, ast.BoolOp):
        return score_bool(node, None, fn_name)
    if isinstance(node, ast.Call):
        return score_call(node, level, fn_name)
    if MATCH_TYPE is not None and isinstance(node, MATCH_TYPE):
        return score_match(node, level, fn_name)
    if isinstance(node, FUNCTION_TYPES + (ast.Lambda,)):
        return children_score(node, level + 1, fn_name)
    return children_score(node, level, fn_name)


def score_function(node):
    """Scores one function as if it stood alone (R5).

    Args:
        node: ast.FunctionDef or ast.AsyncFunctionDef.

    Returns:
        Integer cognitive score of the body, nested functions included.
    """
    return body_score(node.body, 0, node.name)


def list_functions(tree):
    """Lists every function and method with its score.

    Args:
        tree: Parsed module.

    Returns:
        List of {name, start, end, score} dicts, ordered by start line.
    """
    found = [{"name": n.name, "start": n.lineno, "end": n.end_lineno, "score": score_function(n)}
             for n in ast.walk(tree) if isinstance(n, FUNCTION_TYPES)]
    return sorted(found, key=lambda f: (f["start"], f["name"]))


def is_test_file(path):
    """Tells whether a path names a pytest test file.

    Args:
        path: File path.

    Returns:
        True when the basename starts `test_` or ends `_test.py`.
    """
    base = os.path.basename(path)
    return base.startswith(TEST_PREFIX) or base.endswith(TEST_SUFFIX)


def is_raises_with(node):
    """Tells whether a with statement opens pytest.raises (S5778).

    Args:
        node: ast.With or ast.AsyncWith.

    Returns:
        True when any context manager is pytest.raises(...) or raises(...).
    """
    for item in node.items:
        call = item.context_expr
        if not isinstance(call, ast.Call):
            continue
        func = call.func
        if isinstance(func, ast.Name) and func.id == RAISES_NAME:
            return True
        if (isinstance(func, ast.Attribute) and func.attr == RAISES_NAME and
                isinstance(func.value, ast.Name) and func.value.id == PYTEST_NAME):
            return True
    return False


def check_s5778(tree):
    """Finds pytest.raises blocks whose body holds more than one call.

    Args:
        tree: Parsed module.

    Returns:
        List of {line, calls} dicts, ordered by line.
    """
    hits = []
    for node in ast.walk(tree):
        if isinstance(node, WITH_TYPES) and is_raises_with(node):
            calls = sum(isinstance(c, ast.Call) for stmt in node.body for c in ast.walk(stmt))
            if calls > 1:
                hits.append({"line": node.lineno, "calls": calls})
    return sorted(hits, key=lambda h: h["line"])


def analyse(path):
    """Parses a file and builds the result object.

    Args:
        path: Python file path.

    Returns:
        The result dict, or {"error": "syntax"} when the file does not parse.
    """
    with open(path, encoding="utf-8") as handle:
        source = handle.read()
    try:
        tree = ast.parse(source)
    except (SyntaxError, ValueError):
        return {KEY_ERROR: ERROR_SYNTAX}
    s5778 = check_s5778(tree) if is_test_file(path) else []
    return {KEY_FUNCTIONS: list_functions(tree), KEY_RULES: {KEY_S5778: s5778}}


def main(argv):
    """Entry point: prints the JSON result for argv[1].

    Args:
        argv: Command line; argv[1] is the file path.

    Returns:
        Process exit code (0 on success, 2 on a usage or read error).
    """
    if len(argv) != 2:
        return 2
    try:
        print(json.dumps(analyse(argv[1])))
    except OSError:
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
