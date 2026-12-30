// A build step of the web page (web/text-parts.mjs): the words of the views leave the script and travel compressed.
//
// A view that loads on demand has its words in a file of its own, `src/lib/<name>Texts.ts`: plain `'key': 'text'`
// entries as `const EN` and `const DE` (or `en` and `de`), and what the file does with them. Here the two objects are
// taken out, and the file asks for them when it runs, which is when its view is loaded. The source stays as it is.
//
// It never guesses: a file with one of the two objects only, an entry that is not plain, a key that is there twice, or
// two languages with different keys fail the build. A file without such an object stays as it is.

const fail = (file, what) => {
  throw new Error(`view-words: ${file}: ${what}`);
};

/** The value of a top-level `const <name> = ...`, or null. */
function declared(program, name) {
  for (const statement of program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const one of declaration.declarations) {
      if (one.id.type === 'Identifier' && one.id.name === name) return one.init ?? null;
    }
  }
  return null;
}

/** The entries of the object `node`, declared as `name`; anything but plain `'key': 'text'` entries fails. */
function entriesOf(file, node, name) {
  if (node.type !== 'ObjectExpression') return fail(file, `\`${name}\` is not an object literal (${node.type})`);
  const texts = new Map();
  for (const property of node.properties) {
    const { key, value } = property;
    const plain = property.type === 'Property' && property.kind === 'init' && !property.computed && !property.method && !property.shorthand;
    const word = key?.type === 'Literal' ? key.value : key?.type === 'Identifier' ? key.name : undefined;
    if (!plain || typeof word !== 'string') return fail(file, `\`${name}\` holds an entry that is not \`'key': 'text'\``);
    if (value?.type !== 'Literal' || typeof value.value !== 'string') return fail(file, `\`${name}\`: the text of '${word}' is not a plain string`);
    if (texts.has(word)) return fail(file, `\`${name}\` holds the key '${word}' twice`);
    if (word === '__proto__') return fail(file, `\`${name}\`: the key '${word}' cannot be taken out`);
    texts.set(word, value.value);
  }
  if (texts.size === 0) return fail(file, `\`${name}\` is empty`);
  return texts;
}

/**
 * The words of a file and its code without them, or null when it has none. The code reads them from `await <ask>`, an
 * expression that gives `{ en, de }`. `parse` gives the ESTree of the code (JavaScript, the types gone).
 */
export function takeWords(code, file, parse, ask) {
  const program = parse(code);
  const names = declared(program, 'EN') !== null || declared(program, 'DE') !== null ? ['EN', 'DE'] : ['en', 'de'];
  const [en, de] = names.map((name) => declared(program, name));
  if (en === null && de === null) return null;
  if (en === null || de === null) return fail(file, `no top-level \`const ${names[en === null ? 0 : 1]} = { ... }\``);
  const words = { en: entriesOf(file, en, names[0]), de: entriesOf(file, de, names[1]) };
  const lacks = (one, other) => [...one.keys()].filter((key) => !other.has(key));
  const missing = [...lacks(words.en, words.de), ...lacks(words.de, words.en)];
  if (missing.length > 0) return fail(file, `${missing.length} key(s) in one language only: ${missing.slice(0, 5).join(', ')}`);
  const put = (text, node, by) => text.slice(0, node.start) + by + text.slice(node.end);
  // from the end: the place of the earlier one stays valid
  const [later, earlier] = en.start > de.start ? [[en, 'en'], [de, 'de']] : [[de, 'de'], [en, 'en']];
  const rest = put(put(code, later[0], `__words.${later[1]}`), earlier[0], `__words.${earlier[1]}`);
  return { code: `const __words = await ${ask};\n${rest}`, words: { en: Object.fromEntries(words.en), de: Object.fromEntries(words.de) } };
}

/** The modules `wanted` matches that run with the start: reached from an entry by static imports. `info` as `getModuleInfo`. */
export function runAtStart(ids, info, wanted) {
  const seen = new Set();
  const open = [...ids].filter((id) => info(id)?.isEntry);
  if (open.length === 0) throw new Error('view-words: the build has no entry');
  while (open.length > 0) {
    const id = open.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    open.push(...(info(id)?.importedIds ?? []));
  }
  return [...seen].filter(wanted);
}
