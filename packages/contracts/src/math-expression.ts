export type MathExpression =
  | { kind: 'number'; value: number }
  | { kind: 'variable'; name: string }
  | { kind: 'unary'; operator: '+' | '-'; operand: MathExpression }
  | { kind: 'binary'; operator: string; left: MathExpression; right: MathExpression }
  | { kind: 'function'; name: string; args: MathExpression[] };

export function variableNames(text: string) {
  return [
    ...new Set(
      Array.from(text.matchAll(/\{\{([A-Za-z][A-Za-z0-9_]{0,63})\}\}/g), match => match[1]!)
    ),
  ];
}

const functions = new Map<
  string,
  { min: number; max: number; run: (...values: number[]) => number }
>([
  ['sqrt', { min: 1, max: 1, run: Math.sqrt }],
  ['round', { min: 1, max: 1, run: Math.round }],
  ['abs', { min: 1, max: 1, run: Math.abs }],
  ['min', { min: 1, max: 32, run: Math.min }],
  ['max', { min: 1, max: 32, run: Math.max }],
]);

/** Parse a bounded arithmetic expression. No code, property access or implicit coercion. */
export function parseMathExpression(text: string): MathExpression {
  if (text.length > 2048) throw new Error('Expression is too long');
  const tokens: string[] = [];
  const pattern =
    /\s*(\{\{[A-Za-z][A-Za-z0-9_]{0,63}\}\}|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-z]+|[+\-*/%^(),])/y;
  let end = 0;
  while (end < text.length && text.slice(end).trim()) {
    pattern.lastIndex = end;
    const match = pattern.exec(text);
    if (!match?.[1]) throw new Error('Invalid expression token');
    tokens.push(match[1]);
    if (tokens.length > 256) throw new Error('Expression has too many tokens');
    end = pattern.lastIndex;
  }
  let cursor = 0;
  const peek = () => tokens[cursor];
  function take(expected?: string) {
    const token = tokens[cursor++];
    if (!token || (expected && token !== expected))
      throw new Error(`Expected ${expected ?? 'expression'}`);
    return token;
  }
  function atom(): MathExpression {
    const token = take();
    if (token === '(') {
      const value = expression(0);
      take(')');
      return value;
    }
    if (token === '+' || token === '-')
      return { kind: 'unary', operator: token, operand: expression(3) };
    if (token.startsWith('{{')) return { kind: 'variable', name: token.slice(2, -2) };
    if (/^(?:\d|\.)/.test(token)) {
      const value = Number(token);
      if (!Number.isFinite(value)) throw new Error('Numeric literal must be finite');
      return { kind: 'number', value };
    }
    const fn = functions.get(token);
    if (!fn) throw new Error('Unknown mathematical function');
    take('(');
    const args = [expression(0)];
    while (peek() === ',') {
      take(',');
      args.push(expression(0));
    }
    take(')');
    if (args.length < fn.min || args.length > fn.max)
      throw new Error('Invalid function argument count');
    return { kind: 'function', name: token, args };
  }
  function expression(min: number): MathExpression {
    let left = atom();
    for (;;) {
      const operator = peek();
      const precedence =
        operator === '^'
          ? 3
          : operator === '*' || operator === '/' || operator === '%'
            ? 2
            : operator === '+' || operator === '-'
              ? 1
              : 0;
      if (!operator || !precedence || precedence < min) return left;
      take();
      const right = expression(precedence + (operator === '^' ? 0 : 1));
      left = { kind: 'binary', operator, left, right };
    }
  }
  const result = expression(0);
  if (cursor !== tokens.length) throw new Error('Unexpected expression token');
  return result;
}

export function evaluateMathExpression(
  expression: MathExpression,
  inputs: Readonly<Record<string, unknown>>
): number {
  function compute(node: MathExpression): number {
    let value: unknown;
    switch (node.kind) {
      case 'number':
        value = node.value;
        break;
      case 'variable':
        value = inputs[`variable:${node.name}`];
        break;
      case 'unary':
        value = node.operator === '-' ? -compute(node.operand) : compute(node.operand);
        break;
      case 'function':
        value = functions.get(node.name)!.run(...node.args.map(compute));
        break;
      case 'binary': {
        const left = compute(node.left),
          right = compute(node.right);
        switch (node.operator) {
          case '+':
            value = left + right;
            break;
          case '-':
            value = left - right;
            break;
          case '*':
            value = left * right;
            break;
          case '/':
            value = left / right;
            break;
          case '%':
            value = left % right;
            break;
          case '^':
            value = left ** right;
            break;
        }
      }
    }
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error('Mathematical expression requires finite numeric values and results');
    return value;
  }
  return compute(expression);
}
