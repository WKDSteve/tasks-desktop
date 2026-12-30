// A build step of the web page (vite.config.ts): the dictionaries go into the one file with every key once, and short.
//
// A dictionary holds plain `'key': 'text'` entries, as `const en` and `const de` (or `EN` and `DE`) of one file, or
// as the object of one file each (i18n-en.ts and i18n-de.ts). As written, every key is in the file twice. Here `en` becomes one string of its keys
// (each written as what it does not share with the key before it) and one of its texts, `de` one string of its texts in
// the order of those keys; the objects are built again when the script runs, before anything reads them. The source
// stays as it is. The step is that of testing-desktop (ui/build/packWords.ts), with the two files of a pair added.
//
// It never guesses: a file that does not have this form, a key that is there twice, or two languages with different keys
// fail the build. Only a build runs it: the dev server and the unit tests use the source as written.

/** The characters a list may be joined with: the first one that no entry holds. */
const SEPARATORS = ['~', '|', '^', '`', '#'];

/** How many leading characters of the key before it a packed key may take over: written as one character from `0`. */
const MAX_SHARED = 40;

const fail = (file, what) => {
  throw new Error(`pack-words: ${file}: ${what}`);
};

/** `list` as the code of one string that is split again where it runs. */
function joined(file, list) {
  const sep = SEPARATORS.find((one) => list.every((entry) => !entry.includes(one)));
  if (sep === undefined) return fail(file, `every separator (${SEPARATORS.join(' ')}) is part of some entry`);
  return `${JSON.stringify(list.join(sep))}.split(${JSON.stringify(sep)})`;
}

/** Each key as the number of characters it shares with the one before it (one character), then the rest of it. */
function shortened(keys) {
  let before = '';
  return keys.map((key) => {
    let shared = 0;
    while (shared < MAX_SHARED && shared < before.length && before[shared] === key[shared]) shared += 1;
    before = key;
    return String.fromCharCode(48 + shared) + key.slice(shared);
  });
}

/** The object a top-level `const <name> = { ... }` holds, or nothing. */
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

/** The entries of the dictionary object `const <name>`; anything but plain `'key': 'text'` entries fails. */
function tableOf(file, program, name) {
  const node = declared(program, name);
  if (node === null) return fail(file, `no top-level \`const ${name} = { ... }\``);
  if (node.type !== 'ObjectExpression') return fail(file, `\`${name}\` is not an object literal (${node.type})`);
  const keys = [];
  const texts = new Map();
  for (const property of node.properties) {
    const { key, value } = property;
    const plain = property.type === 'Property' && property.kind === 'init' && !property.computed && !property.method && !property.shorthand;
    const word = key?.type === 'Literal' ? key.value : key?.type === 'Identifier' ? key.name : undefined;
    if (!plain || typeof word !== 'string') return fail(file, `\`${name}\` holds an entry that is not \`'key': 'text'\``);
    if (value?.type !== 'Literal' || typeof value.value !== 'string') return fail(file, `\`${name}\`: the text of '${word}' is not a plain string`);
    if (texts.has(word)) return fail(file, `\`${name}\` holds the key '${word}' twice`);
    // `Object.keys` lists a key that reads as an array index before all others, whatever the order written.
    if (/^(0|[1-9]\d*)$/.test(word) || word === '__proto__') return fail(file, `\`${name}\`: the key '${word}' cannot be packed`);
    keys.push(word);
    texts.set(word, value.value);
  }
  if (keys.length === 0) return fail(file, `\`${name}\` is empty`);
  return { node, keys, texts };
}

/** The code that builds the object of the first language: its keys and its texts. */
function first(file, table) {
  return (
    `((k,t)=>{let p='';return Object.fromEntries(k.map((w,i)=>[(p=p.slice(0,w.charCodeAt(0)-48)+w.slice(1)),t[i]]))})` +
    `(${joined(file, shortened(table.keys))},${joined(
      file,
      table.keys.map((key) => table.texts.get(key)),
    )})`
  );
}

/** The code that builds the object of the second language from the object `keysOf` of the first. */
function second(file, table, keys, keysOf) {
  const missing = keys.filter((key) => !table.texts.has(key));
  const extra = table.keys.filter((key) => !keys.includes(key));
  if (missing.length > 0) return fail(file, `the second language lacks ${missing.length} key(s): ${missing.slice(0, 5).join(', ')}`);
  if (extra.length > 0) return fail(file, `the second language holds ${extra.length} key(s) the first does not: ${extra.slice(0, 5).join(', ')}`);
  const texts = joined(
    file,
    keys.map((key) => table.texts.get(key)),
  );
  return `Object.fromEntries(((t)=>Object.keys(${keysOf}).map((k,i)=>[k,t[i]]))(${texts}))`;
}

const put = (code, node, text) => code.slice(0, node.start) + text + code.slice(node.end);

/**
 * The code of a file that declares `const en` and, after it, `const de` (or `EN` and `DE`, as the words of a view do:
 * lib/chunkTexts.ts), packed. `parse` gives the ESTree of it.
 */
