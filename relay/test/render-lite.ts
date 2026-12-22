// A small renderer for the kit's template syntax, so the tests run Relay on what its own templates produce.
// The kit's scripts/render.mjs does the real rendering; this covers only the forms the templates use.
type Scope = Record<string, unknown>;

const BLOCK = /\{\{#(each|if) ([^}]+)\}\}((?:(?!\{\{#(?:each|if) )[\s\S])*?)\{\{\/\1\}\}/;

function get(scope: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, key) => (v as Scope | undefined)?.[key], scope);
}

export function render(template: string, data: Scope): string {
  const fill = (text: string, local: unknown): string =>
    text.replace(/\{\{(json )?([\w.]+)\}\}/g, (_, json: string | undefined, key: string) => {
      const value = key === 'this' ? local : (get(local, key) ?? get(data, key));
      if (value === undefined) throw new Error(`no value for {{${key}}}`);
      return json ? JSON.stringify(value) : String(value);
    });
  let out = template;
  // Innermost blocks first. Inside an "each" the item's own keys are filled before the outer ones.
  for (let m = BLOCK.exec(out); m; m = BLOCK.exec(out)) {
    const [whole, kind, expr, body] = m as unknown as [string, string, string, string];
    let put: string;
    if (kind === 'each') {
      put = (get(data, expr.trim()) as unknown[]).map((item) => fill(body, item)).join('');
    } else {
      const eq = /^([\w.]+) == "([^"]*)"$/.exec(expr.trim());
      const [yes = '', no = ''] = body.split('{{else}}');
      put = (eq ? get(data, eq[1] as string) === eq[2] : Boolean(get(data, expr.trim()))) ? yes : no;
    }
    out = out.slice(0, m.index) + put + out.slice(m.index + whole.length);
  }
  return fill(out, data);
}
