// Call-site index. For JS/TS: the TypeScript compiler's parser (no type checking, no
// program, no network) finds static imports, re-exports, require() and dynamic import().
// For Python: a line scan for `import x` / `from x import y`. Output is file:line:symbol only.
import ts from "typescript";
import type { CallSite } from "@realmonsters/core";

const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;

/** "@scope/pkg/sub/path" -> "@scope/pkg"; "pkg/sub" -> "pkg"; relative, node: and absolute -> null. */
export function packageOf(spec: string): string | null {
  if (!spec || spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:") || spec.startsWith("#")) return null;
  const parts = spec.split("/");
  if (spec.startsWith("@")) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  return parts[0];
}

export interface ImportHit { pkg: string; site: CallSite }

export function jsImports(file: string, text: string): ImportHit[] {
  if (!JS_EXT.test(file)) return [];
  const kind = /\.tsx$|\.jsx$/.test(file) ? ts.ScriptKind.TSX : /\.ts$|\.mts$|\.cts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind);
  const hits: ImportHit[] = [];
  const at = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const push = (spec: string, node: ts.Node, symbol?: string) => {
    const pkg = packageOf(spec);
    if (pkg) hits.push({ pkg, site: { file, line: at(node), ...(symbol ? { symbol } : {}) } });
  };

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const c = node.importClause;
      const names: string[] = [];
      if (c?.name) names.push(c.name.text);
      if (c?.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) names.push(`* as ${c.namedBindings.name.text}`);
        else for (const el of c.namedBindings.elements) names.push((el.propertyName ?? el.name).text);
      }
      push(spec, node, names.length ? names.join(", ") : undefined);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      push(node.moduleSpecifier.text, node, "re-export");
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      push(node.moduleReference.expression.text, node, node.name.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword) push(node.arguments[0].text, node, "dynamic import");
      else if (ts.isIdentifier(callee) && callee.text === "require") push(node.arguments[0].text, node, "require");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

// Python import name -> PyPI distribution name, where they differ.
const PY_DIST: Record<string, string> = {
  sklearn: "scikit-learn", cv2: "opencv-python", PIL: "pillow", yaml: "pyyaml", bs4: "beautifulsoup4",
  google: "google-cloud", dateutil: "python-dateutil", jwt: "pyjwt", dotenv: "python-dotenv", psycopg2: "psycopg2-binary",
};

export function pyImports(file: string, text: string): ImportHit[] {
  if (!file.endsWith(".py")) return [];
  const hits: ImportHit[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    let m = /^from\s+([A-Za-z_][\w]*)(?:\.[\w.]*)?\s+import\s+(.+)$/.exec(line);
    if (m && m[1] !== "__future__") {
      hits.push({ pkg: (PY_DIST[m[1]] ?? m[1]).toLowerCase().replace(/_/g, "-"), site: { file, line: i + 1, symbol: m[2].replace(/[()]/g, "").split("#")[0].trim().slice(0, 80) } });
      return;
    }
    m = /^import\s+(.+)$/.exec(line);
    if (m) for (const part of m[1].split("#")[0].split(",")) {
      const mod = part.trim().split(/\s+as\s+/)[0].split(".")[0];
      if (/^[A-Za-z_]\w*$/.test(mod)) hits.push({ pkg: (PY_DIST[mod] ?? mod).toLowerCase().replace(/_/g, "-"), site: { file, line: i + 1, symbol: part.trim().slice(0, 80) } });
    }
  });
  return hits;
}
