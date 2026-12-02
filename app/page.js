'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { compile, GRAMMAR } from '../lib/compiler';

const EXAMPLES = {
  'Programa correcto': `# Programa correcto
edad = 20
limite = 18
if edad >= limite then
  print "Mayor de edad"
else
  print "Menor de edad"
endif
total = (edad + 5) * 2
print total`,
  'Precedencia': `# La multiplicación se agrupa antes que la suma
r = 2 + 3 * 4
print r
print (2 + 3) * 4`,
  'Error léxico': `x = 10 @ 5
2abc = 4
print x`,
  'Error sintáctico': `x = 7
if x > 3
  print x
endif
y = (x + 2
print y`,
  'Error semántico': `precio = 100
nombre = "Ana"
total = precio + nombre
print cantidad
if precio then
  print "ok"
endif`,
  'Variable en un if': `edad = 20
if edad > 18 then
  mensaje = "adulto"
endif
print mensaje`,
};

const PHASES = [
  { key: 'lexico', name: 'Léxico', hint: 'Convierte el texto en tokens' },
  { key: 'sintactico', name: 'Sintáctico', hint: 'Construye el árbol' },
  { key: 'semantico', name: 'Semántico', hint: 'Revisa tipos y variables' },
  { key: 'ejecucion', name: 'Ejecución', hint: 'Corre el programa' },
];
const ORDER = PHASES.map((p) => p.key);
const STATUS_TEXT = { ok: 'Correcto', error: 'Con errores', skipped: 'Omitido' };

const INTRO = {
  lexico: 'El analizador léxico lee el texto de izquierda a derecha y lo corta en tokens: la unidad mínima con significado (palabras reservadas, nombres, números, símbolos). En cada paso, el trozo resaltado en el código se convierte en una fila nueva de la tabla.',
  sintactico: 'El analizador sintáctico comprueba que los tokens respeten la gramática y construye el árbol de abajo hacia arriba: primero las hojas (números, variables) y luego los nodos que las unen (operaciones, asignaciones, if). Cada paso agrega una pieza.',
  semantico: 'El analizador semántico recorre el árbol y comprueba que el programa tenga sentido: variables declaradas, tipos compatibles, condiciones booleanas. La tabla de símbolos se llena cuando una variable aparece por primera vez.',
};
const KIND_LABEL = {
  token: 'Token reconocido', error: 'Error', node: 'Pieza del árbol', declare: 'Se declara una variable',
  assign: 'Reasignación', use: 'Uso de variable', type: 'Tipo calculado', cond: 'Condición', print: 'Instrucción', info: 'Nota', warning: 'Advertencia',
};
const NEXT_LABEL = { sintactico: 'Continuar con el análisis sintáctico →', semantico: 'Continuar con el análisis semántico →', ejecucion: 'Ver la salida del programa →' };

// ── Árbol sintáctico dibujado como texto ──
const label = (n) => ({
  Program: 'Programa', Group: n.title, Assign: `Asignación  ${n.name}`, Print: 'print', If: 'if',
  Bin: `Operación  ${n.op}`, Unary: 'Negativo', Num: `Número  ${n.value}`, Str: `Texto  "${n.value}"`,
  Bool: `Booleano  ${n.value}`, Var: `Variable  ${n.name}`, Error: '⚠ Expresión faltante',
}[n.type]);

const kids = (n) => {
  switch (n.type) {
    case 'Program': case 'Group': return n.body;
    case 'Assign': case 'Print': return [n.value];
    case 'Unary': return [n.arg];
    case 'Bin': return [n.left, n.right];
    case 'If': return [
      { type: 'Group', title: 'condición', body: [n.cond] },
      { type: 'Group', title: 'then', body: n.then },
      ...(n.else.length ? [{ type: 'Group', title: 'else', body: n.else }] : []),
    ];
    default: return [];
  }
};

// Hijos "reales" (sin los grupos de dibujo): sirven para saber quién es padre de quién.
const realKids = (n) => (n.type === 'If' ? [n.cond, ...n.then, ...n.else] : kids(n));

