const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const htmlFiles = ["index.html", "admin.html", "privacy.html", "terms.html", "accessibility.html"];
const errors = [];

for (const file of htmlFiles) {
  const html = fs.readFileSync(path.join(root, file), "utf8");
  if (!/<title>[^<]+<\/title>/i.test(html)) errors.push(`${file}: missing title`);
  if (!/<meta\s+name="viewport"/i.test(html)) errors.push(`${file}: missing viewport meta`);
  if (/href="#"/i.test(html)) errors.push(`${file}: contains empty # link`);

  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const target = match[1];
    if (target.startsWith("#") && target.length > 1 && !ids.has(target.slice(1)) && file === "index.html") {
      errors.push(`${file}: missing anchor target ${target}`);
    }
    if (target.startsWith("/") && !target.includes("?")) {
      const local = target === "/" ? "index.html" : target.slice(1);
      if (!fs.existsSync(path.join(root, local))) errors.push(`${file}: missing local asset ${target}`);
    }
  }
}

for (const ignored of [".env", "data/", "backups/"]) {
  if (!fs.readFileSync(path.join(root, ".gitignore"), "utf8").includes(ignored)) errors.push(`.gitignore missing ${ignored}`);
}

if (errors.length) {
  console.error(JSON.stringify({ errors }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ htmlFiles: htmlFiles.length, status: "ok" }));
}
