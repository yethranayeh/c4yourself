import ts from "typescript";

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Operators that bind looser than a property access or call. */
function hasLooseOperator(expression: ts.Expression): boolean {
  return (
    ts.isBinaryExpression(expression) ||
    ts.isConditionalExpression(expression) ||
    ts.isArrowFunction(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isTypeAssertionExpression(expression)
  );
}

/** Whether the expression binds looser than the property access, element access or call around it. */
function bindsLooserThanAccess(expression: ts.Expression): boolean {
  return (
    hasLooseOperator(expression) ||
    ts.isAwaitExpression(expression) ||
    ts.isYieldExpression(expression) ||
    ts.isPrefixUnaryExpression(expression) ||
    ts.isPostfixUnaryExpression(expression) ||
    ts.isTypeOfExpression(expression) ||
    ts.isVoidExpression(expression) ||
    ts.isDeleteExpression(expression)
  );
}

/** A short one-line form of the callee, with call and new arguments elided. */
export function renderCallee(expression: ts.Expression): string {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return `${renderCallee(expression.expression)}.${expression.name.text}`;
  }
  if (ts.isElementAccessExpression(expression)) {
    const key = renderCallee(expression.argumentExpression);
    return `${renderCallee(expression.expression)}[${key}]`;
  }
  if (ts.isCallExpression(expression) || ts.isNewExpression(expression)) {
    return `${renderCallee(expression.expression)}(...)`;
  }
  if (ts.isArrayLiteralExpression(expression)) {
    return "[...]";
  }
  if (ts.isObjectLiteralExpression(expression)) {
    return "{...}";
  }
  if (ts.isParenthesizedExpression(expression)) {
    const inner = expression.expression;
    const text = renderCallee(inner);
    return bindsLooserThanAccess(inner) ? `(${text})` : text;
  }
  return collapseWhitespace(expression.getText());
}
