// One file per thing in a collection: content/collections/<project file name>/<item>.md
// The folder name matches the collection's project (content/projects/…/cameras.md → cameras/),
// and the item's page sits one level below it: /projects/collections/cameras/<item>/
import fs from "node:fs";
import yaml from "js-yaml";

const parts = (data) => data.page.inputPath.replace(/\.md$/, "").split("/");
const folder = (data) => parts(data).at(-2);
const slug = (data) => parts(data).at(-1);

// first category of the parent project, so addresses follow it if it's ever recategorised
const parentCat = (name) => {
  const file = fs.readdirSync("content/projects", { recursive: true })
    .find((f) => String(f).split(/[\\/]/).pop() === name + ".md");
  if (!file) return "collections";
  const front = fs.readFileSync("content/projects/" + file, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return ((front && yaml.load(front[1])) || {}).categories?.[0] || "collections";
};
const base = (data) => `projects/${parentCat(folder(data))}/${folder(data)}/`;

// "Canon" + "AE-1" → "Canon AE-1" (unless the name already starts with the brand; a leading "The" is dropped)
const fullName = ({ brand, title }) => {
  const b = String(brand ?? "").trim(), t = String(title ?? "");
  return b && !t.toLowerCase().startsWith(b.toLowerCase()) ? `${b} ${t.replace(/^The /, "")}` : t;
};

export default {
  layout: "item.njk",
  minimal: true,
  eleventyComputed: {
    title: fullName,
    inCollection: folder,
    permalink: (data) => `/${base(data)}${slug(data)}/`,
    pathbar: (data) => `~/${base(data)}${slug(data)}/`,
    navCat: (data) => parentCat(folder(data)),
    image: (data) => (data.images || [])[0], // link previews
  },
};
