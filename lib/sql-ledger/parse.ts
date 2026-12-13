export type SqlStatement = {
  /** Statement text with comments removed and whitespace collapsed. */
  text: string;
  /** Dollar-quoted bodies in order of appearance, verbatim. */
  bodies: string[];
};

/**
 * Splits a SQL file into top-level statements. Comments are dropped (so
 * commented-out rollback blocks never count), and dollar-quoted bodies are
 * kept verbatim because Postgres stores them byte-for-byte in `pg_proc.prosrc`.
 */
export function splitSqlStatements(source: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let text = "";
  let bodies: string[] = [];
  let index = 0;
  const flush = () => {
    const collapsed = text.replace(/\s+/g, " ").trim();
    if (collapsed) statements.push({ text: collapsed, bodies });
    text = "";
    bodies = [];
  };
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === "-" && next === "-") {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end;
      text += " ";
      continue;
    }
    if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end === -1 ? source.length : end + 2;
      text += " ";
      continue;
    }
    if (char === "'" || char === '"') {
      let end = index + 1;
      while (end < source.length) {
        if (source[end] === char && source[end + 1] === char) end += 2;
        else if (source[end] === char) break;
        else end += 1;
      }
      text += source.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (char === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(source.slice(index));
      if (tag) {
        const open = tag[0];
        const end = source.indexOf(open, index + open.length);
        const close = end === -1 ? source.length : end;
        bodies.push(source.slice(index + open.length, close));
        text += ` ${open}${bodies.length - 1}${open} `;
        index = close + open.length;
        continue;
      }
    }
    if (char === ";") {
      flush();
      index += 1;
      continue;
    }
    text += char;
    index += 1;
  }
  flush();
  return statements;
}