export function packBoth(code, file, parse) {
  const program = parse(code);
  const [enName, deName] = declared(program, 'EN') === null ? ['en', 'de'] : ['EN', 'DE'];
  const en = tableOf(file, program, enName);
  const de = tableOf(file, program, deName);
  if (de.node.start < en.node.end) return fail(file, `\`${deName}\` is written before \`${enName}\``);
  // from the end: the place of `en` stays valid
  return put(put(code, de.node, second(file, de, en.keys, enName)), en.node, first(file, en));
}

/** The code of the first file of a pair, packed, and its keys. */
export function packFirst(code, file, name, parse) {
  const table = tableOf(file, parse(code), name);
  return { code: put(code, table.node, first(file, table)), keys: table.keys };
}

/** The code of the second file of a pair: it takes its keys from the object the first file (`from`) exports. */
export function packSecond(code, file, name, parse, keys, from) {
  const table = tableOf(file, parse(code), name);
  return `import __first from ${JSON.stringify(from)};\n${put(code, table.node, second(file, table, keys, '__first'))}`;
}

/**
 * The Vite plugin. `both`: files with `en` and `de` (or `EN` and `DE`); `pairs`: `{ first: [file, name], second: [file, name] }`,
 * files as the end of a module id with `/`. The build fails when a file named was not part of it, so a moved file is noticed.
 *
 * @param {{ both: readonly string[], pairs: readonly { first: readonly [string, string], second: readonly [string, string] }[] }} what
 * @returns {import('vite').Plugin}
 */
export function packWordsPlugin({ both, pairs }) {
  const seen = new Set();
  const keys = new Map();
  const ends = (path, file) => path.endsWith(`/${file}`);
  return {
    name: 'tasks-desktop:pack-words',
    apply: 'build',
    buildStart() {
      seen.clear();
      keys.clear();
    },
    async transform(code, id) {
      const path = id.split('?')[0].replace(/\\/g, '/');
      const parse = (text) => this.parse(text);
      const found = (file) => (seen.add(file), file);
      const whole = both.find((file) => ends(path, file));
      if (whole) return { code: packBoth(code, found(whole), parse), map: null };
      for (const pair of pairs) {
        const [file, name] = pair.first;
        if (ends(path, file)) {
          const packed = packFirst(code, found(file), name, parse);
          keys.set(file, packed.keys);
          return { code: packed.code, map: null };
        }
        const [other, otherName] = pair.second;
        if (ends(path, other)) {
          const from = `./${file.slice(file.lastIndexOf('/') + 1).replace(/\.ts$/, '')}`;
          const resolved = await this.resolve(from, id);
          if (!resolved) return fail(other, `\`${from}\` is not found`);
          await this.load({ id: resolved.id });
          const known = keys.get(file);
          if (!known) return fail(other, `the keys of ${file} are not known`);
          return { code: packSecond(code, found(other), otherName, parse, known, from), map: null };
        }
      }
      return null;
    },
    buildEnd(error) {
      if (error) return;
      const all = [...both, ...pairs.flatMap((pair) => [pair.first[0], pair.second[0]])];
      const absent = all.filter((file) => !seen.has(file));
      if (absent.length > 0) throw new Error(`pack-words: not part of this build: ${absent.join(', ')}`);
    },
  };
}

/** The dictionaries of the web page. */
export const WEB_DICTIONARIES = Object.freeze({
  // Of the words of the views those that get smaller packed (a file of a few words does not).
  both: [
    'src/lib/machinesTexts.ts',
    'src/lib/badgeTexts.ts',
    'src/lib/competenceTexts.ts',
    'src/lib/contactsIoTexts.ts',
    'src/lib/contactsTexts.ts',
    'src/lib/durationMarkTexts.ts',
    'src/lib/evidenceTexts.ts',
    'src/lib/exportAskTexts.ts',
    'src/lib/foreignTexts.ts',
    'src/lib/inkTexts.ts',
    'src/lib/learnCardsTexts.ts',
    'src/lib/learnNextTexts.ts',
    'src/lib/learnNotesTexts.ts',
    'src/lib/learnOverviewTexts.ts',
    'src/lib/learnStatsTexts.ts',
    'src/lib/learnTimeTexts.ts',
    'src/lib/listsTexts.ts',
    'src/lib/lookupTexts.ts',
    'src/lib/meetingsTexts.ts',
    'src/lib/milestoneReachedTexts.ts',
    'src/lib/pathDraftTexts.ts',
    'src/lib/pathMapTexts.ts',
    'src/lib/pathSafetyTexts.ts',
    'src/lib/reportsTexts.ts',
    'src/lib/rewardTexts.ts',
    'src/lib/timeExportTexts.ts',
    'src/lib/viewTablesTexts.ts',
    'src/lib/workOrderTexts.ts',
    'src/lib/worktimeFigureTexts.ts',
    'src/lib/worktimeTexts.ts',
  ],
  // The explanations and the words of the views (i18n-hints-*, i18n-views-*) are not here: text-parts.mjs takes them out
  // of the script and compresses them.
  pairs: [{ first: ['src/lib/i18n-en.ts', 'en'], second: ['src/lib/i18n-de.ts', 'de'] }],
});
