import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
const pages = ["index.html", "servicios.html", "portfolios.html", "metodo.html", "empresa.html", "contacto.html"];
const errors = [];
const mainJs = fs.readFileSync(path.join(root, "js/main.js"), "utf8");
const translationSource = mainJs.slice(mainJs.indexOf("const translations"), mainJs.indexOf("const projectData")).replace("const translations =", "translations =");
const context = {};
vm.runInNewContext(translationSource, context);
const dictionaries = context.translations;

function fail(message) { errors.push(message); }

for (const page of pages) {
  const file = path.join(root, page);
  const html = fs.readFileSync(file, "utf8");
  if (!/<html lang="es">/.test(html)) fail(`${page}: missing Spanish document language`);
  if (!/<h1[\s>]/.test(html)) fail(`${page}: missing h1`);
  if (!/rel="canonical"/.test(html)) fail(`${page}: missing canonical URL`);
  if (!/rel="manifest"/.test(html)) fail(`${page}: missing web manifest`);
  if (!/property="og:image"/.test(html)) fail(`${page}: missing Open Graph image`);
  if (/flamaxmedia@gmail\.com/i.test(html)) fail(`${page}: old email address remains`);
  for (const match of html.matchAll(/<img\b[^>]*>/g)) if (!/\balt="[^"]*"/.test(match[0])) fail(`${page}: image without alt attribute`);
  for (const match of html.matchAll(/data-i18n(?:-aria-label)?="([^"]+)"/g)) {
    const key = match[1];
    for (const lang of ["es", "en"]) if (!dictionaries[lang][key]) fail(`${page}: missing ${lang} translation for ${key}`);
  }
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ref = match[1].split(/[?#]/)[0];
    if (!ref || /^(?:https?:|mailto:|tel:|#)/.test(ref)) continue;
    if (!fs.existsSync(path.resolve(root, ref))) fail(`${page}: missing local resource ${ref}`);
  }
  for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(match[1]); } catch (error) { fail(`${page}: invalid JSON-LD (${error.message})`); }
  }
}

const portfolio = fs.readFileSync(path.join(root, "portfolios.html"), "utf8");
const orderedProjects = ["metal-management", "pyryf", "metal-web", "jose-molina", "la-grajera", "dream-bouw", "papeo", "piscinas", "transylvania"];
let lastPosition = -1;
for (const project of orderedProjects) {
  const position = portfolio.indexOf(`data-project="${project}"`);
  if (position < 0) fail(`portfolio: missing ${project}`);
  if (position <= lastPosition) fail(`portfolio: ${project} is out of order`);
  lastPosition = position;
}
const allText = pages.map((page) => fs.readFileSync(path.join(root, page), "utf8")).join("\n") + mainJs;
const forbiddenPatterns = [new RegExp("THE" + "MAN", "i"), new RegExp("homo" + "logaci", "i"), new RegExp("equiv" + "alencia acad[eé]mica", "i"), new RegExp("ta" + "rifas", "i")];
for (const forbidden of forbiddenPatterns) if (forbidden.test(allText)) fail(`forbidden content found: ${forbidden}`);

JSON.parse(fs.readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`Validated ${pages.length} pages, both translation dictionaries, local resources, JSON-LD and portfolio order.`);