function draw(n, pre = '', last = true, root = true) {
  const k = kids(n);
  const next = root ? '' : pre + (last ? '   ' : '│  ');
  const head = root ? '' : pre + (last ? '└─ ' : '├─ ');
  return [{ head, text: label(n), id: n.id, type: n.type }, ...k.flatMap((c, i) => draw(c, next, i === k.length - 1, false))];
}

const uniq = (arr) => [...new Set(arr)].sort((a, b) => a - b);

function getErrorGuide(msg = '') {
  let m;
  if (msg.includes('Cadena de texto sin cerrar')) {
    return {
      why: 'Abriste unas comillas dobles " pero terminó la línea sin cerrarlas.',
      fix: 'Cierra el texto con comillas dobles en la misma línea.',
      example: 'nombre = "Ana"',
    };
  }
  if (msg.includes("'!' solo es válido")) {
    return {
      why: 'El signo ! por sí solo no es un operador válido en este lenguaje.',
      fix: 'Úsalo junto con = para formar el operador de desigualdad !=.',
      example: 'if x != 0 then',
    };
  }
  if (msg.includes('Carácter no válido')) {
    return {
      why: 'El analizador léxico encontró un símbolo que no forma parte del lenguaje.',
      fix: 'Elimina ese carácter o reemplázalo por un operador válido (+, -, *, /, =, ==, !=, <, >).',
      example: 'x = 10 + 5',
    };
  }
  if (msg.includes('un nombre no puede empezar con un número')) {
    return {
      why: 'Los nombres de variables no pueden comenzar con dígitos.',
      fix: 'Empieza el identificador con una letra o guion bajo (_).',
      example: 'var2 = 4',
    };
  }
  if (msg.includes("no tiene un 'if' que lo abra")) {
    return {
      why: 'Apareció un else o endif suelto sin un bloque if abierto previamente.',
      fix: 'Abre primero el condicional con if <condición> then antes de cerrarlo.',
      example: 'if x > 0 then\n  print x\nendif',
    };
  }
  if (msg.includes("Se esperaba '='")) {
    return {
      why: 'Después de un nombre de variable al inicio de línea debe ir una asignación con =.',
      fix: 'Escribe = seguido del valor o expresión para la variable.',
      example: 'x = 10',
    };
  }
  if (msg.includes("Se esperaba 'then'")) {
    return {
      why: 'Toda condición de un if necesita la palabra clave then para iniciar su bloque.',
      fix: 'Agrega then inmediatamente después de la condición.',
      example: 'if x > 3 then',
    };
  }
  if (msg.includes("Se esperaba 'endif'")) {
    return {
      why: 'Se abrió un bloque if pero faltó cerrarlo con endif.',
      fix: 'Añade endif al final del bloque condicional.',
      example: 'if x > 3 then\n  print x\nendif',
    };
  }
  if (msg.includes("Se esperaba ')'")) {
    return {
      why: 'Abriste un paréntesis ( que nunca se cerró.',
      fix: 'Cierra el paréntesis con ) al terminar la subexpresión.',
      example: 'y = (x + 2)',
    };
  }
  if (msg.includes('Una instrucción no puede empezar con')) {
    return {
      why: 'La línea comienza con un símbolo o valor que no inicia ninguna instrucción válida.',
      fix: 'Inicia cada instrucción con una variable (x = ...), print o if.',
      example: 'resultado = 5',
    };
  }
  if (msg.includes('Se esperaba una expresión')) {
    return {
      why: 'Falta un valor u operando después de =, print, if, ( o un operador.',
      fix: 'Escribe un número, texto entre comillas, true/false, variable o expresión entre paréntesis.',
      example: 'total = 10 + 5',
    };
  }
  if ((m = msg.match(/La variable '([^']+)' se usa sin haber sido declarada/))) {
    const v = m[1];
    return {
      why: `Intentas leer '${v}', pero nunca se le asignó ningún valor antes en el programa.`,
      fix: `Declara '${v}' asignándole un valor antes de usarla.`,
      example: `${v} = 0\nprint ${v}`,
    };
  }
  if ((m = msg.match(/La variable '([^']+)' podría no tener valor aquí/))) {
    const v = m[1];
    return {
      why: `'${v}' solo se asigna dentro de una rama del if; si esa condición no se cumple, quedaría sin valor.`,
      fix: `Asigna un valor inicial a '${v}' antes del if, o asígnala tanto en then como en else.`,
      example: `${v} = ""\nif edad > 18 then\n  ${v} = "adulto"\nendif\nprint ${v}`,
    };
  }
  if (msg.includes("El operador '-' solo se aplica a números")) {
    return {
      why: 'El signo negativo - únicamente puede negar valores de tipo number.',
      fix: 'Aplica - solo a números o variables numéricas.',
      example: 'opuesto = -10',
    };
  }
  if (msg.includes('No se puede sumar')) {
    return {
      why: 'El operador + solo suma dos números (number) o concatena dos textos (string), nunca tipos mezclados.',
      fix: 'Asegúrate de que ambos lados de + sean del mismo tipo.',
      example: 'total = 100 + 20   # o "Hola " + "Ana"',
    };
  }
  if (msg.includes('No se puede comparar')) {
    return {
      why: 'Para comparar dos valores con ==, !=, <, >, <= o >= ambos deben tener el mismo tipo.',
      fix: 'Compara valores compatibles entre sí (número con número, texto con texto).',
      example: 'if precio == 100 then',
    };
  }
  if (msg.includes('solo compara números')) {
    return {
      why: 'Las comparaciones de orden (<, >, <=, >=) solo tienen sentido con números.',
      fix: 'Usa valores numéricos con <, >, <=, >= o usa == / != para textos y booleanos.',
      example: 'if edad >= 18 then',
    };
  }
  if (msg.includes('requiere números')) {
    return {
      why: 'Los operadores aritméticos -, * y / solo funcionan con valores de tipo number.',
      fix: 'Reemplaza los operandos para que ambos sean números.',
      example: 'resultado = precio * 2',
    };
  }
  if (msg.includes('División entre cero')) {
    return {
      why: 'El divisor es 0 y no es posible dividir entre cero.',
      fix: 'Usa un divisor distinto de cero o protégete con un if.',
      example: 'if divisor != 0 then\n  r = total / divisor\nendif',
    };
  }
  if ((m = msg.match(/'([^']+)' es (\w+) y no puede recibir un valor (\w+)/))) {
    const [, v, prevType] = m;
    return {
      why: `Una vez declarada como ${prevType}, la variable '${v}' no puede cambiar a otro tipo.`,
      fix: `Asígnale otro valor de tipo ${prevType}, o usa un nombre de variable distinto.`,
      example: prevType === 'number' ? `${v} = 42` : prevType === 'string' ? `${v} = "nuevo texto"` : `${v} = true`,
    };
  }
  if (msg.includes('La condición del if debe ser booleana')) {
    return {
      why: 'Un if necesita una condición verdadera o falsa (boolean), no un número ni un texto.',
      fix: 'Escribe una comparación (como > 0, == 10, != "") o usa true/false.',
      example: 'if precio > 0 then',
    };
  }
  if ((m = msg.match(/La variable '([^']+)' recibe un valor pero nunca se usa/))) {
    const v = m[1];
    return {
      why: `Declaraste '${v}', pero nunca se vuelve a leer en el resto del programa.`,
      fix: `Úsala en una expresión o muéstrala con print, o elimínala si no la necesitas.`,
      example: `print ${v}`,
    };
  }
  return {
    why: 'Revisa la sintaxis y los tipos en esta línea.',
    fix: 'Corrige la expresión marcada en rojo en el editor y vuelve a compilar.',
    example: null,
  };
}

