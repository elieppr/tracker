// Makes supabase/functions/quick/index.ts: the edge function template with the shared rules
// from js/backend.js pasted in, so it's one file to paste into the Supabase dashboard.
// Run with: npm run build:function
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const template = fs.readFileSync(path.join(__dirname, 'quick-function.template.ts'), 'utf8');
const backend = fs.readFileSync(path.join(root, 'js/backend.js'), 'utf8');
const source = template.replace('/*BACKEND*/', `// ---- js/backend.js ----\n${backend.trim()}\n// ---- end of js/backend.js ----`);
// Plain ASCII only (other characters as \u escapes), so copying and pasting it into the
// dashboard can't garble characters like "→" or "−".
const out = source.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const target = path.join(root, 'supabase/functions/quick/index.ts');
if (process.argv.includes('--check')) {
  // Used by npm test: fail if js/backend.js changed but the function wasn't rebuilt.
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  if (current !== out) {
    console.log('FAIL supabase/functions/quick/index.ts is out of date: run npm run build:function');
    process.exit(1);
  }
  console.log('ok   edge function is up to date');
} else {
  fs.writeFileSync(target, out);
  console.log('Wrote supabase/functions/quick/index.ts');
}
