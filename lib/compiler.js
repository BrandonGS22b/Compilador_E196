// Mini compilador en 4 pasos: léxico -> sintáctico -> semántico -> ejecución.
// Lenguaje:  x = 5 | print expr | if cond then ... else ... endif
//
// Cada fase, además de su resultado, devuelve una lista de "events": los pasos
// que dio al trabajar. La interfaz los reproduce uno por uno para mostrar
// cómo se va llenando la tabla de tokens, el árbol y la tabla de símbolos.

const KEYWORDS = { if: 'IF', then: 'THEN', else: 'ELSE', endif: 'ENDIF', print: 'PRINT', true: 'TRUE', false: 'FALSE' };

// Patrones de los tokens (el orden importa: "==" antes que "=", "<=" antes que "<")
const SPEC = [
  ['COMMENT', /#[^\n]*/], ['NEWLINE', /\n/], ['WS', /[ \t\r]+/],
  ['NUMBER', /\d+(\.\d+)?/], ['STRING', /"[^"\n]*"/], ['ID', /[A-Za-z_]\w*/],
  ['EQ', /==/], ['NEQ', /!=/], ['LTE', /<=/], ['GTE', />=/],
  ['LT', /</], ['GT', />/], ['ASSIGN', /=/],
  ['PLUS', /\+/], ['MINUS', /-/], ['TIMES', /\*/], ['DIV', /\//],
  ['LPAR', /\(/], ['RPAR', /\)/],
  //['AT', /@/],
  
];

const group = (category, types) => Object.fromEntries(types.map((t) => [t, { category }]));
export const TOKEN_INFO = {
  ...group('Identificador', ['ID']),
  ...group('Literal', ['NUMBER', 'STRING']),
  ...group('Palabra reservada', ['IF', 'THEN', 'ELSE', 'ENDIF', 'PRINT', 'TRUE', 'FALSE']),
  ...group('Asignación', ['ASSIGN']),
  ...group('Operador aritmético', ['PLUS', 'MINUS', 'TIMES', 'DIV']),
  ...group('Operador de comparación', ['EQ', 'NEQ', 'LT', 'GT', 'LTE', 'GTE']),
  ...group('Delimitador', ['LPAR', 'RPAR'/*,'AT'*/]),
  ...group('Fin de archivo', ['EOF']),
};

export const GRAMMAR = [
  { key: 'programa', lhs: 'programa', rhs: 'bloque' },
  { key: 'bloque', lhs: 'bloque', rhs: 'instrucción*' },
  { key: 'instruccion', lhs: 'instrucción', rhs: "ID '=' expr   |   'print' expr   |   'if' expr 'then' bloque ['else' bloque] 'endif'" },
  { key: 'expr', lhs: 'expr', rhs: 'suma ( ( == | != | < | > | <= | >= ) suma )*' },
  { key: 'suma', lhs: 'suma', rhs: 'término ( ( + | - ) término )*' },
  { key: 'term', lhs: 'término', rhs: 'unario ( ( * | / ) unario )*' },
  { key: 'unario', lhs: 'unario', rhs: "'-' unario   |   primario" },
  { key: 'primario', lhs: 'primario', rhs: "NUMBER | STRING | TRUE | FALSE | ID | '(' expr ')'" },
];

const q = (s) => `«${s}»`;

// ───────────── 1. ANÁLISIS LÉXICO ─────────────
function explainToken(t) {
  const w = q(t.text);
  if (t.type === 'EOF') return { title: 'Fin del archivo', text: 'Ya no queda texto por leer. Se agrega el token especial EOF para que el analizador sintáctico sepa dónde termina el programa.' };
  if (t.keyword) return { title: `Palabra reservada ${w}`, text: `Se leyó ${w}. Tiene forma de identificador, pero está en la lista de palabras reservadas del lenguaje; por eso el token es ${t.type} y no ID.` };
  switch (t.type) {
    case 'ID': return { title: `Identificador ${w}`, text: `Se leyó ${w}: empieza con una letra o _ y sigue con letras, dígitos o _. No es palabra reservada, así que es un nombre de variable (token ID).` };
    case 'NUMBER': return { title: `Número ${w}`, text: `Se leyeron uno o más dígitos (con parte decimal opcional): token NUMBER. Todavía no se calcula nada, solo se reconoce el texto.` };
    case 'STRING': return { title: `Texto ${w}`, text: 'Todo lo que está entre comillas dobles, en la misma línea, forma un solo token STRING.' };
    case 'EQ': case 'NEQ': case 'LTE': case 'GTE':
      return { title: `Operador ${w}`, text: `Se leyó ${w} como un solo token (${t.type}). Las reglas de dos caracteres se prueban antes que las de uno; si no, se habría partido en dos tokens.` };
    default: return { title: `${TOKEN_INFO[t.type].category} ${w}`, text: `Se leyó el símbolo ${w}: token ${t.type}.` };
  }
}

export function lex(src) {
  const tokens = [], errors = [], events = [];
  const rules = SPEC.map(([type, re]) => [type, new RegExp(re.source, 'y')]);
  let pos = 0, line = 1, col = 1;

  const fail = (from, to, msg, hint) => {
    const error = { phase: 'léxico', line, col, from, to, msg };
    errors.push(error);
    events.push({ kind: 'error', error, from, to, title: 'Error léxico', text: `${msg}. ${hint}` });
    col += to - from; pos = to;
  };

  while (pos < src.length) {
    let hit = null;
    for (const [type, re] of rules) {
      re.lastIndex = pos;
      const m = re.exec(src);
      if (m) { hit = [type, m[0]]; break; }
    }
    if (!hit) {
      const ch = src[pos];
      if (ch === '"') {
        let end = src.indexOf('\n', pos); if (end < 0) end = src.length;
        fail(pos, end, 'Cadena de texto sin cerrar', 'Falta la comilla " de cierre antes del fin de la línea.');
      } else if (ch === '!') {
        fail(pos, pos + 1, "'!' solo es válido como parte de '!='", "Usa '!=' para \"distinto de\".");
      } else {
        fail(pos, pos + 1, `Carácter no válido '${ch}'`, 'Ninguna regla de token reconoce este carácter; el lexer no sabe qué hacer con él.');
      }
      continue;
    }
    const [type, text] = hit;
    if (type === 'NEWLINE') { line++; col = 1; pos++; continue; }
    if (type === 'NUMBER' && /[A-Za-z_]/.test(src[pos + text.length] || '')) {
      const tail = /\w*/y; tail.lastIndex = pos + text.length;
      const end = pos + text.length + tail.exec(src)[0].length;
      fail(pos, end, `'${src.slice(pos, end)}' no es válido: un nombre no puede empezar con un número`, 'Empieza el nombre con una letra o con _.');
      continue;
    }
    if (type !== 'WS' && type !== 'COMMENT') {
      const keyword = type === 'ID' && KEYWORDS[text];
      const tt = keyword || type;
      const token = { type: tt, text, line, col, from: pos, to: pos + text.length, category: TOKEN_INFO[tt].category, keyword: !!keyword };
      tokens.push(token);
      events.push({ kind: 'token', token, from: token.from, to: token.to, ...explainToken(token) });
    }
    pos += text.length; col += text.length;
  }
  const eof = { type: 'EOF', text: '', line, col, from: src.length, to: src.length, category: 'Fin de archivo', keyword: false };
  tokens.push(eof);
  events.push({ kind: 'token', token: eof, from: eof.from, to: eof.to, ...explainToken(eof) });
  return { tokens, errors, events };
}

// ───────────── 2. ANÁLISIS SINTÁCTICO (descenso recursivo -> árbol) ─────────────
const ruleOf = (n) => {
  switch (n.type) {
    case 'Program': return 'programa';
    case 'Assign': case 'Print': case 'If': return 'instruccion';
    case 'Unary': return 'unario';
    case 'Bin': return ['*', '/'].includes(n.op) ? 'term' : ['+', '-'].includes(n.op) ? 'suma' : 'expr';
    default: return 'primario';
  }
};

function explainNode(n) {
  switch (n.type) {
    case 'Num': return { title: `Número ${n.value}`, text: `El token NUMBER ${q(n.value)} se convierte en una hoja del árbol (primario → NUMBER). Las hojas se crean primero; luego otros nodos las agrupan.` };
    case 'Str': return { title: `Texto "${n.value}"`, text: 'El token STRING pasa a ser una hoja del árbol (primario → STRING).' };
    case 'Bool': return { title: `Booleano ${n.value}`, text: `La palabra reservada ${n.value ? 'true' : 'false'} es una hoja del árbol (primario → TRUE | FALSE).` };
    case 'Var': return { title: `Variable ${n.name}`, text: `El identificador ${q(n.name)} usado dentro de una expresión es una hoja (primario → ID). El sintáctico no revisa si existe; eso lo hace el semántico.` };
    case 'Unary': return { title: 'Negativo', text: 'El signo - delante de un valor crea un nodo con un solo hijo: el valor que se niega (unario → \'-\' unario).' };
    case 'Bin': {
      const note = ['*', '/'].includes(n.op) ? 'La multiplicación y la división se agrupan primero (mayor precedencia).'
        : ['+', '-'].includes(n.op) ? 'La suma y la resta se agrupan después de * y /.'
        : 'Las comparaciones tienen la menor precedencia: se agrupan al final, cuando ambos lados ya están construidos.';
      return { title: `Operación ${n.op}`, text: `Se unen dos subárboles con el operador ${q(n.op)} (izquierda y derecha). ${note}` };
    }
    case 'Assign': return { title: `Asignación a ${n.name}`, text: `Regla instrucción → ID '=' expr. Se une el nombre ${q(n.name)} con el árbol de la expresión que ya está construido.` };
    case 'Print': return { title: 'Instrucción print', text: "Regla instrucción → 'print' expr. Un nodo print que tiene como hijo la expresión a mostrar." };
    case 'If': return { title: 'Instrucción if', text: `Regla instrucción → 'if' expr 'then' bloque ['else' bloque] 'endif'. Se agrupan la condición, la rama then${n.else.length ? ' y la rama else' : ''} bajo un solo nodo.` };
    case 'Program': return { title: 'Programa completo', text: 'Todas las instrucciones del nivel superior quedan como hijas de la raíz. El árbol está terminado.' };
    default: return { title: 'Nodo', text: '' };
  }
}

export function parse(tokens) {
  let i = 0, nid = 0;
  const errors = [], events = [];
  const peek = () => tokens[i];
  const is = (...types) => types.includes(peek().type);
  const found = (t) => (t.type === 'EOF' ? 'el fin del programa' : `'${t.text}'`);

  // Registra un error y NO lanza: el parser sigue para poder reportar varios errores.
  const report = (t, msg, hint = '') => {
    const last = errors[errors.length - 1];
    if (last && last.line === t.line && last.col === t.col) return; // mismo lugar: no repetir
    const error = { phase: 'sintáctico', line: t.line, col: t.col, from: t.from, to: t.to, msg };
    errors.push(error);
    events.push({ kind: 'error', error, from: t.from, to: t.to, title: 'Error sintáctico', text: `${msg}. ${hint}`.trim() });
  };

  // Si falta el token esperado se avisa y se sigue como si hubiera estado ahí.
  const eat = (type, what, hint) => {
    const t = peek();
    if (t.type === type) { i++; return t; }
    report(t, `Se esperaba ${what} y se encontró ${found(t)}`, hint);
    return null;
  };

  // start = índice del primer token del nodo; at = token donde se reportan errores del nodo.
  const node = (type, start, props, at = tokens[start]) => {
    const first = tokens[start];
    const n = { id: nid++, type, line: at.line, col: at.col, from: first.from, to: i > start ? tokens[i - 1].to : first.to, ...props };
    if (type !== 'Error') events.push({ kind: 'node', node: n, from: n.from, to: n.to, rule: ruleOf(n), ...explainNode(n) });
    return n;
  };

  const block = (nested) => {
    const out = [];
    while (!is('EOF')) {
      if (is('ELSE', 'ENDIF')) {
        if (nested) break;
        report(peek(), `${found(peek())} no tiene un 'if' que lo abra`, "Cada 'else' y 'endif' debe pertenecer a un 'if' anterior.");
        i++; continue;
      }
      const s = stmt();
      if (s) out.push(s);
    }
    return out;
  };

  function stmt() {
    const s = i, t = peek();
    if (is('ID')) {
      i++; eat('ASSIGN', "'='", `Una asignación se escribe  ${t.text} = valor.`);
      const value = expr();
      return node('Assign', s, { name: t.text, value });
    }
    if (is('PRINT')) { i++; return node('Print', s, { value: expr() }); }
    if (is('IF')) {
      i++;
      const cond = expr();
      eat('THEN', "'then'", "La condición del if debe ir seguida de 'then'.");
      const thenB = block(true);
      let elseB = [];
      if (is('ELSE')) { i++; elseB = block(true); }
      eat('ENDIF', "'endif'", "Todo 'if' se cierra con 'endif'.");
      return node('If', s, { cond, then: thenB, else: elseB });
    }
    report(t, `Una instrucción no puede empezar con ${found(t)}`, "Debe empezar con un nombre de variable, 'print' o 'if'.");
    i++; // siempre se avanza al menos un token para no quedar en un ciclo
    while (!is('EOF', 'ID', 'PRINT', 'IF', 'ELSE', 'ENDIF')) i++; // modo pánico: se salta hasta la siguiente instrucción
    return null;
  }

  // Precedencia: comparación < suma/resta < multiplicación/división < negativo
  const binary = (next, ops) => () => {
    const s = i;
    let left = next();
    while (is(...ops)) { const op = tokens[i++]; const right = next(); left = node('Bin', s, { op: op.text, left, right }, op); }
    return left;
  };
  const unary = () => {
    const s = i;
    if (is('MINUS')) { i++; return node('Unary', s, { op: '-', arg: unary() }); }
    return primary();
  };
  const mul = binary(unary, ['TIMES', 'DIV']);
  const add = binary(mul, ['PLUS', 'MINUS']);
  const expr = binary(add, ['EQ', 'NEQ', 'LT', 'GT', 'LTE', 'GTE']);

  function primary() {
    const s = i, t = tokens[i];
    if (is('NUMBER')) { i++; return node('Num', s, { value: parseFloat(t.text) }); }
    if (is('STRING')) { i++; return node('Str', s, { value: t.text.slice(1, -1) }); }
    if (is('TRUE', 'FALSE')) { i++; return node('Bool', s, { value: t.type === 'TRUE' }); }
    if (is('ID')) { i++; return node('Var', s, { name: t.text }); }
    if (is('LPAR')) { i++; const e = expr(); eat('RPAR', "')'", "Cada '(' necesita su ')'."); return e; }
    report(t, `Se esperaba una expresión y se encontró ${found(t)}`, 'Aquí debe ir un número, texto, true/false, una variable o algo entre paréntesis.');
    return node('Error', s, {}); // no consume el token: lo procesará la siguiente instrucción
  }

  const body = block(false);
  const ast = node('Program', 0, { body }, tokens[0]);
  return { ast, errors, events };
}

// ───────────── 3. ANÁLISIS SEMÁNTICO (tabla de símbolos + tipos) ─────────────
export function analyze(ast) {
  const errors = [], warnings = [], events = [], symbols = new Map();
  const snap = () => [...symbols.values()].map((s) => ({ ...s, refs: [...s.refs] }));
  const emit = (kind, n, title, text, focus = null) => events.push({ kind, from: n.from, to: n.to, title, text, symbols: snap(), focus });
  const err = (n, msg, hint = '') => {
    errors.push({ phase: 'semántico', line: n.line, col: n.col, from: n.from, to: n.to, msg });
    emit('error', n, 'Error semántico', `${msg}. ${hint}`.trim());
  };
  const warn = (n, msg, hint = '') => {
    warnings.push({ phase: 'advertencia', line: n.line, col: n.col, from: n.from, to: n.to, msg });
    emit('warning', n, 'Advertencia', `${msg}. ${hint}`.trim());
  };
  const COMPARE = ['==', '!=', '<', '>', '<=', '>='];

  // defined = variables que ya tienen valor seguro en este punto del programa
  function typeOf(n, defined) {
    switch (n.type) {
      case 'Num': return 'number';
      case 'Str': return 'string';
      case 'Bool': return 'boolean';
      case 'Var': {
        const s = symbols.get(n.name);
        if (!s) { err(n, `La variable '${n.name}' se usa sin haber sido declarada`, `Asígnale un valor antes, por ejemplo  ${n.name} = 0.`); return 'error'; }
        s.refs.push(n.line);
        if (!defined.has(n.name)) {
          err(n, `La variable '${n.name}' podría no tener valor aquí`, "Solo se asigna dentro de una rama del if; si esa rama no se ejecuta, la variable quedaría vacía.");
          return 'error';
        }
        emit('use', n, `Uso de ${q(n.name)}`, `Se busca ${q(n.name)} en la tabla de símbolos: existe y es de tipo ${s.type}. Se anota la línea ${n.line} en "Usada en líneas".`, n.name);
        return s.type;
      }
      case 'Unary': {
        const t = typeOf(n.arg, defined);
        if (t === 'error') return 'error';
        if (t !== 'number') { err(n, `El operador '-' solo se aplica a números, no a ${t}`); return 'error'; }
        emit('type', n, `Negativo: -${t} → number`, 'El operador - exige un número y produce un número.');
        return 'number';
      }
      case 'Bin': {
        const l = typeOf(n.left, defined), r = typeOf(n.right, defined);
        if (l === 'error' || r === 'error') return 'error';
        const ok = (res, why) => { emit('type', n, `${l} ${n.op} ${r} → ${res}`, why); return res; };
        if (n.op === '+') {
          if (l === r && l === 'number') return ok('number', 'Suma de dos números: el resultado es un número.');
          if (l === r && l === 'string') return ok('string', 'Dos textos con +: se concatenan y el resultado es un texto.');
          err(n, `No se puede sumar ${l} con ${r}`, 'El + solo une dos números o dos textos del mismo tipo.'); return 'error';
        }
        if (COMPARE.includes(n.op)) {
          const ordered = ['<', '>', '<=', '>='].includes(n.op);
          if (l !== r) { err(n, `No se puede comparar ${l} con ${r}`, 'Los dos lados de una comparación deben tener el mismo tipo.'); return 'error'; }
          if (ordered && l !== 'number') { err(n, `El operador '${n.op}' solo compara números, no ${l}`); return 'error'; }
          return ok('boolean', `Comparar dos valores del mismo tipo (${l}) produce un boolean: verdadero o falso.`);
        }
        if (l !== 'number' || r !== 'number') { err(n, `El operador '${n.op}' requiere números, pero recibió ${l} y ${r}`); return 'error'; }
        if (n.op === '/' && n.right.type === 'Num' && n.right.value === 0) { err(n, 'División entre cero', 'El divisor es la constante 0.'); return 'error'; }
        return ok('number', `El operador ${n.op} exige dos números y produce un número.`);
      }
      default: return 'error';
    }
  }

  function check(stmts, defined) {
    let cur = new Set(defined);
    for (const s of stmts) {
      if (s.type === 'Assign') {
        const t = typeOf(s.value, cur); // primero la expresión, luego se declara
        const prev = symbols.get(s.name);
        if (!prev) {
          symbols.set(s.name, { name: s.name, type: t, line: s.line, col: s.col, from: s.from, to: s.to, refs: [] });
          emit('declare', s, `Se declara ${q(s.name)}`, `${q(s.name)} aparece por primera vez: se agrega una fila a la tabla de símbolos con el tipo de su valor (${t}) y la línea ${s.line}.`, s.name);
        } else if (t !== 'error' && prev.type !== 'error' && prev.type !== t) {
          err(s, `'${s.name}' es ${prev.type} y no puede recibir un valor ${t}`, 'Una variable mantiene el mismo tipo durante todo el programa.');
        } else {
          emit('assign', s, `Nueva asignación a ${q(s.name)}`, `${q(s.name)} ya estaba en la tabla como ${prev.type}; el nuevo valor es ${t}. Los tipos coinciden, es válido.`, s.name);
        }
        cur.add(s.name);
      } else if (s.type === 'Print') {
        const t = typeOf(s.value, cur);
        if (t !== 'error') emit('print', s, 'Instrucción print', `Se calculó el tipo de la expresión (${t}). Cualquier tipo se puede imprimir.`);
      } else if (s.type === 'If') {
        const t = typeOf(s.cond, cur);
        if (t === 'boolean') emit('cond', s.cond, 'Condición del if', 'La condición es boolean: es correcto. Ahora se revisa cada rama.');
        else if (t !== 'error') err(s.cond, `La condición del if debe ser booleana, no ${t}`, 'Usa una comparación, por ejemplo  x > 0.');
        const a = check(s.then, cur), b = check(s.else, cur);
        const both = new Set([...a].filter((x) => b.has(x)));
        const partial = [...new Set([...a, ...b])].filter((x) => !both.has(x));
        if (partial.length) emit('info', s, 'Fin del if', `Solo ${partial.map(q).join(', ')} se asigna en una de las ramas, así que después del if no se considera seguro usarla. Solo valen las variables que ambas ramas asignan.`);
        cur = both;
      }
    }
    return cur;
  }

  check(ast.body, new Set());
  for (const s of symbols.values()) {
    if (!s.refs.length && s.type !== 'error') warn(s, `La variable '${s.name}' recibe un valor pero nunca se usa`, 'No afecta al resultado; quizá sobra.');
  }
  return { symbols: snap(), errors, warnings, events };
}

// ───────────── 4. EJECUCIÓN (intérprete del árbol) ─────────────
export function run(ast) {
  const env = {}, out = [];
  const show = (v) => String(v);
  const ev = (n) => {
    switch (n.type) {
      case 'Num': case 'Str': case 'Bool': return n.value;
      case 'Var': return env[n.name];
      case 'Unary': return -ev(n.arg);
      case 'Bin': {
        const a = ev(n.left), b = ev(n.right);
        switch (n.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': if (b === 0) throw { phase: 'ejecución', line: n.line, col: n.col, from: n.from, to: n.to, msg: 'División entre cero' }; return a / b;
          case '==': return a === b; case '!=': return a !== b;
          case '<': return a < b; case '>': return a > b; case '<=': return a <= b; default: return a >= b;
        }
      }
    }
  };
  const exec = (stmts) => {
    for (const s of stmts) {
      if (s.type === 'Assign') env[s.name] = ev(s.value);
      else if (s.type === 'Print') out.push(show(ev(s.value)));
      else exec(ev(s.cond) ? s.then : s.else);
    }
  };
  try { exec(ast.body); return { output: out, errors: [] }; }
  catch (e) { if (e.phase) return { output: out, errors: [e] }; throw e; }
}

// ───────────── Pipeline completo ─────────────
// Cada fase solo corre si la anterior terminó sin errores.
export function compile(src) {
  const status = { lexico: 'skipped', sintactico: 'skipped', semantico: 'skipped', ejecucion: 'skipped' };
  const res = {
    tokens: [], ast: null, symbols: [], output: [], errors: [], warnings: [],
    trace: { lexico: [], sintactico: [], semantico: [] }, status,
  };
  const phase = (key, errors) => { status[key] = errors.length ? 'error' : 'ok'; res.errors.push(...errors); return !errors.length; };

  const lx = lex(src);
  res.tokens = lx.tokens;
  res.trace.lexico = lx.events;
  if (!phase('lexico', lx.errors)) return res;

  const ps = parse(lx.tokens);
  res.ast = ps.ast; // con errores sintácticos el árbol queda incompleto, pero se muestra igual
  res.trace.sintactico = ps.events;
  if (!phase('sintactico', ps.errors)) return res;

  const sm = analyze(ps.ast);
  res.symbols = sm.symbols;
  res.warnings = sm.warnings;
  res.trace.semantico = sm.events;
  if (!phase('semantico', sm.errors)) return res;

  const rn = run(ps.ast);
  res.output = rn.output;
  phase('ejecucion', rn.errors);
  return res;
}