function renderMirror(code, hl, phase, errors) {
  const n = code.length;
  const errRanges = [];
  const errPoints = new Set();

  for (const e of errors) {
    const from = Math.max(0, Math.min(e.from ?? 0, n));
    const to = Math.max(from, Math.min(e.to ?? from, n));
    if (to > from) {
      errRanges.push({ from, to });
    } else if (from < n && code[from] !== '\n') {
      errRanges.push({ from, to: from + 1 });
    } else {
      errPoints.add(from);
    }
  }

  const cuts = new Set([0, n]);
  if (hl) {
    cuts.add(hl.from);
    cuts.add(hl.to);
  }
  for (const r of errRanges) {
    cuts.add(r.from);
    cuts.add(r.to);
  }
  for (const p of errPoints) cuts.add(p);

  const pts = [...cuts].sort((a, b) => a - b);
  const out = [];

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    if (errPoints.has(a)) {
      out.push(<span key={`pt-${a}`} className="hl-err-point" />);
    }
    if (i === pts.length - 1) break;
    const b = pts[i + 1];
    if (b <= a) continue;

    const text = code.slice(a, b);
    const isStep = hl && a >= hl.from && b <= hl.to;
    const isErr = errRanges.some((r) => a >= r.from && b <= r.to);

    if (isStep || isErr) {
      const cls = [isStep ? `hl ph-${phase}` : '', isErr ? 'hl-err' : ''].filter(Boolean).join(' ');
      out.push(<mark key={`m-${a}-${b}`} className={cls}>{text}</mark>);
    } else {
      out.push(text);
    }
  }

  return out;
}

export default function Home() {
  const [code, setCode] = useState(EXAMPLES['Programa correcto']);
  const [phase, setPhase] = useState('lexico');
  const [steps, setSteps] = useState({}); // paso actual por fase; undefined = resultado completo
  const [playing, setPlaying] = useState(false);
  const taRef = useRef(null);
  const mirrorRef = useRef(null);
  const viewRef = useRef(null);

  const result = useMemo(() => compile(code), [code]);

  const events = result.trace[phase] || [];
  const total = events.length;
  const pos = Math.min(steps[phase] ?? total, total);
  const current = pos > 0 ? events[pos - 1] : null;
  const phaseInfo = PHASES.find((p) => p.key === phase);
  const skipped = result.status[phase] === 'skipped';
  const stepping = phase !== 'ejecucion' && !skipped;

  const go = (n) => setSteps((s) => ({ ...s, [phase]: Math.max(0, Math.min(total, n)) }));
  const pickPhase = (key) => { setPhase(key); setPlaying(false); };

  // Escribir en el editor muestra el resultado completo; "Compilar" o un ejemplo empiezan el paso a paso.
  const edit = (src) => { setCode(src); setSteps({}); setPlaying(false); };
  const start = (src = code) => { setCode(src); setSteps({ lexico: 0, sintactico: 0, semantico: 0 }); setPhase('lexico'); setPlaying(false); };
  const nextPhase = () => {
    const nxt = ORDER[ORDER.indexOf(phase) + 1];
    setPhase(nxt); setPlaying(false);
    setSteps((s) => ({ ...s, [nxt]: 0 }));
  };
  const togglePlay = () => {
    if (playing) return setPlaying(false);
    if (pos >= total) go(0);
    setPlaying(true);
  };

  // Reproducción automática
  useEffect(() => {
    if (!playing) return;
    if (pos >= total) { setPlaying(false); return; }
    const id = setTimeout(() => go(pos + 1), 800);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, pos, total, phase]);

  // Fragmento resaltado en el código
  const hl = stepping && current ? { from: Math.min(current.from, code.length), to: Math.min(Math.max(current.to, current.from), code.length) } : null;

  useEffect(() => {
    const ta = taRef.current;
    if (!ta || !hl) return;
    const lh = 23.8, y = 16 + code.slice(0, hl.from).split('\n').length * lh - lh;
    if (y < ta.scrollTop || y + lh > ta.scrollTop + ta.clientHeight - 20) ta.scrollTop = Math.max(0, y - ta.clientHeight / 3);
  }, [hl?.from, phase, pos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mantener visible la fila / pieza nueva
  useEffect(() => {
    const box = viewRef.current;
    const el = box?.querySelector('.new');
    if (!box || !el) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 12;
    else if (r.top < b.top + 36) box.scrollTop -= b.top + 36 - r.top;
  }, [pos, phase]);

  // Piezas del árbol que existen hasta el paso actual (los nodos se crean de abajo hacia arriba)
  const forest = useMemo(() => {
    if (phase !== 'sintactico') return [];
    const all = result.trace.sintactico.filter((e) => e.kind === 'node').map((e) => e.node);
    const made = new Set(result.trace.sintactico.slice(0, pos).filter((e) => e.kind === 'node').map((e) => e.node.id));
    const parent = new Map();
    for (const n of all) for (const c of realKids(n)) parent.set(c.id, n.id);
    return all.filter((n) => made.has(n.id) && !made.has(parent.get(n.id)));
  }, [result, phase, pos]);

  const tokenRows = phase === 'lexico' ? events.slice(0, pos) : [];
  const symbolRows = phase === 'semantico' && current ? current.symbols : [];
  const curNodeId = current?.kind === 'node' ? current.node.id : null;

  const nodeCount = result.trace.sintactico.filter((e) => e.kind === 'node').length;
  const counts = {
    lexico: `${result.tokens.length - 1} tokens`,
    sintactico: nodeCount ? `${nodeCount} ${nodeCount === 1 ? 'nodo' : 'nodos'}` : '',
    semantico: result.status.semantico === 'skipped' ? '' : `${result.symbols.length} ${result.symbols.length === 1 ? 'variable' : 'variables'}`,
    ejecucion: '',
  };

  const onKey = (e) => {
    if (!stepping || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(pos + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(pos - 1); }
  };

  const jumpToError = (e) => {
    const ta = taRef.current;
    if (!ta) return;
    const from = Math.max(0, Math.min(e.from ?? 0, code.length));
    const to = Math.max(from, Math.min(e.to ?? from, code.length));
    const lh = 23.8;
    const y = 16 + code.slice(0, from).split('\n').length * lh - lh;
    ta.focus();
    ta.setSelectionRange(from, to);
    ta.scrollTop = Math.max(0, y - ta.clientHeight / 3);
    if (mirrorRef.current) mirrorRef.current.scrollTop = ta.scrollTop;
  };

  const currentErrGuide = current?.kind === 'error' ? getErrorGuide(current.text) : null;

  return (
    <main className="wrap">
      <header className="top">
        <div className="top-brand">
          <span className="eyebrow">Entorno interactivo</span>
          <h1>Mini Compilador</h1>
        </div>
        <p className="top-desc">Escribe un programa con <code>if / else / endif</code> y mira, paso a paso, cómo se llenan la tabla de tokens, el árbol y la tabla de símbolos.</p>
      </header>

      <div className="presets-bar">
        <span className="presets-label">Ejemplos</span>
        <div className="chips">
          {Object.keys(EXAMPLES).map((name) => (
            <button key={name} className="chip" onClick={() => start(EXAMPLES[name])}>{name}</button>
          ))}
        </div>
      </div>

      <div className="grid">
        <aside className="rail">
          <div className="rail-title">Fases de compilación</div>
          <ol className="steps">
            {PHASES.map((p, i) => (
              <li key={p.key}>
                <button
                  className={`step s-${result.status[p.key]} ph-${p.key} ${phase === p.key ? 'on' : ''}`}
                  aria-pressed={phase === p.key}
                  onClick={() => pickPhase(p.key)}
                >
                  <span className="num">{i + 1}</span>
                  <span className="stxt">
                    <strong>{p.name}</strong>
                    <small>{p.hint}</small>
                  </span>
                  <em>{STATUS_TEXT[result.status[p.key]]}{counts[p.key] && result.status[p.key] !== 'skipped' ? ` · ${counts[p.key]}` : ''}</em>
                </button>
              </li>
            ))}
          </ol>
        </aside>

        <section className="panel stage" onKeyDown={onKey}>
          <div className={`phead ph-${phase}`}>
            <div className="phead-left">
              <span className="pdot" />
              <strong>{phaseInfo.name}</strong>
              <small>{phaseInfo.hint}</small>
            </div>
            <span className={`pstatus s-${result.status[phase]} ph-${phase}`}>
              {STATUS_TEXT[result.status[phase]]}
            </span>
          </div>

          {skipped && (
            <p className="empty">Esta fase no se ejecutó porque una fase anterior tiene errores. Corrígelos en el código y vuelve a compilar.</p>
          )}

          {stepping && (
            <>
              <div className={`explain ph-${phase} ${current?.kind === 'error' ? 'is-err' : ''} ${current?.kind === 'warning' ? 'is-warn' : ''}`} aria-live="polite">
                <div className="etag">{current ? KIND_LABEL[current.kind] : 'Antes de empezar'}</div>
                <h3>{current ? current.title : `Análisis ${phaseInfo.name.toLowerCase()}`}</h3>
                <p>{current ? current.text : INTRO[phase]}</p>
                {currentErrGuide && (
                  <div className="err-fix">
                    <div className="err-fix-row"><b>Por qué ocurre:</b> {currentErrGuide.why}</div>
                    <div className="err-fix-row"><b>Cómo sería correctamente:</b> {currentErrGuide.fix}</div>
                    {currentErrGuide.example && <pre className="err-example">{currentErrGuide.example}</pre>}
                  </div>
                )}
                {!current && total > 0 && <p className="tip">Pulsa <b>Siguiente ▶</b> para dar el primer paso.</p>}
                {pos === total && total > 0 && (
                  result.status[phase] === 'ok' && ORDER[ORDER.indexOf(phase) + 1] && result.status[ORDER[ORDER.indexOf(phase) + 1]] !== 'skipped'
                    ? <button className="next" onClick={nextPhase}>{NEXT_LABEL[ORDER[ORDER.indexOf(phase) + 1]]}</button>
                    : result.status[phase] === 'error' && <p className="tip stop">El proceso se detiene aquí. Corrige los errores marcados en rojo y vuelve a compilar.</p>
                )}
              </div>

              <div className={`stepper ph-${phase}`}>
                <div className="sbar">
                  <input
                    type="range"
                    min={0}
                    max={total}
                    value={pos}
                    onChange={(e) => go(Number(e.target.value))}
                    aria-label="Paso actual"
                    style={{ '--p': `${total ? (pos / total) * 100 : 0}%` }}
                  />
                  <span className="scount">Paso {pos} de {total}</span>
                </div>
                <div className="sdeck">
                  <button className={`splay ${playing ? 'on' : ''}`} onClick={togglePlay} disabled={!total}>
                    {playing ? '⏸ Pausar' : '▶ Reproducir'}
                  </button>
                  <div className="snav">
                    <button onClick={() => go(0)} disabled={pos === 0} aria-label="Ir al inicio" title="Ir al inicio">⏮</button>
                    <button onClick={() => go(pos - 1)} disabled={pos === 0}>◀ Anterior</button>
                    <button className="primary" onClick={() => go(pos + 1)} disabled={pos >= total}>Siguiente ▶</button>
                    <button onClick={() => go(total)} disabled={pos >= total} aria-label="Ir al final" title="Ir al final">⏭</button>
                  </div>
                </div>
              </div>
            </>
          )}

          <div className={`view ph-${phase}`} ref={viewRef}>
            {phase === 'lexico' && (
              <>
                <p className="legend">Cada fila es un token: el <b>tipo</b> dice qué clase de pieza es y el <b>lexema</b> es el texto exacto que se leyó.</p>
                {tokenRows.length ? (
                  <table>
                    <thead><tr><th>#</th><th>Token</th><th>Lexema</th><th>Categoría</th><th>Posición</th></tr></thead>
                    <tbody>
                      {tokenRows.map((e, i) => {
                        const isErr = e.kind === 'error';
                        const t = e.token;
                        return (
                          <tr key={i} className={`${i === pos - 1 ? 'new' : ''} ${isErr ? 'row-err' : ''}`}>
                            <td className="dim">{i + 1}</td>
                            <td>{isErr ? <span className="tok bad">ERROR</span> : <span className={`tok ${t.keyword ? 'kw' : ''}`}>{t.type}</span>}</td>
                            <td><code>{isErr ? code.slice(e.from, e.to) : (t.type === 'EOF' ? '(fin)' : t.text)}</code></td>
                            <td className="dim">{isErr ? 'No reconocido' : t.category}</td>
                            <td className="dim">{isErr ? `${e.error.line}:${e.error.col}` : `${t.line}:${t.col}`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : !skipped && <p className="empty">La tabla está vacía. Pulsa <b>Siguiente ▶</b> para leer el primer token.</p>}
              </>
            )}

            {phase === 'sintactico' && !skipped && (
              <>
                <p className="legend">Piezas construidas hasta ahora. Se unen de abajo hacia arriba hasta quedar un único árbol.</p>
                {forest.length ? (
                  <div className="forest">
                    {forest.map((root) => (
                      <pre key={root.id} className="piece">
                        {draw(root).map((l, i) => (
                          <div key={i} className={`tl ${l.id === curNodeId ? 'new' : ''} ${l.type === 'Error' ? 'bad' : ''}`}>
                            <span className="guide">{l.head}</span><span className={`lbl ${['Assign', 'Print', 'If', 'Program'].includes(l.type) ? 'stmt' : ''}`}>{l.text}</span>
                          </div>
                        ))}
                      </pre>
                    ))}
                  </div>
                ) : <p className="empty">Todavía no hay piezas. Pulsa <b>Siguiente ▶</b> para crear la primera hoja del árbol.</p>}
                <details className="grammar" open>
                  <summary className="gtitle">Gramática <small>(la regla usada en este paso se ilumina)</small></summary>
                  {GRAMMAR.map((g) => (
                    <div key={g.key} className={`grule ${current?.rule === g.key ? 'on' : ''}`}>
                      <b>{g.lhs}</b> <span>→</span> <code>{g.rhs}</code>
                    </div>
                  ))}
                </details>
              </>
            )}

            {phase === 'semantico' && !skipped && (
              <>
                <p className="legend">La tabla de símbolos guarda cada variable con su <b>tipo</b>, la línea donde nació y las líneas donde se usa.</p>
                {symbolRows.length ? (
                  <table>
                    <thead><tr><th>Nº</th><th>Variable</th><th>Tipo</th><th>Declarada</th><th>Usada en líneas</th></tr></thead>
                    <tbody>
                      {symbolRows.map((s, i) => (
                        <tr key={s.name} className={current?.focus === s.name ? 'new' : ''}>
                          <td className="dim">{i + 1}</td>
                          <td><code>{s.name}</code></td>
                          <td><span className={`tok ty-${s.type}`}>{s.type}</span></td>
                          <td className="dim">línea {s.line}</td>
                          <td className="dim">{s.refs.length ? uniq(s.refs).join(', ') : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="empty">La tabla está vacía: aún no se ha declarado ninguna variable.</p>}
                <details className="rules">
                  <summary>Reglas de tipos de este lenguaje</summary>
                  <ul>
                    <li><code>+</code> une dos <code>number</code> o dos <code>string</code>, nunca tipos mezclados.</li>
                    <li><code>-  *  /</code> solo trabajan con <code>number</code>.</li>
                    <li><code>==  !=</code> comparan valores del mismo tipo; <code>&lt;  &gt;  &lt;=  &gt;=</code> solo números.</li>
                    <li>La condición de un <code>if</code> debe ser <code>boolean</code>.</li>
                    <li>Una variable no cambia de tipo y debe tener valor en todos los caminos antes de usarse.</li>
                  </ul>
                </details>
              </>
            )}

            {phase === 'ejecucion' && (
              result.status.ejecucion === 'skipped'
                ? <p className="empty">El programa se ejecuta cuando las tres fases anteriores salen sin errores.</p>
                : <>
                    <pre className="out">{result.output.length ? result.output.map((l) => `> ${l}`).join('\n') : '(el programa no imprimió nada)'}</pre>
                    {result.status.ejecucion === 'error' && <p className="tip stop">La ejecución se detuvo por un error: revisa el panel de errores.</p>}
                  </>
            )}
          </div>
        </section>

        <section className="panel studio">
          <div className="bar">
            <div className="bar-title">
              <span className="bar-dot" />
              <span>Código fuente</span>
            </div>
            <button className="run" onClick={() => start()}>▶ Refrescar</button>
          </div>
          <div className="editor">
            <pre className="mirror" ref={mirrorRef} aria-hidden="true">
              {renderMirror(code, hl, phase, result.errors)}
              {'\n'}
            </pre>
            <textarea
              id="codigo"
              ref={taRef}
              value={code}
              wrap="off"
              spellCheck={false}
              aria-label="Código fuente"
              onChange={(e) => edit(e.target.value)}
              onScroll={(e) => { if (mirrorRef.current) { mirrorRef.current.scrollTop = e.target.scrollTop; mirrorRef.current.scrollLeft = e.target.scrollLeft; } }}
              onKeyDown={(e) => { if (e.ctrlKey && e.key === 'Enter') start(); }}
            />
          </div>
          <div className="editor-foot">
            <span>Atajo: <code>Ctrl</code> + <code>Enter</code> para compilar</span>
            <span>{code.split('\n').length} líneas</span>
          </div>
        </section>
      </div>

      {(result.errors.length > 0 || result.warnings.length > 0) && (
        <section className="panel diagnostics">
          <div className="diag-head">
            <strong>Diagnóstico del compilador</strong>
            <span className="diag-count">
              {result.errors.length > 0 && `${result.errors.length} ${result.errors.length === 1 ? 'error' : 'errores'}`}
              {result.errors.length > 0 && result.warnings.length > 0 && ' · '}
              {result.warnings.length > 0 && `${result.warnings.length} ${result.warnings.length === 1 ? 'advertencia' : 'advertencias'}`}
            </span>
          </div>
          <ul className="errors">
            {result.errors.map((e, i) => {
              const guide = getErrorGuide(e.msg);
              const snippet = e.from != null && e.to != null && e.to > e.from ? code.slice(e.from, e.to) : '';
              return (
                <li key={`e${i}`} className="err-card">
                  <div className="err-head">
                    <b className={`badge ph-${e.phase}`}>{e.phase}</b>
                    <code>línea {e.line}:{e.col}</code>
                    {snippet && <code className="err-snip">{snippet}</code>}
                    <span className="err-msg">{e.msg}</span>
                    <button type="button" className="err-jump" onClick={() => jumpToError(e)}>Ubicar en código ↗</button>
                  </div>
                  <div className="err-body">
                    <p><b>Explicación:</b> {guide.why}</p>
                    <p><b>Cómo sería correctamente:</b> {guide.fix}</p>
                    {guide.example && <pre className="err-example">{guide.example}</pre>}
                  </div>
                </li>
              );
            })}
            {result.warnings.map((e, i) => {
              const guide = getErrorGuide(e.msg);
              return (
                <li key={`w${i}`} className="err-card warn">
                  <div className="err-head">
                    <b className="badge warn">advertencia</b>
                    <code>línea {e.line}:{e.col}</code>
                    <span className="err-msg">{e.msg}</span>
                    <button type="button" className="err-jump" onClick={() => jumpToError(e)}>Ubicar en código ↗</button>
                  </div>
                  <div className="err-body">
                    <p><b>Explicación:</b> {guide.why}</p>
                    <p><b>Recomendación:</b> {guide.fix}</p>
                    {guide.example && <pre className="err-example">{guide.example}</pre>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}
